import { defineStore, acceptHMRUpdate } from 'pinia'
import { loadState, saveState } from '@/utils/storage'
import { formatCapacity } from '@/utils/format'
import { useItemsStore } from './items'

/*
 * Uma OPERAÇÃO tem duas etapas, com o mesmo número sequencial:
 *   1. Retirada (pickup)   → protocolo R-0001: cilindros vazios recolhidos no cliente.
 *   2. Entrega  (delivery) → protocolo D-0001: cilindros cheios levados de volta.
 * O protocolo D nunca tem numeração própria: é sempre derivado do número da operação.
 *
 * Etapa: { at, lines, notes, signature, signedAt, by, issuedAt, updatedAt }
 * Linha: { itemId, quantity, label, gasName, capacity, unit } — cópia do item no momento,
 *        para o histórico e os comprovantes não mudarem se o cadastro mudar depois.
 */
const STORAGE_KEY = 'operations-v1'
const SEQ_KEY = 'operations-seq' // último número usado (nunca é reaproveitado)

export const STATUS = {
  aguardando: 'Aguardando entrega',
  concluida: 'Concluída',
}

const pad4 = (n) => String(n).padStart(4, '0')
export const protocolR = (number) => `R-${pad4(number)}`
export const protocolD = (number) => `D-${pad4(number)}`

/** Descrição de uma linha para listas: "2x CO2 6 kg". */
export const describeLine = (l) => `${l.quantity}x ${l.label}`
export const totalQty = (lines) => lines.reduce((s, l) => s + Number(l.quantity || 0), 0)

// ---------------------------------------------------------------------------
// Dados de demonstração
// ---------------------------------------------------------------------------
function ago(days, hours = 0) {
  const d = new Date()
  d.setMinutes(0, 0, 0)
  d.setDate(d.getDate() - days)
  d.setHours(d.getHours() - hours)
  return d.toISOString()
}

function seed(catalog, makeLines) {
  // [cliente, endereço, retirada (dias, horas atrás), entrega (dias, horas atrás) | null, itens]
  const rows = [
    ['Bar do Zé', 'Rua das Acácias, 145 – Jardim Primavera, Campinas/SP', [0, 2], null, [['CO2', 6, 2], ['CO2', 4, 1]]],
    ['Clínica Vida Plena', 'Av. Brasil, 2310 – Centro, Campinas/SP', [0, 5], null, [['O2', 7, 2]]],
    ['Ana Paula Moreira', 'Rua Tiradentes, 88 – Vila Nova, Campinas/SP', [1, 3], null, [['O2', 1, 1], ['O2', 3, 1]]],
    ['Restaurante Sabor Caseiro Ltda.', 'Rua XV de Novembro, 501 – Centro, Campinas/SP', [1, 6], [1, 1], [['CO2', 25, 2], ['CO2', 6, 1]]],
    ['Francisco de Assis Pereira', 'Rua Dom Pedro II, 1200 – Bonfim, Campinas/SP', [2, 4], [1, 9], [['O2', 10, 1]]],
    ['Chopperia Bom Malte', 'Rua Barão de Jaguara, 77 – Cambuí, Campinas/SP', [3, 4], [3, 1], [['CO2', 30, 2]]],
    ['Paulo Sérgio Nunes', 'Av. Orosimbo Maia, 980 – Vila Itapura, Campinas/SP', [4, 0], null, [['CO2', 10, 3]]],
    ['Padaria Pão Dourado', 'Rua Coronel Quirino, 330 – Cambuí, Campinas/SP', [5, 2], [5, 0], [['CO2', 6, 2], ['CO2', 2.5, 1]]],
    ['Antônia Gomes da Silva', 'Rua Maria Monteiro, 64 – Cambuí, Campinas/SP', [6, 5], [6, 3], [['O2', 7, 1]]],
    ['Bar e Lanches Esquina', 'Rua Sampainho, 215 – Taquaral, Campinas/SP', [8, 1], [7, 6], [['CO2', 45, 1], ['CO2', 3.5, 2]]],
  ]
  const find = (symbol, capacity) =>
    catalog.items.find((i) => i.capacity === capacity && catalog.findType(i.gasTypeId)?.symbol === symbol)
  const stage = (at, raw, notes = '') => ({
    at,
    lines: makeLines(
      raw.map(([s, c, quantity]) => ({ itemId: find(s, c)?.id, quantity })).filter((l) => l.itemId),
    ),
    notes,
    signature: null,
    signedAt: null,
    by: 'Administrador',
    issuedAt: at,
    updatedAt: null,
  })

  const total = rows.length
  return rows.map(([clientName, address, p, d, raw], i) => ({
    number: total - i,
    clientName,
    address,
    pickup: stage(ago(...p), raw, i === 0 ? 'Cliente pediu entrega até sexta.' : ''),
    delivery: d ? stage(ago(...d), raw) : null,
    status: d ? 'concluida' : 'aguardando',
  }))
}

/**
 * Converte as "entregas" da versão anterior (uma etapa só) em operações:
 * entrega aberta → aguardando entrega; finalizada → concluída (mesmos itens nas duas etapas).
 */
