const pad = (n) => String(n).padStart(2, '0')

export function formatDate(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`
}

export function formatDateTime(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  return `${formatDate(iso)} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Capacidade com vírgula decimal: 2.5 → "2,5 kg". */

/** Número com separador de milhar: 5793 → "5.793". */
export const formatThousands = (n) => Number(n).toLocaleString('pt-BR')

export function formatCapacity(capacity, unit = '') {
  const n = Number(capacity)
  const text = Number.isFinite(n) ? n.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : ''
  return unit ? `${text} ${unit}` : text
}

/** ISO → valor de <input type="datetime-local"> no fuso do aparelho ("2026-12-07T14:30"). */
export function toLocalInput(iso) {
  const d = iso ? new Date(iso) : new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Valor de <input type="datetime-local"> → ISO. Retorna null se vazio/inválido. */
export function fromLocalInput(value) {
  if (!value) return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}
