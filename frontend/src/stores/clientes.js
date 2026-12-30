import { defineStore, acceptHMRUpdate } from 'pinia'
import { markRaw } from 'vue'
import { supabase } from '@/lib/supabase'
import { loadState, saveState } from '@/utils/storage'

/*
 * Clientes da ProntoSoft, só para sugerir o nome no campo Cliente.
 * A lista vem do Supabase (tabela clientes, copiada da ProntoSoft todo dia às 6h pela Edge
 * Function sync-clientes) e fica salva no navegador: a busca é instantânea e funciona sem internet.
 *
 * Cliente: { id, razao, fantasia, cidade, uf }  (id = código do cliente na ProntoSoft)
 */
const CACHE_KEY = 'clientes-prontosoft'
const MAX_IDADE_MS = 6 * 60 * 60 * 1000 // busca de novo depois de 6 h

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

/** Lista vinda do banco (linhas compactas) → objetos com os textos já preparados para a busca. */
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
  if (!cache?.clientes) return { lista: markRaw([]), atualizadoEm: null, verificadoEm: null }
  return {
    lista: montar(cache.colunas, cache.clientes),
    atualizadoEm: cache.atualizadoEm,
    verificadoEm: cache.verificadoEm ?? null,
  }
}

/** Pede ao servidor para copiar os clientes da ProntoSoft agora. */
async function sincronizar() {
  const { error } = await supabase.functions.invoke('sync-clientes', { method: 'POST' })
  if (!error) return
  const msg = await error.context?.json?.().then((b) => b?.erro).catch(() => null)
  throw new Error(msg || 'Sem conexão com o servidor de clientes.')
}

/** Erro sem código = a chamada nem chegou ao banco (sem internet). */
function erroDoBanco(error) {
  console.error(error)
  return new Error(error.code ? 'Não foi possível carregar os clientes.' : 'Sem conexão com o servidor de clientes.')
}

export const useClientesStore = defineStore('clientes', {
  state: () => ({
    ...carregarCache(),
    carregando: false,
    erro: '',
  }),

  getters: {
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
     * Confere se há lista nova no banco e só baixa se mudou.
     * forcar: antes, pede para buscar na ProntoSoft agora (botão "Atualizar clientes").
     * Se a última busca tem menos de 5 min, o servidor não repete e vale a lista do banco.
     */
    async atualizar({ forcar = false } = {}) {
      if (this.carregando) return false
      this.carregando = true
      this.erro = ''
      try {
        if (forcar) await sincronizar()

        const { data: versao, error } = await supabase.rpc('clientes_versao')
        if (error) throw erroDoBanco(error)
        // Banco ainda sem nenhuma sincronização: mantém o que houver, sem marcar como verificado.
        if (!versao) throw new Error('A lista ainda não foi sincronizada com a ProntoSoft.')

        const agora = new Date().toISOString()
        if (this.lista.length && Date.parse(versao) === Date.parse(this.atualizadoEm)) {
          this.verificadoEm = agora
          this.salvarVerificacao()
          return true
        }

        const { data: dados, error: erroLista } = await supabase.rpc('clientes_lista')
        if (erroLista) throw erroDoBanco(erroLista)
        this.lista = montar(dados.colunas, dados.clientes)
        this.atualizadoEm = dados.atualizadoEm
        this.verificadoEm = agora
        saveState(CACHE_KEY, {
          colunas: dados.colunas,
          clientes: dados.clientes,
          atualizadoEm: this.atualizadoEm,
          verificadoEm: this.verificadoEm,
        })
        return true
      } catch (e) {
        console.error('Clientes ProntoSoft:', e)
        this.erro = e.message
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
