import { defineStore, acceptHMRUpdate } from 'pinia'
import { supabase } from '@/lib/supabase'

/*
 * Login pelo Supabase Auth. A pessoa digita só o login ("carlos"); por baixo o Supabase usa
 * um e-mail interno "carlos@controlegas.invalid" (domínio reservado, nunca recebe e-mail).
 * O perfil (nome, papel, ativo) vem da tabela public.perfis.
 */
const DOMINIO_LOGIN = 'controlegas.invalid'
export const normalizeLogin = (login) => String(login || '').trim().toLowerCase()
export const LOGIN_REGEX = /^[a-z0-9._-]{2,40}$/
export const SENHA_MIN = 6

let iniciando = null

export const useAuthStore = defineStore('auth', {
  state: () => ({
    perfil: null, // { id, nome, login, papel, ativo, oculto }
    pronto: false,
  }),

  getters: {
    // Formato que o resto do app já usa (auth.user.name / auth.user.id).
    user: (s) => (s.perfil ? { id: s.perfil.id, name: s.perfil.nome, login: s.perfil.login, papel: s.perfil.papel } : null),
    isAuthenticated: (s) => Boolean(s.perfil),
    papel: (s) => s.perfil?.papel ?? null,
    isAdmin: (s) => s.perfil?.papel === 'admin' || s.perfil?.papel === 'suporte',
    isSuporte: (s) => s.perfil?.papel === 'suporte',
  },

  actions: {
    /** Restaura a sessão salva (uma vez só). O roteador espera isto antes de decidir a rota. */
    init() {
      if (!iniciando) iniciando = this._init()
      return iniciando
    },

    async _init() {
      try {
        const { data } = await supabase.auth.getSession()
        if (data.session) await this.carregarPerfil(data.session.user.id)
      } catch (e) {
        console.error('Sessão:', e)
        this.perfil = null
      }
      supabase.auth.onAuthStateChange((event) => {
        if (event === 'SIGNED_OUT') this.perfil = null
      })
      this.pronto = true
    },

    async carregarPerfil(id) {
      const { data, error } = await supabase
        .from('perfis')
        .select('id, nome, login, papel, ativo, oculto')
        .eq('id', id)
        .maybeSingle()
      if (error) throw error
      // Usuário inativo não enxerga nem o próprio perfil (RLS), então vem null.
      this.perfil = data && data.ativo ? data : null
      return this.perfil
    },

    async login(login, password) {
      const l = normalizeLogin(login)
      if (!LOGIN_REGEX.test(l)) return { ok: false, error: 'Usuário ou senha inválidos.' }

      const { data, error } = await supabase.auth.signInWithPassword({ email: `${l}@${DOMINIO_LOGIN}`, password })
      if (error) {
        if (error.code === 'user_banned') return { ok: false, error: 'Este usuário está inativo. Procure o administrador.' }
        if (error.code === 'invalid_credentials' || error.status === 400) {
          return { ok: false, error: 'Usuário ou senha inválidos.' }
        }
        if (error.name === 'AuthRetryableFetchError' || !error.status) {
          return { ok: false, error: 'Sem conexão com o servidor. Verifique a internet.' }
        }
        return { ok: false, error: 'Não foi possível entrar. Tente novamente.' }
      }

      try {
        const perfil = await this.carregarPerfil(data.user.id)
        if (!perfil) {
          await supabase.auth.signOut()
          return { ok: false, error: 'Este usuário está inativo. Procure o administrador.' }
        }
      } catch (e) {
        console.error(e)
        await supabase.auth.signOut()
        return { ok: false, error: 'Não foi possível carregar seu perfil. Tente novamente.' }
      }
      return { ok: true }
    },

    async logout() {
      try {
        await supabase.auth.signOut()
      } catch (e) {
        console.error(e)
      }
      this.perfil = null
    },

    /** Troca a senha do próprio usuário. */
    async trocarMinhaSenha(nova) {
      const { error } = await supabase.auth.updateUser({ password: nova })
      if (!error) return { ok: true }
      if (error.code === 'same_password') return { ok: false, error: 'A nova senha precisa ser diferente da atual.' }
      if (error.code === 'weak_password') return { ok: false, error: 'Senha fraca demais.' }
      return { ok: false, error: 'Não foi possível trocar a senha. Tente novamente.' }
    },

    /** Atualiza o perfil em memória depois de alterar os próprios dados. */
    aplicarPerfil(p) {
      if (this.perfil && p?.id === this.perfil.id) this.perfil = { ...this.perfil, ...p }
    },
  },
})

if (import.meta.hot) import.meta.hot.accept(acceptHMRUpdate(useAuthStore, import.meta.hot))
