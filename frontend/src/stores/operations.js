import { defineStore, acceptHMRUpdate } from 'pinia'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/stores/auth'
import { formatCapacity } from '@/utils/format'
import { lineKey, makeLine } from '@/utils/gases'

/*
 * Uma OPERAÇÃO tem duas etapas, com o mesmo número sequencial (gerado pelo banco):
 *   1. Retirada (pickup)   → protocolo R-0001: cilindros vazios recolhidos no cliente.
 *   2. Devolução  (delivery) → protocolo D-0001: cilindros cheios levados de volta.
 * O protocolo D nunca tem numeração própria: é sempre derivado do número da operação.
 *
 * Ler é direto nas tabelas operacoes/etapas (RLS); gravar passa pelas funções do banco (RPC),
 * que conferem as regras. As assinaturas são PNGs no bucket privado "assinaturas".
 *
 * Operação: { number, versao, clientName, prontosoftId, address, status, pickup, delivery, reopened }
 * reopened: { at, by, reason, clientName, delivery } enquanto um administrador reabriu e a correção não foi finalizada.
 * versao: aumenta a cada gravação; o banco recusa salvar por cima de uma versão que a pessoa não viu.
 * prontosoftId: código do cliente na ProntoSoft (null se o nome foi digitado e não escolhido da lista).
 * Etapa: { at, lines, notes, signaturePath, signature, signedAt, by, byId, issuedAt, updatedAt, signatureDroppedAt, correctedAt }
 *   correctedAt: devolução refeita depois de reaberta (substitui um comprovante anterior).
 *   signatureDroppedAt: a assinatura deixou de valer porque a retirada mudou depois de assinada.
 *   signature (data URL) só vem preenchida depois de garantirAssinaturas().
 * Linha: { gas, capacity, unit, quantity, label, gasName } — gás e tamanho escolhidos na grade (src/utils/gases.js).
 */
export const STATUS = {
  aguardando: 'Aguardando devolução',
  concluida: 'Concluída',
}

const POR_PAGINA = 50
const RECARREGUE = 'Recarregue a página para continuar: o que você preencheu será mantido.'
const CONFLITO = 'CG409' // a operação mudou desde que foi aberta
const BUCKET = 'assinaturas'
const TEMPO_MS = 20_000
const CAMPOS =
  'numero, versao, cliente_nome, prontosoft_id, endereco, status, reabertura, ' +
  'etapas(tipo, data, linhas, observacao, assinatura_path, assinado_em, registrado_por, registrado_por_nome, emitido_em, atualizado_em, assinatura_invalidada_em, corrigido_em)'

const pad4 = (n) => String(n).padStart(4, '0')
export const protocolR = (number) => `R-${pad4(number)}`
export const protocolD = (number) => `D-${pad4(number)}`

export const totalQty = (lines) => lines.reduce((s, l) => s + Number(l.quantity || 0), 0)

/** Capacidade de uma linha já formatada ("2,5 kg"). */
export const lineCapacity = (l) => formatCapacity(l.capacity, l.unit)

/** Remonta as linhas vindas do formulário a partir do gás e do tamanho (descarta campos da tela). */
const buildLines = (lines) => lines.map((l) => makeLine(l.gas, l.capacity, l.quantity))

/** Mesmos cilindros e quantidades, em qualquer ordem? */
export function mesmasLinhas(a, b) {
  const chave = (lines) => JSON.stringify(lines.map((l) => `${lineKey(l)}x${Number(l.quantity)}`).sort())
  return chave(a) === chave(b)
}

/** Mesmo instante, sem contar os segundos (o formulário só tem hora e minuto). */
const mesmoMinuto = (a, b) => Math.floor(Date.parse(a) / 60_000) === Math.floor(Date.parse(b) / 60_000)

/**
 * O que a assinatura confirma: cliente, data e cilindros. Se um deles mudar, ela deixa de valer
 * (os formulários comparam com o momento em que foi colhida, e o banco com o que está gravado).
 */
export const resumoAssinado = ({ clientName, at, lines }) =>
  JSON.stringify([clientName.trim(), Math.floor(Date.parse(at) / 60_000), lines.map((l) => `${lineKey(l)}x${Number(l.quantity)}`).sort()])

