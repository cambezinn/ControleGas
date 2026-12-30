import { defineStore, acceptHMRUpdate } from 'pinia'
import { markRaw } from 'vue'
import { supabase } from '@/lib/supabase'
import { comLimite, pedir } from '@/stores/operations'
import { useAuthStore } from '@/stores/auth'

/*
 * Backup manual: um ZIP com os dados do banco e as assinaturas, montado no próprio aparelho.
 *   manifesto.json   data, versão do formato, totais e SHA-256 de cada arquivo
 *   dados.json       resultado de exportar_backup() (retrato do banco em um instante só)
 *   assinaturas/     os PNGs citados nos dados
 *   LEIA-ME.txt      o que há no arquivo e o que precisa ser recriado
 * Para recuperar: frontend/scripts/preparar-restauracao.mjs e docs/publicacao.md.
 */
export const FORMATO = 'controlegas-backup'
export const VERSAO_FORMATO = 1

const TEMPO_DADOS_MS = 70_000
const TENTATIVAS = 3
const SIMULTANEAS = 4

let geracao = 0 // muda ao sair da conta ou recomeçar: o trabalho anterior é abandonado

const sha256 = async (bytes) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('')

const doisDigitos = (n) => String(n).padStart(2, '0')
function nomeDoArquivo(d) {
  const dia = [d.getFullYear(), doisDigitos(d.getMonth() + 1), doisDigitos(d.getDate())].join('-')
  return `backup-controlegas-${dia}-${doisDigitos(d.getHours())}h${doisDigitos(d.getMinutes())}-v${VERSAO_FORMATO}.zip`
}

