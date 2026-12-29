import { formatCapacity } from './format'

/**
 * Gases e tamanhos de cilindro disponíveis para seleção (fixos, sem cadastro).
 * Unidades: CO2 em kg; oxigênio e nitrogênio em m³.
 */
export const GASES = [
  {
    id: 'co2',
    label: 'CO2',
    name: 'Gás carbônico',
    symbol: 'CO2',
    unit: 'kg',
    sizes: [2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 7, 9, 10, 15, 20, 23, 25, 30, 33, 40, 45],
  },
  {
    id: 'o2',
    label: 'Oxigênio',
    name: 'Oxigênio',
    symbol: 'O2',
    unit: 'm³',
    sizes: [1, 2, 3, 4, 6, 7, 10],
  },
  {
    id: 'n2',
    label: 'Nitrogênio',
    name: 'Nitrogênio',
    symbol: 'N2',
    unit: 'm³',
    sizes: [1, 2, 3, 4, 6, 7, 10],
  },
]

export const findGas = (id) => GASES.find((g) => g.id === id) || null

/** Descrição do item: "CO2 2,5 kg", "Nitrogênio 7 m³". */
function lineLabel(gasId, capacity) {
  const g = findGas(gasId)
  return g ? `${g.label} ${formatCapacity(capacity, g.unit)}` : formatCapacity(capacity)
}

/** Monta a linha que fica salva na operação. */
export function makeLine(gasId, capacity, quantity) {
  const g = findGas(gasId)
  return {
    gas: gasId,
    capacity: Number(capacity),
    unit: g?.unit ?? '',
    quantity: Number(quantity),
    label: lineLabel(gasId, capacity),
    gasName: g?.name ?? '',
  }
}

/**
 * Soma do volume/peso por gás (tamanho × quantidade), na ordem de GASES.
 * Ex.: 2× CO2 2,5 kg + 1× CO2 2 kg → [{ label: 'CO2', amount: 7, unit: 'kg', text: 'CO2 7 kg' }]
 */
export function totalsByGas(lines) {
  const sums = new Map()
  for (const l of lines) {
    const g = findGas(l.gas)
    const cap = Number(l.capacity)
    const qty = Number(l.quantity)
    if (!g || !(cap > 0) || !(qty > 0)) continue
    const entry = sums.get(g.id) ?? { order: GASES.indexOf(g), label: g.label, unit: g.unit, amount: 0 }
    entry.amount += cap * qty
    sums.set(g.id, entry)
  }
  return [...sums.values()]
    .sort((a, b) => a.order - b.order)
    .map(({ label, amount, unit }) => ({ label, amount, unit, text: `${label} ${formatCapacity(amount, unit)}` }))
}

/** Chave para comparar/somar linhas do mesmo gás e tamanho. */
export const lineKey = (l) => `${l.gas}:${Number(l.capacity)}`