const mudouOAssinado = (op, campos) => resumoAssinado({ clientName: op.clientName, ...op.pickup }) !== resumoAssinado(campos)

const mesmoConteudo = (op, campos) =>
  !mudouOAssinado(op, campos) &&
  op.prontosoftId === (campos.prontosoftId ?? null) &&
  op.address === campos.address.trim() &&
  op.pickup.notes === campos.notes.trim()

/** Limites de texto dos formulários (os mesmos do banco). */
export const LIMITES = { cliente: 200, endereco: 300, observacao: 2000, motivo: 500 }

/** Problema com a data de uma etapa, ou '' (o banco confere de novo). etapa: "retirada" | "devolução". */
export function erroDeData(at, etapa) {
  if (!at) return `Informe a data e o horário da ${etapa}.`
  const t = Date.parse(at)
  if (t < Date.UTC(2000, 0, 1)) return 'Confira o ano da data.'
  if (t > Date.now() + 10 * 60_000) return `A data da ${etapa} não pode ser no futuro.`
  return ''
}

// ---------------------------------------------------------------------------
// Erros
// ---------------------------------------------------------------------------
/** Erro com mensagem pronta para a tela. rede: não se sabe se o servidor recebeu o pedido. */
class ErroOperacao extends Error {
  constructor(message, { rede = false, codigo = null, atual = null } = {}) {
    super(message)
    this.rede = rede
    this.codigo = codigo
    this.atual = atual // conflito de edição: a operação como está salva agora
  }
}
const semConexao = () => new ErroOperacao('Sem conexão com o servidor. Verifique a internet e tente novamente.', { rede: true })

function traduzirErro(error) {
  if (error instanceof ErroOperacao) return error
  console.error(error)
  const codigo = String(error?.code ?? '')
  // Mensagens escritas para o usuário nas funções do banco.
  if (['22023', 'P0002', CONFLITO].includes(codigo)) return new ErroOperacao(error.message, { codigo })
  if (codigo === '42501') {
    useAuthStore().conferirAcesso()
    const doBanco = /permission denied|row-level/i.test(error.message)
    return new ErroOperacao(doBanco ? 'Você não tem permissão para isso.' : error.message, { codigo })
  }
  if (/^PGRST30/.test(codigo)) return new ErroOperacao(`Sua sessão expirou. ${RECARREGUE}`, { codigo })
  // Função ou coluna que ainda não existe: o app foi publicado antes da migração do banco.
  if (['PGRST202', 'PGRST204', '42703'].includes(codigo)) {
    return new ErroOperacao('O servidor ainda não foi atualizado para esta versão do aplicativo. Avise o suporte.', { codigo })
  }
  if (/^([0-9A-Z]{5}|PGRST\w+)$/.test(codigo)) {
    return new ErroOperacao('Não foi possível concluir. Tente novamente.', { codigo })
  }
  return semConexao() // sem código do banco: a resposta não chegou
}

/** Espera a resposta por um tempo limitado (sinal ruim). */
export function comLimite(promessa, ms = TEMPO_MS) {
  let timer
  const limite = new Promise((_, reject) => (timer = setTimeout(() => reject(semConexao()), ms)))
  return Promise.race([promessa, limite]).finally(() => clearTimeout(timer))
}

/** Faz uma consulta ao Supabase e devolve o resultado, ou lança ErroOperacao. */
export async function pedir(consulta, ms) {
  try {
    const r = await comLimite(consulta, ms)
    if (r.error) throw r.error
    return r
  } catch (e) {
    throw traduzirErro(e)
  }
}

// ---------------------------------------------------------------------------
// Banco → app
// ---------------------------------------------------------------------------
const iso = (d) => (d ? new Date(d).toISOString() : null)

function daEtapa(e) {
  if (!e) return null
  return {
    at: iso(e.data),
    lines: e.linhas,
    notes: e.observacao,
    signaturePath: e.assinatura_path,
    signature: assinaturas.get(e.assinatura_path) ?? null,
    signedAt: iso(e.assinado_em),
    by: e.registrado_por_nome,
    byId: e.registrado_por,
    issuedAt: iso(e.emitido_em),
    updatedAt: iso(e.atualizado_em),
    signatureDroppedAt: iso(e.assinatura_invalidada_em),
    correctedAt: iso(e.corrigido_em),
  }
}

