import { defineStore, acceptHMRUpdate } from 'pinia'
import { loadState, saveState, removeState } from '@/utils/storage'
import { useUsersStore } from './users'

export const useAuthStore = defineStore('auth', {
  state: () => ({
    userId: loadState('session', null),
  }),

  getters: {
    user(state) {
      const users = useUsersStore()
      const u = state.userId != null ? users.findById(state.userId) : null
      return u && u.active ? u : null
    },
    isAuthenticated() {
      return Boolean(this.user)
    },
  },

  actions: {
    login(login, password) {
      const users = useUsersStore()
      const u = users.findByLogin(login)
      if (!u || u.password !== password) {
        return { ok: false, error: 'Usuário ou senha inválidos.' }
      }
      if (!u.active) {
        return { ok: false, error: 'Este usuário está inativo. Procure o administrador.' }
      }
      this.userId = u.id
      saveState('session', u.id)
      return { ok: true }
    },

    logout() {
      this.userId = null
      removeState('session')
    },
  },
})

// Atualiza a store sem recarregar a página durante o desenvolvimento.
if (import.meta.hot) import.meta.hot.accept(acceptHMRUpdate(useAuthStore, import.meta.hot))
