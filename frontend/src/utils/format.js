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

export function formatNumber(n) {
  return String(n).padStart(5, '0')
}


/** Capacidade com vírgula decimal: 2.5 → "2,5 kg". */
export function formatCapacity(capacity, unit = '') {
  const n = Number(capacity)
  const text = Number.isFinite(n) ? n.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : ''
  return unit ? `${text} ${unit}` : text
}

/** Lê número digitado com vírgula ou ponto ("2,5" → 2.5). Retorna NaN se inválido. */
export function parseDecimal(value) {
  const s = String(value ?? '').trim().replace(/\s/g, '').replace(',', '.')
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN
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
