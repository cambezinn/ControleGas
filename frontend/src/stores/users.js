import { defineStore, acceptHMRUpdate } from 'pinia'
import { supabase } from '@/lib/supabase'
import { normalizeLogin } from './auth'

export { normalizeLogin }

export const PAPEIS = {
  suporte: 'Suporte',
  admin: 'Administrador',
  operador: 'Operador',
}

/*
 * Usuários do app (tabela public.perfis). Ler é direto (RLS: o suporte oculto só aparece para o suporte);
 * criar/alterar passa pela Edge Function admin-usuarios, que confere as permissões no servidor.
 */
const doPerfil = (p) => ({ id: p.id, name: p.nome, login: p.login, papel: p.papel, active: p.ativo, oculto: p.oculto })

async function chamar(acao, payload) {
  const { data, error } = await supabase.functions.invoke('admin-usuarios', { body: { acao, ...payload } })
  if (error) {
    // Erro com mensagem do servidor (ex.: "Este login já está em uso.")
    const msg = await error.context?.json?.().then((b) => b?.erro).catch(() => null)
    throw new Error(msg || 'Não foi possível concluir. Verifique a conexão e tente novamente.')
  }
  return data
}

let geracao = 0 // muda ao sair: respostas de antes são descartadas

export const useUsersStore = defineStore('users', {
  state: () => ({
    items: [],
    carregando: false,
    erro: '',
  }),

  getters: {
    sorted: (state) =>
      [...state.items].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name)),
    activeCount: (state) => state.items.filter((u) => u.active).length,
  },

  actions: {
    async carregar() {
      const g = geracao
      this.carregando = true
      this.erro = ''
      try {
        const { data, error } = await supabase.from('perfis').select('id, nome, login, papel, ativo, oculto').order('nome')
        if (error) throw error
        if (g !== geracao) return
        this.items = data.map(doPerfil)
      } catch (e) {
        if (g !== geracao) return
        console.error(e)
        this.erro = 'Não foi possível carregar os usuários.'
      } finally {
        if (g === geracao) this.carregando = false
      }
    },

    /** Ao sair: não deixa a lista na memória para o próximo usuário do aparelho. */
    limpar() {
      geracao++
      this.$reset()
    },

    loginExists(login, exceptId = null) {
      const key = normalizeLogin(login)
      return this.items.some((u) => u.login === key && u.id !== exceptId)
    },

    substituir(p) {
      const u = doPerfil(p)
      const i = this.items.findIndex((x) => x.id === u.id)
      if (i === -1) this.items.push(u)
      else this.items[i] = u
      return u
    },

    async create({ name, login, password, papel = 'operador' }) {
      const r = await chamar('criar', { nome: name, login: normalizeLogin(login), senha: password, papel })
      return this.substituir(r.usuario)
    },

    async update(id, { name, login, papel }) {
      const r = await chamar('atualizar', { id, nome: name, login: login && normalizeLogin(login), papel })
      return this.substituir(r.usuario)
    },

    async setActive(id, ativo) {
      const r = await chamar('ativar', { id, ativo })
      return this.substituir(r.usuario)
    },

    async resetPassword(id, senha) {
      await chamar('redefinir_senha', { id, senha })
    },
  },
})

if (import.meta.hot) import.meta.hot.accept(acceptHMRUpdate(useUsersStore, import.meta.hot))
