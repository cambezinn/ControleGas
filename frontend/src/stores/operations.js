import { defineStore, acceptHMRUpdate } from 'pinia'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/stores/auth'
import { formatCapacity } from '@/utils/format'
import { lineKey, makeLine } from '@/utils/gases'

/*
 * Uma OPERAÇÃO tem duas etapas, com o mesmo número sequencial (gerado pelo banco):
 *   1. Retirada (pickup)   → protocolo R-0001: cilindros vazios recolhidos no cliente.
 *   2. Entrega  (delivery) → protocolo D-0001: cilindros cheios levados de volta.
 * O protocolo D nunca tem numeração própria: é sempre derivado do número da operação.
 *
 * Ler é direto nas tabelas operacoes/etapas (RLS); gravar passa pelas funções do banco (RPC),
 * que conferem as regras. As assinaturas são PNGs no bucket privado "assinaturas".
 *
 * Operação: { number, clientName, prontosoftId, address, status, pickup, delivery }
 * prontosoftId: código do cliente na ProntoSoft (null se o nome foi digitado e não escolhido da lista).
 * Etapa: { at, lines, notes, signaturePath, signature, signedAt, by, byId, issuedAt, updatedAt }
 *   signature (data URL) só vem preenchida depois de garantirAssinaturas().
 * Linha: { gas, capacity, unit, quantity, label, gasName } — gás e tamanho escolhidos na grade (src/utils/gases.js).
 */
export const STATUS = {
  aguardando: 'Aguardando entrega',
  concluida: 'Concluída',
}

const POR_PAGINA = 50
const BUCKET = 'assinaturas'
const TEMPO_MS = 20_000
const CAMPOS =
  'numero, cliente_nome, prontosoft_id, endereco, status, ' +
  'etapas(tipo, data, linhas, observacao, assinatura_path, assinado_em, registrado_por, registrado_por_nome, emitido_em, atualizado_em)'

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

// ---------------------------------------------------------------------------
// Erros
// ---------------------------------------------------------------------------
/** Erro com mensagem pronta para a tela. rede: não se sabe se o servidor recebeu o pedido. */
class ErroOperacao extends Error {
  constructor(message, { rede = false, codigo = null } = {}) {
    super(message)
    this.rede = rede
    this.codigo = codigo
  }
}
const semConexao = () => new ErroOperacao('Sem conexão com o servidor. Verifique a internet e tente novamente.', { rede: true })

function traduzirErro(error) {
  if (error instanceof ErroOperacao) return error
  console.error(error)
  const codigo = String(error?.code ?? '')
  // 22023 e P0002: mensagens escritas para o usuário nas funções do banco.
  if (codigo === '22023' || codigo === 'P0002') return new ErroOperacao(error.message, { codigo })
  if (codigo === '42501') {
    const doBanco = /permission denied|row-level/i.test(error.message)
    return new ErroOperacao(doBanco ? 'Você não tem permissão para isso.' : error.message, { codigo })
  }
  if (/^PGRST30/.test(codigo)) return new ErroOperacao('Sessão expirada. Saia e entre novamente.', { codigo })
  if (/^([0-9A-Z]{5}|PGRST\w+)$/.test(codigo)) {
    return new ErroOperacao('Não foi possível concluir. Tente novamente.', { codigo })
  }
  return semConexao() // sem código do banco: a resposta não chegou
}

/** Espera a resposta do Supabase por um tempo limitado (sinal ruim) e devolve o resultado, ou lança ErroOperacao. */
async function pedir(consulta) {
  let timer
  const limite = new Promise((_, reject) => {
    timer = setTimeout(() => reject(semConexao()), TEMPO_MS)
  })
  try {
    const r = await Promise.race([consulta, limite])
    if (r.error) throw r.error
    return r
  } catch (e) {
    throw traduzirErro(e)
  } finally {
    clearTimeout(timer)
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
  }
}

function daOperacao(o) {
  return {
    number: o.numero,
    clientName: o.cliente_nome,
    prontosoftId: o.prontosoft_id,
    address: o.endereco,
    status: o.status,
    pickup: daEtapa(o.etapas.find((e) => e.tipo === 'R')),
    delivery: daEtapa(o.etapas.find((e) => e.tipo === 'D')),
  }
}

// ---------------------------------------------------------------------------
// Assinaturas
// ---------------------------------------------------------------------------
const assinaturas = new Map() // caminho no Storage → data URL (o arquivo de um caminho nunca muda)
let enviada = null // { png, path }: já enviada, mas a operação ainda não foi salva (nova tentativa não reenvia)