function daOperacao(o) {
  return {
    number: o.numero,
    versao: o.versao,
    clientName: o.cliente_nome,
    prontosoftId: o.prontosoft_id,
    address: o.endereco,
    status: o.status,
    pickup: daEtapa(o.etapas.find((e) => e.tipo === 'R')),
    delivery: daEtapa(o.etapas.find((e) => e.tipo === 'D')),
    reopened: o.reabertura && {
      at: iso(o.reabertura.em),
      by: o.reabertura.por,
      reason: o.reabertura.motivo,
      clientName: o.reabertura.cliente_nome,
      delivery: daEtapa(o.reabertura.devolucao),
    },
  }
}

// ---------------------------------------------------------------------------
// Assinaturas
// ---------------------------------------------------------------------------
const assinaturas = new Map() // caminho no Storage → data URL (o arquivo de um caminho nunca muda)

function erroDeEnvio(error) {
  console.error(error)
  const status = Number(error?.statusCode ?? error?.status)
  if (status === 413 || /exceeded the maximum/i.test(error?.message)) {
    return new ErroOperacao('A imagem da assinatura ficou grande demais. Colete a assinatura novamente.')
  }
  if (status === 401 || status === 403 || /row-level security/i.test(error?.message)) {
    useAuthStore().conferirAcesso()
    return new ErroOperacao(`Sem permissão para enviar a assinatura. ${RECARREGUE}`)
  }
  if (status) return new ErroOperacao('Não foi possível enviar a assinatura. Tente novamente.')
  return semConexao()
}

/**
 * Envia a assinatura (data URL) e devolve o caminho.
 * O caminho é calculado da própria imagem e do escopo (formulário ou etapa): tentar de novo, mesmo depois
 * de recarregar a página, dá o mesmo caminho e permite saber se é ela que está gravada.
 */
