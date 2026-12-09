import { defineStore, acceptHMRUpdate } from 'pinia'
import { loadState, saveState } from '@/utils/storage'
import { formatCapacity } from '@/utils/format'

// Unidades de medida aceitas para a capacidade do cilindro.
export const UNITS = ['kg', 'm³']

// Dados iniciais. Tudo pode ser alterado pela tela "Itens", sem mexer no código.
const SEED_TYPES = [
  { id: 1, name: 'Oxigênio', symbol: 'O2', unit: 'm³', active: true },
  { id: 2, name: 'Gás carbônico', symbol: 'CO2', unit: 'kg', active: true },
]
// Capacidades de oxigênio são só exemplos para a demonstração; o cliente ajusta.
const SEED_CAPACITIES = {
  1: [1, 3, 7, 10],
  2: [2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 7, 9, 10, 15, 20, 23, 25, 30, 33, 40, 45],
}

/** Nome sugerido para um item: "CO2 2,5 kg". */
export function suggestItemName(type, capacity, unit) {
  const base = type ? type.symbol || type.name : ''
  const cap = Number(capacity) > 0 ? formatCapacity(capacity, unit) : ''
  return [base, cap].filter(Boolean).join(' ')
}

function seedItems() {
  let id = 0
  return SEED_TYPES.flatMap((type) =>
    SEED_CAPACITIES[type.id].map((capacity) => ({
      id: ++id,
      name: suggestItemName(type, capacity, type.unit),
      gasTypeId: type.id,
      capacity,
      unit: type.unit,
      active: true,
    })),
  )
}

const byCapacity = (a, b) => a.unit.localeCompare(b.unit) || a.capacity - b.capacity || a.name.localeCompare(b.name)

export const useItemsStore = defineStore('items', {
  state: () => ({
    types: loadState('gas-types', SEED_TYPES),
    items: loadState('items', null) || seedItems(),
  }),

  getters: {
    /** Tipos em ordem alfabética, ativos primeiro. */
    sortedTypes: (state) =>
      [...state.types].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name)),

    /** Itens que podem ser escolhidos numa entrega: item ativo de um tipo ativo. */
    selectableGroups() {
      return this.sortedTypes
        .filter((t) => t.active)
        .map((type) => ({ type, items: this.items.filter((i) => i.gasTypeId === type.id && i.active).sort(byCapacity) }))
        .filter((g) => g.items.length)
    },
  },

  actions: {
    persist() {
      saveState('gas-types', this.types)
      saveState('items', this.items)
    },

    findType(id) {
      return this.types.find((t) => t.id === Number(id)) || null
    },

    findItem(id) {
      return this.items.find((i) => i.id === Number(id)) || null
    },

    itemsOfType(typeId) {
      return this.items.filter((i) => i.gasTypeId === Number(typeId)).sort(byCapacity)
    },

    isSelectable(id) {
      const item = this.findItem(id)
      return Boolean(item?.active && this.findType(item.gasTypeId)?.active)
    },

    // ---------- Tipos de gás ----------
    typeNameExists(name, exceptId = null) {
      const key = name.trim().toLowerCase()
      return this.types.some((t) => t.id !== exceptId && t.name.trim().toLowerCase() === key)
    },

    createType({ name, symbol, unit }) {
      const type = {
        id: Math.max(0, ...this.types.map((t) => t.id)) + 1,
        name: name.trim(),
        symbol: symbol.trim(),
        unit,
        active: true,
      }
      this.types.push(type)
      this.persist()
      return type
    },

    updateType(id, { name, symbol, unit }) {
      const type = this.findType(id)
      if (!type) return null
      Object.assign(type, { name: name.trim(), symbol: symbol.trim(), unit })
      this.persist()
      return type
    },

    setTypeActive(id, active) {
      const type = this.findType(id)
      if (!type) return
      type.active = active
      this.persist()
    },

    /**
     * Exclui o tipo junto com os itens dele. As operações já registradas não são
     * afetadas: guardam uma cópia do nome, gás e capacidade de cada item.
     */
    removeType(id) {
      const i = this.types.findIndex((t) => t.id === Number(id))
      if (i === -1) return false
      this.types.splice(i, 1)
      this.items = this.items.filter((it) => it.gasTypeId !== Number(id))
      this.persist()
      return true
    },

    // ---------- Itens ----------
    itemExists(gasTypeId, capacity, unit, exceptId = null) {
      return this.items.some(
        (i) => i.id !== exceptId && i.gasTypeId === Number(gasTypeId) && i.capacity === capacity && i.unit === unit,
      )
    },

    createItem({ name, gasTypeId, capacity, unit }) {
      const item = {
        id: Math.max(0, ...this.items.map((i) => i.id)) + 1,
        name: name.trim(),
        gasTypeId: Number(gasTypeId),
        capacity,
        unit,
        active: true,
      }
      this.items.push(item)
      this.persist()
      return item
    },

    updateItem(id, { name, gasTypeId, capacity, unit }) {
      const item = this.findItem(id)
      if (!item) return null
      Object.assign(item, { name: name.trim(), gasTypeId: Number(gasTypeId), capacity, unit })
      this.persist()
      return item
    },

    setItemActive(id, active) {
      const item = this.findItem(id)
      if (!item) return
      item.active = active
      this.persist()
    },

    /** Exclusão definitiva. As operações já registradas mantêm a cópia do item. */
    removeItem(id) {
      const i = this.items.findIndex((it) => it.id === Number(id))
      if (i === -1) return false
      this.items.splice(i, 1)
      this.persist()
      return true
    },
  },
})

// Atualiza a store sem recarregar a página durante o desenvolvimento.
if (import.meta.hot) import.meta.hot.accept(acceptHMRUpdate(useItemsStore, import.meta.hot))
