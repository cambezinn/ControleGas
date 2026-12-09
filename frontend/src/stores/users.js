import { defineStore, acceptHMRUpdate } from 'pinia'
import { loadState, saveState } from '@/utils/storage'

// Dados de demonstração. Em produção as senhas ficam no backend (com hash), nunca no navegador.
const SEED = [
  { id: 1, name: 'Administrador', login: 'admin', password: 'admin123', active: true },
  { id: 2, name: 'Carlos Henrique Souza', login: 'carlos', password: '1234', active: true },
  { id: 3, name: 'Juliana Ferreira Lima', login: 'juliana', password: '1234', active: true },
  { id: 4, name: 'Marcos Paulo Ribeiro', login: 'marcos', password: '1234', active: false },
]

export const normalizeLogin = (login) => String(login || '').trim().toLowerCase()

export const useUsersStore = defineStore('users', {
  state: () => ({
    items: loadState('users', SEED),
  }),

  getters: {
    sorted: (state) =>
      [...state.items].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name)),
    activeCount: (state) => state.items.filter((u) => u.active).length,
  },

  actions: {
    persist() {
      saveState('users', this.items)
    },

    findById(id) {
      return this.items.find((u) => u.id === id) || null
    },

    findByLogin(login) {
      const key = normalizeLogin(login)
      return this.items.find((u) => u.login === key) || null
    },

    loginExists(login) {
      return Boolean(this.findByLogin(login))
    },

    create({ name, login, password }) {
      const id = Math.max(0, ...this.items.map((u) => u.id)) + 1
      const user = {
        id,
        name: name.trim(),
        login: normalizeLogin(login),
        password,
        active: true,
      }
      this.items.push(user)
      this.persist()
      return user
    },

    setActive(id, active) {
      const user = this.findById(id)
      if (!user) return
      user.active = active
      this.persist()
    },
  },
})

// Atualiza a store sem recarregar a página durante o desenvolvimento.
if (import.meta.hot) import.meta.hot.accept(acceptHMRUpdate(useUsersStore, import.meta.hot))