async function enviarAssinatura(png, escopo) {
  if (!png) return null
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${escopo}:${png}`)))
  const path = `${Array.from(hash.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('')}.png`
  if (assinaturas.has(path)) return path
  const blob = await (await fetch(png)).blob()
  try {
    const { error } = await comLimite(supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/png' }))
    const jaEnviada = String(error?.statusCode) === '409' || /already exists/i.test(error?.message)
    if (error && !jaEnviada) throw error
  } catch (e) {
    throw erroDeEnvio(e)
  }
  assinaturas.set(path, png)
  return path
}

async function baixarAssinatura(path) {
  if (assinaturas.has(path)) return assinaturas.get(path)
  const { data: blob } = await pedir(supabase.storage.from(BUCKET).download(path))
  const png = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
  assinaturas.set(path, png)
  return png
}

/** Sem acentos e em minúsculas, como a coluna cliente_busca do banco: "José" → "jose". */
const semAcento = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Texto digitado → trecho literal para o ilike (% e _ não são curingas). */
const literal = (s) => `%${s.replace(/[\\%_]/g, '\\$&')}%`

let consultaLista = 0 // descarta respostas de buscas antigas

export const useOperationsStore = defineStore('operations', {
  state: () => ({
    lista: [], // operações carregadas para a tela inicial, da mais nova para a mais antiga
    temMais: false,
    contagens: { todas: 0, aguardando: 0, concluida: 0 },
    carregando: false,
    carregou: false,
    erro: '',
  }),

  actions: {
    /**
     * Carrega a lista do banco. status: 'todas' | 'aguardando' | 'concluida'.
     * busca: cliente ou protocolo ("R-0001", "D-0001", "0001" e "1" acham a mesma operação).
     * mais: acrescenta a próxima página em vez de recomeçar.
     */
    async listar({ status = 'todas', busca = '', mais = false } = {}) {
      const id = ++consultaLista
      this.carregando = true
      this.erro = ''
      // Ao atualizar, mantém o tanto de páginas que já estava aberto.
      const limite = mais ? POR_PAGINA : Math.min(1000, Math.max(POR_PAGINA, this.lista.length))
      try {
        let q = supabase.from('operacoes').select(CAMPOS).order('numero', { ascending: false }).limit(limite)
        if (status !== 'todas') q = q.eq('status', status)
        const texto = busca.trim()
        if (texto) {
          const numero = texto.replace(/^[rd]\s*-?\s*/i, '')
          const nome = literal(semAcento(texto))
          if (/^\d{1,15}$/.test(numero)) {
            const entreAspas = `"${nome.replace(/[\\"]/g, '\\$&')}"`
            q = q.or(`numero.eq.${Number(numero)},cliente_busca.ilike.${entreAspas}`)
          } else {
            q = q.ilike('cliente_busca', nome)
          }
        }
        if (mais && this.lista.length) q = q.lt('numero', this.lista.at(-1).number)

        const contar = (s) => supabase.from('operacoes').select('numero', { count: 'exact', head: true }).eq('status', s)
        const [{ data }, aguardando, concluida] = await Promise.all([
          pedir(q),
          pedir(contar('aguardando')),
          pedir(contar('concluida')),
        ])
        if (id !== consultaLista) return
        const novas = data.map(daOperacao)
        this.lista = mais ? [...this.lista, ...novas] : novas
        this.temMais = data.length === limite
        this.contagens = {
          todas: aguardando.count + concluida.count,
          aguardando: aguardando.count,
          concluida: concluida.count,
        }
        this.carregou = true
        // Tudo vazio também é o que um usuário inativado enxerga.
        if (!this.contagens.todas) useAuthStore().conferirAcesso()
      } catch (e) {
        if (id === consultaLista) this.erro = traduzirErro(e).message
      } finally {
        if (id === consultaLista) this.carregando = false
      }
    },

    /** Busca uma operação no banco. null = não existe. */
    async buscar(number) {
      if (!Number.isSafeInteger(Number(number))) return null
      const { data } = await pedir(supabase.from('operacoes').select(CAMPOS).eq('numero', Number(number)).maybeSingle())
      if (data) return daOperacao(data)
      await useAuthStore().conferirAcesso()
      return null
    },

    /** Baixa as assinaturas da operação que ainda não estão em memória. Lança erro se alguma falhar. */
    async garantirAssinaturas(op) {
      await Promise.all(
        [op.pickup, op.delivery, op.reopened?.delivery].map(async (etapa) => {
          if (etapa?.signaturePath && !etapa.signature) etapa.signature = await baixarAssinatura(etapa.signaturePath)
        }),
      )
      return op
    },

    /**
     * Etapa 1: registra a retirada e devolve o número (protocolo R).
     * chave: identifica este formulário; com ela o banco não registra duas vezes a mesma retirada.
     * repetida: uma tentativa anterior ficou sem resposta e pode ter sido gravada.
     */
    async createPickup(campos, { chave, repetida = false }) {
      const params = await paramsRetirada(campos, chave)
      const { data: number } = await pedir(supabase.rpc('criar_retirada', { ...params, p_chave: chave }))
      if (repetida) {
        // Se a tentativa anterior foi gravada, aplica o que mudou no formulário desde então.
        const op = await this.buscar(number)
        if (op && !(mesmoConteudo(op, campos) && op.pickup.signaturePath === params.p_assinatura_path)) {
          if (op.status !== 'aguardando') {
            throw new ErroOperacao(`A retirada ${protocolR(number)} já tinha sido registrada e concluída, sem as últimas alterações desta tela.`)
          }
          await this.updatePickup(op, campos, chave)
        }
      }
      return number
    },

    /**
     * Corrige a retirada enquanto a devolução não foi registrada. O protocolo não muda.
     * op: a operação como estava quando foi aberta. Se alguém a alterou depois, lança erro com `atual`.
     */
    async updatePickup(op, campos, escopo = `R${op.number}`) {
      const params = await paramsRetirada(campos, escopo, op.pickup)
      // A assinatura que já estava gravada cai se os dados mudaram.
      const caiu = params.p_assinatura_path === op.pickup.signaturePath && mudouOAssinado(op, campos)
      const esperada = caiu ? null : params.p_assinatura_path
      try {
        await pedir(supabase.rpc('editar_retirada', { p_numero: op.number, ...params, p_versao: op.versao }))
      } catch (e) {
        await this.conferirConflito(
          e,
          op.number,
          (atual) => atual.pickup.signaturePath === esperada && mesmoConteudo(atual, campos),
        )
      }
    },

    /** Etapa 2: registra a devolução dos cilindros cheios (protocolo D) e conclui a operação. */
    async registerDelivery(op, { at, lines, notes, signature }) {
      const anterior = op.reopened?.delivery
      const mesma = Boolean(signature) && signature === anterior?.signature
      const p_assinatura_path = mesma ? anterior.signaturePath : await enviarAssinatura(signature, `D${op.number}`)
      try {
        await pedir(
          supabase.rpc('registrar_entrega', {
            p_numero: op.number,
            p_data: at,
            p_linhas: buildLines(lines),
            p_observacao: notes.trim(),
            p_assinatura_path,
            p_versao: op.versao,
          }),
        )
      } catch (e) {
        const eu = useAuthStore().user?.id
        await this.conferirConflito(e, op.number, ({ delivery: d }) =>
          Boolean(
            d &&
              d.byId === eu &&
              mesmoMinuto(d.at, at) &&
              d.notes === notes.trim() &&
              d.signaturePath === p_assinatura_path &&
              mesmasLinhas(d.lines, lines),
          ),
        )
      }
    },

    /**
     * O banco recusou porque a operação mudou. Se a mudança foi a nossa própria tentativa anterior
     * (gravou, mas a resposta se perdeu), está tudo certo; senão relança o erro com a versão atual.
     */
    async conferirConflito(erro, number, ehNossa) {
      if (![CONFLITO, '22023'].includes(erro.codigo)) throw erro
      const atual = await this.buscar(number)
      if (atual && ehNossa(atual)) return
      const mudou = erro.codigo === CONFLITO || atual?.status === 'concluida'
      throw new ErroOperacao(erro.message, { codigo: erro.codigo, atual: mudou ? atual : null })
    },

    /** Reabre uma operação concluída para corrigir a devolução (só admin, com a própria senha). O número não muda. */
    async reabrir(op, { motivo, senha }) {
      const auth = useAuthStore()
      const p_motivo = motivo.trim()
      await auth.comSenha(senha, async (conexao) => {
        try {
          await pedir(conexao.rpc('reabrir_operacao', { p_numero: op.number, p_motivo, p_versao: op.versao }))
        } catch (e) {
          await this.conferirConflito(
            e,
            op.number,
            ({ reopened: r, versao }) => versao === op.versao + 1 && r?.by === auth.user?.name && r.reason === p_motivo,
          )
        }
      })
    },

    /** Exclui uma operação que ainda aguarda devolução (só admin). O número não volta a ser usado. */
    async remove(number) {
      await pedir(supabase.rpc('excluir_operacao', { p_numero: number }))
    },

    /** Ao sair: não deixa dados na memória para o próximo usuário do aparelho. */
    limpar() {
      consultaLista++
      assinaturas.clear()
      this.$reset()
    },
  },
})

/** Campos do formulário → parâmetros de criar_retirada/editar_retirada (envia a assinatura, se for nova). */
async function paramsRetirada({ clientName, prontosoftId = null, address, at, lines, notes, signature }, escopo, etapaAtual = null) {
  const mesma = Boolean(signature) && signature === etapaAtual?.signature
  return {
    p_cliente_nome: clientName.trim(),
    p_prontosoft_id: prontosoftId ?? null,
    p_endereco: address.trim(),
    p_data: at,
    p_linhas: buildLines(lines),
    p_observacao: notes.trim(),
    p_assinatura_path: mesma ? etapaAtual.signaturePath : await enviarAssinatura(signature, escopo),
  }
}

// Atualiza a store sem recarregar a página durante o desenvolvimento.
if (import.meta.hot) import.meta.hot.accept(acceptHMRUpdate(useOperationsStore, import.meta.hot))
