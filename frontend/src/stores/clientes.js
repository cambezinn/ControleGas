import { defineStore, acceptHMRUpdate } from 'pinia'
import { markRaw } from 'vue'
import { loadState, saveState } from '@/utils/storage'

/*
 * Clientes da ProntoSoft, só para sugerir o nome no campo Cliente.
 * A lista vem do Worker (worker/), que guarda a chave da ProntoSoft em segredo,
 * e fica salva no navegador: a busca é instantânea e funciona sem internet.
 *
 * Cliente: { id, razao, fantasia, cidade, uf }  (id = código do cliente na ProntoSoft)
 */
const CACHE_KEY = 'clientes-prontosoft'
const MAX_IDADE_MS = 6 * 60 * 60 * 1000 // busca de novo depois de 6 h

const URL_CLIENTES = import.meta.env.VITE_CLIENTES_URL
const TOKEN = import.meta.env.VITE_CLIENTES_TOKEN

/** "São João" → "sao joao": sem acento, minúsculo, espaços simples. */
const normalizar = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

// Índice por código (porId é chamado a cada render do campo Cliente).
let indicePorId = new Map()

/** Lista vinda do Worker (linhas compactas) → objetos com os textos já preparados para a busca. */
function montar(colunas, linhas) {
  const idx = Object.fromEntries(colunas.map((c, i) => [c, i]))
  const lista = linhas.map((l) => {
    const c = { id: l[idx.id], razao: l[idx.razao], fantasia: l[idx.fantasia] || '', cidade: l[idx.cidade] || '', uf: l[idx.uf] || '' }
    c._razao = normalizar(c.razao)
    c._fantasia = normalizar(c.fantasia)
    return c
  })
  indicePorId = new Map(lista.map((c) => [c.id, c]))
  // markRaw: são milhares de itens que nunca mudam; o Vue não precisa observar cada um.
  return markRaw(lista)
}

function carregarCache() {
  const cache = loadState(CACHE_KEY, null)
  if (!cache?.clientes) return { lista: markRaw([]), atualizadoEm: null, verificadoEm: null, etag: null }
  return {
    lista: montar(cache.colunas, cache.clientes),
    atualizadoEm: cache.atualizadoEm,
    verificadoEm: cache.verificadoEm ?? null,
    etag: cache.etag ?? null,
  }
}

export const useClientesStore = defineStore('clientes', {
  state: () => ({
    ...carregarCache(),
    carregando: false,
    erro: '',
  }),

  getters: {
    configurado: () => Boolean(URL_CLIENTES && TOKEN),
    total: (state) => state.lista.length,
  },

  actions: {
    /** Busca a lista se ainda não tem, ou se a última verificação passou de 6 h. */
    async garantirAtualizada() {
      const idade = this.verificadoEm ? Date.now() - Date.parse(this.verificadoEm) : Infinity
      if (this.lista.length && idade < MAX_IDADE_MS) return
      await this.atualizar()
    },

    /**
     * Pergunta ao Worker se há lista nova (só baixa se mudou).
     * forcar: pede para o Worker buscar na ProntoSoft agora (botão "Atualizar clientes").
     */
    async atualizar({ forcar = false } = {}) {
      if (!this.configurado || this.carregando) return false
      this.carregando = true
      this.erro = ''
      try {
        const headers = { Authorization: `Bearer ${TOKEN}` }
        if (this.etag && this.lista.length) headers['If-None-Match'] = this.etag
        const res = await fetch(URL_CLIENTES + (forcar ? '?atualizar' : ''), { headers, cache: 'no-store' })
        const agora = new Date().toISOString()

        if (res.status === 304) {
          this.verificadoEm = agora
          this.salvarVerificacao()
          return true
        }
        if (!res.ok) throw new Error(res.status === 401 ? 'Senha do Worker inválida.' : `Erro ${res.status}.`)

        const dados = await res.json()
        this.lista = montar(dados.colunas, dados.clientes)
        this.atualizadoEm = dados.atualizadoEm
        this.verificadoEm = agora
        this.etag = res.headers.get('ETag')
        saveState(CACHE_KEY, {
          colunas: dados.colunas,
          clientes: dados.clientes,
          atualizadoEm: this.atualizadoEm,
          verificadoEm: this.verificadoEm,
          etag: this.etag,
        })
        return true
      } catch (e) {
        console.error('Clientes ProntoSoft:', e)
        this.erro = e instanceof TypeError ? 'Sem conexão com o servidor de clientes.' : e.message
        return false
      } finally {
        this.carregando = false
      }
    },

    salvarVerificacao() {
      const cache = loadState(CACHE_KEY, null)
      if (cache) saveState(CACHE_KEY, { ...cache, verificadoEm: this.verificadoEm })
    },

    /**
     * Sugestões para o texto digitado. Todas as palavras precisam aparecer (na razão social
     * ou no nome fantasia), em qualquer ordem. Primeiro quem começa com o texto, depois
     * quem tem uma palavra começando com ele, depois o resto.
     */
    buscar(texto, limite = 8) {
      const q = normalizar(texto)
      if (q.length < 2) return []
      const termos = q.split(' ')
      const achados = []
      for (const c of this.lista) {
        const alvo = c._fantasia ? `${c._razao} ${c._fantasia}` : c._razao
        if (!termos.every((t) => alvo.includes(t))) continue
        let nota = 3
        if (c._razao.startsWith(q)) nota = 0
        else if (c._fantasia.startsWith(q)) nota = 1
        else if (` ${alvo}`.includes(` ${termos[0]}`)) nota = 2
        achados.push([nota, c])
      }
      achados.sort((a, b) => a[0] - b[0] || a[1].razao.length - b[1].razao.length || a[1].razao.localeCompare(b[1].razao))
      return achados.slice(0, limite).map((a) => a[1])
    },

    porId(id) {
      // Ler this.lista faz o Vue recalcular quem usa porId quando a lista é trocada.
      return id == null || !this.lista.length ? null : (indicePorId.get(id) ?? null)
    },

    /** Clientes cujo nome (razão ou fantasia) é exatamente o texto, ignorando acento e maiúsculas. */
    exatos(texto) {
      const q = normalizar(texto)
      if (!q) return []
      return this.lista.filter((c) => c._razao === q || c._fantasia === q)
    },
  },
})

if (import.meta.hot) import.meta.hot.accept(acceptHMRUpdate(useClientesStore, import.meta.hot))