const ehPng = (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47

/** Baixa uma assinatura, tentando de novo se a conexão falhar. */
async function baixarAssinatura(nome, continua) {
  for (let tentativa = 1; continua(); tentativa++) {
    try {
      const { data, error } = await comLimite(supabase.storage.from('assinaturas').download(nome))
      if (error) throw error
      const bytes = new Uint8Array(await data.arrayBuffer())
      if (!ehPng(bytes)) throw new Error(`Arquivo inválido: ${nome}`)
      return bytes
    } catch (e) {
      console.error('Backup:', nome, e)
      if (tentativa === TENTATIVAS) {
        throw new Error('Não foi possível baixar todas as assinaturas. Verifique a internet e gere o backup novamente.')
      }
      await new Promise((ok) => setTimeout(ok, 500 * tentativa))
    }
  }
}

const RECRIAR = [
  'Contas de acesso: crie de novo as que estão em "contas" (dados.json), com senhas novas. As senhas não ficam no backup.',
  'Projeto Supabase: migrações, funções admin-usuarios e sync-clientes, e regras de acesso (estão no repositório).',
  'Segredo PRONTOSOFT_KEY e o agendamento diário da sincronização de clientes.',
  'Hospedagem: variáveis VITE_SUPABASE_URL e VITE_SUPABASE_PUBLISHABLE_KEY.',
]

const leiaMe = (m) => `Backup do ControleGas
Gerado em: ${m.gerado_em} (formato ${m.versao_formato})

CONTÉM DADOS DE CLIENTES E ASSINATURAS. Guarde em local protegido.

O que há aqui
- Operações: ${m.totais.operacoes} | Etapas (retiradas e devoluções): ${m.totais.etapas}
- Histórico de alterações: ${m.totais.historico} | Clientes: ${m.totais.clientes} | Contas (sem senha): ${m.totais.contas}
- Assinaturas: ${m.totais.assinaturas}${m.assinaturas_ausentes.length ? ` | Já não existiam no servidor: ${m.assinaturas_ausentes.length} (lista em manifesto.json)` : ''}

O que NÃO há aqui e precisa ser recriado
${RECRIAR.map((r) => `- ${r}`).join('\n')}

Os comprovantes em PDF não são guardados: o aplicativo os gera de novo a partir destes dados.
Para recuperar, siga a seção "Backup e recuperação" de docs/publicacao.md. Nunca restaure sobre o banco em uso.
`

export const useBackupStore = defineStore('backup', {
  state: () => ({
    etapa: 'parado', // parado | dados | assinaturas | montando | pronto | erro
    feitas: 0,
    total: 0,
    erro: '',
    arquivo: null, // { nome, blob, totais, ausentes }
  }),

  getters: {
    gerando: (s) => ['dados', 'assinaturas', 'montando'].includes(s.etapa),
  },

  actions: {
    async gerar() {
      if (this.gerando) return
      const g = ++geracao
      const continua = () => g === geracao
      this.$reset()
      this.etapa = 'dados'
      try {
        const [{ Zip, ZipDeflate, ZipPassThrough }, { data: dados }] = await Promise.all([
          import('fflate'),
          pedir(supabase.rpc('exportar_backup'), TEMPO_DADOS_MS),
        ])
        if (!continua()) return

        const partes = []
        let falhaZip = null
        const zip = new Zip((e, parte) => (e ? (falhaZip = e) : partes.push(parte)))
        const arquivos = {} // nome no ZIP → { bytes, sha256 }
        const incluir = async (nome, bytes, Formato) => {
          arquivos[nome] = { bytes: bytes.length, sha256: await sha256(bytes) }
          if (!continua()) return
          const item = new Formato(nome)
          zip.add(item)
          item.push(bytes, true)
        }
        const texto = (t) => new TextEncoder().encode(t)

        this.etapa = 'assinaturas'
        const fila = dados.assinaturas.filter((a) => a.existe).map((a) => a.nome)
        const ausentes = dados.assinaturas.filter((a) => !a.existe).map((a) => a.nome)
        this.total = fila.length
        let falhou = false
        await Promise.all(
          Array.from({ length: SIMULTANEAS }, async () => {
            while (fila.length && !falhou && continua()) {
              try {
                const nome = fila.shift()
                const bytes = await baixarAssinatura(nome, () => continua() && !falhou)
                if (!bytes || !continua()) return
                await incluir(`assinaturas/${nome}`, bytes, ZipPassThrough) // PNG já é comprimido
                this.feitas++
              } catch (e) {
                falhou = true
                throw e
              }
            }
          }),
        )
        if (!continua()) return

        this.etapa = 'montando'
        await incluir('dados.json', texto(JSON.stringify(dados)), ZipDeflate)
        const manifesto = {
          formato: FORMATO,
          versao_formato: VERSAO_FORMATO,
          gerado_em: dados.gerado_em,
          gerado_por: useAuthStore().user?.login ?? '',
          totais: {
            operacoes: dados.operacoes.length,
            etapas: dados.etapas.length,
            historico: dados.historico.length,
            clientes: dados.clientes.length,
            contas: dados.contas.length,
            assinaturas: this.total,
          },
          assinaturas_ausentes: ausentes,
          precisa_recriar: RECRIAR,
          arquivos: { ...arquivos },
        }
        await incluir('manifesto.json', texto(JSON.stringify(manifesto, null, 2)), ZipDeflate)
        await incluir('LEIA-ME.txt', texto(leiaMe(manifesto)), ZipDeflate)
        if (!continua()) return
        zip.end()
        if (falhaZip) throw falhaZip

        this.arquivo = {
          nome: nomeDoArquivo(new Date(dados.gerado_em)),
          blob: markRaw(new Blob(partes, { type: 'application/zip' })),
          totais: manifesto.totais,
          ausentes: ausentes.length,
        }
        this.etapa = 'pronto'
      } catch (e) {
        if (!continua()) return
        console.error('Backup:', e)
        this.erro = e.message || 'Não foi possível gerar o backup. Tente novamente.'
        this.etapa = 'erro'
      }
    },

    baixar() {
      const url = URL.createObjectURL(this.arquivo.blob)
      const a = document.createElement('a')
      a.href = url
      a.download = this.arquivo.nome
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    },

    /** Ao sair da conta: abandona o que estiver em andamento e solta o arquivo. */
    limpar() {
      geracao++
      this.$reset()
    },
  },
})

if (import.meta.hot) import.meta.hot.accept(acceptHMRUpdate(useBackupStore, import.meta.hot))