/** Envia a assinatura (data URL) e devolve o caminho. */
async function enviarAssinatura(png) {
  if (!png) return null
  if (enviada?.png === png) return enviada.path
  const blob = await (await fetch(png)).blob()
  const path = `${crypto.randomUUID()}.png`
  try {
    await pedir(supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/png' }))
  } catch (e) {
    if (e.rede && navigator.onLine === false) throw e
    throw new ErroOperacao('Não foi possível enviar a assinatura. Verifique a internet e tente novamente.')
  }
  enviada = { png, path }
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

/** Apaga arquivos que ninguém usa mais. Se falhar, só sobra um arquivo solto: não atrapalha a operação. */
function apagarAssinaturas(paths) {
  const lista = paths.filter(Boolean)
  if (!lista.length) return
  lista.forEach((p) => assinaturas.delete(p))
  supabase.storage
    .from(BUCKET)
    .remove(lista)
    .then(({ error }) => error && console.warn('Assinatura não apagada:', error))
}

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
          const nome = literal(texto)
          if (/^\d{1,15}$/.test(numero)) {
            const entreAspas = `"${nome.replace(/[\\"]/g, '\\$&')}"`
            q = q.or(`numero.eq.${Number(numero)},cliente_nome.ilike.${entreAspas}`)
          } else {
            q = q.ilike('cliente_nome', nome)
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
      } catch (e) {
        if (id === consultaLista) this.erro = traduzirErro(e).message
      } finally {
        if (id === consultaLista) this.carregando = false
      }
    },

    /** Busca uma operação no banco. null = não existe. */
    async buscar(number) {
      const { data } = await pedir(supabase.from('operacoes').select(CAMPOS).eq('numero', Number(number)).maybeSingle())
      return data ? daOperacao(data) : null
    },

    /** Baixa as assinaturas da operação que ainda não estão em memória. Lança erro se alguma falhar. */
    async garantirAssinaturas(op) {
      await Promise.all(
        [op.pickup, op.delivery].map(async (etapa) => {
          if (etapa?.signaturePath && !etapa.signature) etapa.signature = await baixarAssinatura(etapa.signaturePath)
        }),
      )
      return op
    },

    /**
     * Etapa 1: registra a retirada e devolve o número (protocolo R).
     * incertas: tentativas anteriores deste formulário que caíram sem resposta. Uma delas pode ter
     * sido gravada; nesse caso corrige a que existe em vez de registrar em dobro.
     */
    async createPickup(campos, incertas = []) {
      for (const t of incertas) {
        const number = await this.acharRetirada(t)
        if (number != null) {
          await this.updatePickup(number, campos)
          return number
        }
      }
      const { data: number } = await pedir(supabase.rpc('criar_retirada', await paramsRetirada(campos)))
      enviada = null
      return number
    },

    /** Procura uma retirada idêntica registrada por este usuário (ver createPickup). */
    async acharRetirada({ clientName, at, lines, notes }) {
      const { data } = await pedir(
        supabase
          .from('operacoes')
          .select('numero, etapas!inner(tipo, data, linhas, observacao)')
          .eq('criado_por', useAuthStore().user?.id)
          .eq('cliente_nome', clientName.trim())
          .eq('etapas.tipo', 'R')
          .eq('etapas.data', at)
          .order('numero', { ascending: false })
          .limit(20),
      )
      const achada = data.find((o) => o.etapas.some((e) => e.observacao === notes.trim() && mesmasLinhas(e.linhas, lines)))
      return achada?.numero ?? null
    },

    /** Corrige a retirada enquanto a entrega não foi registrada. O protocolo não muda. */
    async updatePickup(number, campos, etapaAtual = null) {
      const params = await paramsRetirada(campos, etapaAtual)
      await pedir(supabase.rpc('editar_retirada', { p_numero: number, ...params }))
      enviada = null
      if (etapaAtual?.signaturePath !== params.p_assinatura_path) apagarAssinaturas([etapaAtual?.signaturePath])
    },

    /** Etapa 2: registra a entrega dos cilindros cheios (protocolo D) e conclui a operação. */
    async registerDelivery(number, { at, lines, notes, signature }) {
      const p_assinatura_path = await enviarAssinatura(signature)
      try {
        await pedir(
          supabase.rpc('registrar_entrega', {
            p_numero: number,
            p_data: at,
            p_linhas: buildLines(lines),
            p_observacao: notes.trim(),
            p_assinatura_path,
          }),
        )
      } catch (e) {
        // "Já registrada" pode ser a nossa própria tentativa anterior, que gravou mas ficou sem resposta.
        if (e.codigo !== '22023') throw e
        const d = (await this.buscar(number))?.delivery
        const nossa =
          d && d.byId === useAuthStore().user?.id && d.at === at && d.notes === notes.trim() && mesmasLinhas(d.lines, lines)
        if (!nossa) throw e
      }
      enviada = null
    },

    /** Exclui uma operação que ainda aguarda entrega (só admin). O número não volta a ser usado. */
    async remove(number) {
      const { data: arquivos } = await pedir(supabase.rpc('excluir_operacao', { p_numero: number }))
      apagarAssinaturas(arquivos ?? [])
    },

    /** Ao sair: não deixa dados na memória para o próximo usuário do aparelho. */
    limpar() {
      consultaLista++
      assinaturas.clear()
      enviada = null
      this.$reset()
    },
  },
})

/** Campos do formulário → parâmetros de criar_retirada/editar_retirada (envia a assinatura, se for nova). */
async function paramsRetirada({ clientName, prontosoftId = null, address, at, lines, notes, signature }, etapaAtual = null) {
  const mesma = Boolean(signature) && signature === etapaAtual?.signature
  return {
    p_cliente_nome: clientName.trim(),
    p_prontosoft_id: prontosoftId ?? null,
    p_endereco: address.trim(),
    p_data: at,
    p_linhas: buildLines(lines),
    p_observacao: notes.trim(),
    p_assinatura_path: mesma ? etapaAtual.signaturePath : await enviarAssinatura(signature),
  }
}

// Atualiza a store sem recarregar a página durante o desenvolvimento.
if (import.meta.hot) import.meta.hot.accept(acceptHMRUpdate(useOperationsStore, import.meta.hot))