function migrate(old, catalog) {
  // Completa tipo de gás e capacidade a partir do cadastro (a versão anterior só guardava o nome).
  const enrich = (l) => {
    const item = catalog.findItem(l.itemId)
    return {
      gasName: item ? catalog.findType(item.gasTypeId)?.name ?? '' : '',
      capacity: item?.capacity ?? null,
      unit: item?.unit ?? '',
      ...l,
    }
  }
  return old.map((d) => {
    const lines = (d.lines ?? []).map(enrich)
    const legacy = d.legacyContainers || d.containers || ''
    const base = { lines, signature: null, signedAt: null, by: '', updatedAt: null }
    const pickup = { ...base, at: d.openedAt, notes: legacy, issuedAt: d.openedAt }
    const delivery =
      d.status === 'finalizado'
        ? { ...base, at: d.finishedAt, notes: '', signature: d.signature ?? null, signedAt: d.signedAt ?? null, issuedAt: d.finishedAt }
        : null
    return {
      number: d.number,
      clientName: d.clientName,
      address: d.address ?? '',
      pickup,
      delivery,
      status: delivery ? 'concluida' : 'aguardando',
    }
  })
}

function load(catalog, makeLines) {
  const current = loadState(STORAGE_KEY, null)
  if (current) return current
  const old = loadState('deliveries-v3', null) || loadState('deliveries-v2', null)
  return old ? migrate(old, catalog) : seed(catalog, makeLines)
}

/** Monta as linhas a partir do formulário ({ itemId, quantity }), com a cópia dos dados do item. */
function buildLines(lines) {
  const catalog = useItemsStore()
  return lines.map(({ itemId, quantity }) => {
    const item = catalog.findItem(itemId)
    const type = item ? catalog.findType(item.gasTypeId) : null
    return {
      itemId: Number(itemId),
      quantity: Number(quantity),
      label: item?.name ?? 'Item removido',
      gasName: type?.name ?? '',
      capacity: item?.capacity ?? null,
      unit: item?.unit ?? '',
    }
  })
}

/** Capacidade de uma linha já formatada ("2,5 kg"). */
export const lineCapacity = (l) => (l.capacity != null ? formatCapacity(l.capacity, l.unit) : '—')

export const useOperationsStore = defineStore('operations', {
  state: () => ({
    items: load(useItemsStore(), buildLines),
    seq: loadState(SEQ_KEY, 0),
  }),

  getters: {
    sorted: (state) => [...state.items].sort((a, b) => b.number - a.number),
    counts: (state) => ({
      todas: state.items.length,
      aguardando: state.items.filter((o) => o.status === 'aguardando').length,
      concluida: state.items.filter((o) => o.status === 'concluida').length,
    }),
  },

  actions: {
    persist() {
      saveState(STORAGE_KEY, this.items)
      saveState(SEQ_KEY, this.seq)
    },

    getByNumber(number) {
      return this.items.find((o) => o.number === Number(number)) || null
    },

    /** Próximo número da sequência. Nunca repete, nem se uma operação for excluída. */
    nextNumber() {
      let n = Math.max(this.seq, 0, ...this.items.map((o) => o.number)) + 1
      while (this.getByNumber(n)) n++
      return n
    },

    /** Etapa 1: registra a retirada e gera o protocolo R. */
    createPickup({ clientName, address, at, lines, notes, signature }, by = '') {
      const now = new Date().toISOString()
      const number = this.nextNumber()
      const op = {
        number,
        clientName: clientName.trim(),
        address: address.trim(),
        pickup: {
          at,
          lines: buildLines(lines),
          notes: notes.trim(),
          signature: signature || null,
          signedAt: signature ? now : null,
          by,
          issuedAt: now,
          updatedAt: null,
        },
        delivery: null,
        status: 'aguardando',
      }
      this.seq = number
      this.items.push(op)
      this.persist()
      return op
    },

    /** Corrige a retirada enquanto a entrega não foi registrada. O protocolo não muda. */
    updatePickup(number, { clientName, address, at, lines, notes, signature }) {
      const op = this.getByNumber(number)
      if (!op || op.status !== 'aguardando') return null
      const p = op.pickup
      op.clientName = clientName.trim()
      op.address = address.trim()
      if (signature !== p.signature) p.signedAt = signature ? new Date().toISOString() : null
      Object.assign(p, {
        at,
        lines: buildLines(lines),
        notes: notes.trim(),
        signature: signature || null,
        updatedAt: new Date().toISOString(),
      })
      this.persist()
      return op
    },

    /** Etapa 2: registra a entrega dos cilindros cheios (protocolo D) e conclui a operação. */
    registerDelivery(number, { at, lines, notes, signature }, by = '') {
      const op = this.getByNumber(number)
      if (!op || op.status !== 'aguardando') return null
      const now = new Date().toISOString()
      op.delivery = {
        at,
        lines: buildLines(lines),
        notes: notes.trim(),
        signature: signature || null,
        signedAt: signature ? now : null,
        by,
        issuedAt: now,
        updatedAt: null,
      }
      op.status = 'concluida'
      this.persist()
      return op
    },

    /** Exclui uma operação que ainda aguarda entrega. O número não volta a ser usado. */
    remove(number) {
      const i = this.items.findIndex((o) => o.number === Number(number))
      if (i === -1 || this.items[i].status !== 'aguardando') return false
      this.seq = Math.max(this.seq, this.items[i].number)
      this.items.splice(i, 1)
      this.persist()
      return true
    },
  },
})

// Atualiza a store sem recarregar a página durante o desenvolvimento.
if (import.meta.hot) import.meta.hot.accept(acceptHMRUpdate(useOperationsStore, import.meta.hot))
