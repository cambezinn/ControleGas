<script setup>
import { computed, ref } from 'vue'
import { GASES, findGas, makeLine, lineKey, totalsByGas } from '@/utils/gases'
import { formatCapacity, formatThousands } from '@/utils/format'
import AppIcon from './AppIcon.vue'

/**
 * Escolha dos cilindros em grade: tipo de gás → tamanho → quantidade → Adicionar.
 * Gases e tamanhos são fixos (src/utils/gases.js).
 * v-model: [{ key, gas, capacity, unit, quantity, label, gasName }]
 */
const lines = defineModel({ type: Array, required: true })
defineProps({
  error: { type: String, default: '' },
  labelledby: { type: String, default: '' },
})

const gasId = ref(GASES[0].id)
const size = ref(null)
const quantity = ref(1)
const aviso = ref('')

const current = computed(() => findGas(gasId.value))

function escolherGas(id) {
  if (id === gasId.value) return
  gasId.value = id
  size.value = null
}

function mudarQtd(delta) {
  aviso.value = ''
  quantity.value = limitar((Math.floor(Number(quantity.value)) || 1) + delta)
}

/** Quantidade inválida fica no campo, com aviso: ninguém registra um número que não digitou. */
function conferirQtd() {
  const n = Number(quantity.value)
  aviso.value = !Number.isInteger(n) || n < 1 ? 'Informe um número inteiro, a partir de 1.' : n > QTD_MAX ? MSG_QTD_MAX : ''
  return !aviso.value
}

function adicionar() {
  if (!conferirQtd()) return
  if (size.value == null) {
    aviso.value = 'Escolha o tamanho.'
    return
  }
  const novo = makeLine(gasId.value, size.value, quantity.value)
  const existing = lines.value.find((l) => lineKey(l) === lineKey(novo))
  if (existing) {
    // Mesmo gás e tamanho de novo: soma na linha que já existe.
    if (Number(existing.quantity) + quantity.value > QTD_MAX) {
      aviso.value = MSG_QTD_MAX
      return
    }
    lines.value = lines.value.map((l) =>
      l === existing ? { ...l, quantity: Number(l.quantity) + quantity.value } : l,
    )
  } else {
    lines.value = [...lines.value, ...formLinesFrom([novo])]
  }
  size.value = null
  quantity.value = 1
}

function mudarQtdLinha(key, delta) {
  lines.value = lines.value.map((l) =>
    l.key === key ? { ...l, quantity: limitar((Number(l.quantity) || 1) + delta) } : l,
  )
}

function removerLinha(key) {
  lines.value = lines.value.filter((l) => l.key !== key)
}

// Tamanho escolhido sem tocar em "Adicionar": as telas avisam antes de salvar.
defineExpose({ pendente: () => size.value != null })

// Total por gás: soma de tamanho × quantidade (ex.: "CO2 7 kg", "Nitrogênio 3 m³").
const totals = computed(() => totalsByGas(lines.value))
</script>

<script>
// Limite técnico (o mesmo do banco), só para barrar erro de digitação.
const QTD_MAX = 999999
const MSG_QTD_MAX = `A quantidade máxima por item é ${QTD_MAX.toLocaleString('pt-BR')}.`
const limitar = (n) => Math.min(QTD_MAX, Math.max(1, n))

export const ITEM_PENDENTE = 'Há um tamanho escolhido que não foi adicionado. Toque em "Adicionar" ou desmarque o tamanho.'

/** Validação compartilhada pelas telas de retirada e devolução. */
export function validateLines(lines) {
  if (!lines.length) return 'Adicione ao menos um cilindro.'
  if (lines.some((l) => !Number.isInteger(Number(l.quantity)) || Number(l.quantity) < 1))
    return 'Informe a quantidade de cada cilindro (número inteiro, a partir de 1).'
  if (lines.some((l) => Number(l.quantity) > QTD_MAX)) return MSG_QTD_MAX
  return ''
}

let k = 0
/** Converte linhas salvas em linhas do formulário (cópia, com uma chave para a lista). */
export function formLinesFrom(saved) {
  return (saved ?? []).map((l) => ({ ...l, key: `s${++k}` }))
}

/** Linhas do formulário → linhas para salvar (sem a chave). */
export function linesToSave(lines) {
  return lines.map((l) => {
    const linha = { ...l, quantity: Number(l.quantity) }
    delete linha.key
    return linha
  })
}
</script>

<template>
  <div class="lines-editor" role="group" :aria-labelledby="labelledby || undefined">
    <div class="picker">
      <span class="sub-label">Tipo de gás</span>
      <div class="types" role="radiogroup" aria-label="Tipo de gás">
        <button
          v-for="g in GASES"
          :key="g.id"
          type="button"
          role="radio"
          class="type-btn"
          :class="{ active: g.id === gasId }"
          :aria-checked="g.id === gasId"
          @click="escolherGas(g.id)"
        >
          <span class="type-main">{{ g.label }}</span>
          <span class="type-unit">{{ g.unit }}</span>
        </button>
      </div>

      <template v-if="current">
        <span class="sub-label">Tamanho ({{ current.unit }})</span>
        <div class="sizes" role="radiogroup" :aria-label="`Tamanho em ${current.unit}`">
          <button
            v-for="s in current.sizes"
            :key="s"
            type="button"
            role="radio"
            class="size-btn"
            :class="{ active: s === size }"
            :aria-checked="s === size"
            @click="size = s === size ? null : s"
          >
            {{ formatCapacity(s) }}
          </button>
        </div>

        <span class="sub-label">Quantidade de cilindros</span>
        <div class="qty-row">
          <div class="stepper">
            <button type="button" class="step" aria-label="Diminuir quantidade" :disabled="quantity <= 1" @click="mudarQtd(-1)">
              −
            </button>
            <input
              v-model.number="quantity"
              class="step-value"
              type="number"
              inputmode="numeric"
              min="1"
              :max="QTD_MAX"
              step="1"
              aria-label="Quantidade de cilindros"
              @blur="conferirQtd"
              @keydown.enter.prevent="adicionar"
            />
            <button type="button" class="step" aria-label="Aumentar quantidade" :disabled="quantity >= QTD_MAX" @click="mudarQtd(1)">+</button>
          </div>
          <button
            type="button"
            class="btn btn-outline add"
            :disabled="size == null"
            :title="size != null ? '' : 'Escolha o tamanho primeiro'"
            @click="adicionar"
          >
            <AppIcon name="plus" /><span>Adicionar</span>
          </button>
        </div>
        <span v-if="aviso" class="field-error" role="alert">{{ aviso }}</span>
      </template>
    </div>

    <ul v-if="lines.length" class="added">
      <li v-for="l in lines" :key="l.key">
        <span class="added-name">{{ l.label }}</span>
        <div class="mini-stepper">
          <button type="button" :aria-label="`Diminuir ${l.label}`" :disabled="l.quantity <= 1" @click="mudarQtdLinha(l.key, -1)">
            −
          </button>
          <span class="mini-value">{{ formatThousands(l.quantity) }}</span>
          <button type="button" :aria-label="`Aumentar ${l.label}`" :disabled="l.quantity >= QTD_MAX" @click="mudarQtdLinha(l.key, 1)">+</button>
        </div>
        <button type="button" class="remove" :aria-label="`Remover ${l.label}`" title="Remover" @click="removerLinha(l.key)">
          <AppIcon name="trash" />
        </button>
      </li>
    </ul>

    <div class="total">
      <span>Total:</span>
      <div v-if="totals.length" class="total-items">
        <strong v-for="t in totals" :key="t.label + t.unit">{{ t.text }}</strong>
      </div>
      <strong v-else>—</strong>
    </div>
    <span v-if="error" class="field-error">{{ error }}</span>
  </div>
</template>

<style scoped>
.lines-editor {
  display: grid;
  gap: 12px;
}

.picker {
  display: grid;
  gap: 10px;
  padding: 16px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  background: var(--surface);
}

.sub-label {
  margin-top: 4px;
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--navy-800);
}

.sub-label:first-child {
  margin-top: 0;
}

/* ---------- Tipo de gás ---------- */
/* Colunas iguais; com muitos tipos, quebra para a linha de baixo em vez de espremer. */
.types {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(96px, 1fr));
  gap: 8px;
}

.type-btn,
.size-btn,
.step {
  border: 1.5px solid var(--border-strong);
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--navy-900);
  font: inherit;
  cursor: pointer;
  transition: background 0.12s, border-color 0.12s, color 0.12s;
}

.type-btn:hover:not(.active),
.size-btn:hover:not(.active),
.step:hover:not(:disabled) {
  border-color: var(--navy-600);
  background: var(--navy-50);
}

.type-btn.active,
.size-btn.active {
  border-color: var(--navy-700);
  background: var(--navy-700);
  color: #fff;
}

.type-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: 60px;
  padding: 8px 6px;
  line-height: 1.2;
}

.type-main {
  font-weight: 700;
  font-size: 1rem;
  white-space: nowrap;
}

.type-unit {
  font-size: 0.8rem;
  color: var(--text-muted);
}

.type-btn.active .type-unit {
  color: rgba(255, 255, 255, 0.8);
}

/* ---------- Tamanhos ---------- */
.sizes {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
  gap: 8px;
}

.size-btn {
  min-height: 46px;
  padding: 0 4px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

/* ---------- Quantidade ---------- */
.qty-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.stepper {
  display: grid;
  grid-template-columns: 48px 100px 48px;
  gap: 8px;
}

.step {
  height: 48px;
  font-size: 1.4rem;
  line-height: 1;
}

.step:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.step-value {
  width: 100%;
  height: 48px;
  border: 1.5px solid var(--border-strong);
  border-radius: var(--radius);
  font: inherit;
  font-size: 1.2rem;
  font-weight: 700;
  text-align: center;
  font-variant-numeric: tabular-nums;
  color: var(--navy-900);
  -moz-appearance: textfield;
  appearance: textfield;
}

.step-value::-webkit-inner-spin-button,
.step-value::-webkit-outer-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.step-value:focus {
  outline: none;
  border-color: var(--navy-600);
  box-shadow: var(--focus);
}

.add {
  min-height: 48px;
}

/* ---------- Itens adicionados ---------- */
.added {
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
}

.added li {
  display: grid;
  grid-template-columns: 1fr auto 40px;
  align-items: center;
  gap: 10px;
  padding: 8px 8px 8px 14px;
  border-bottom: 1px solid var(--border);
}

.added li:last-child {
  border-bottom: 0;
}

.added-name {
  min-width: 0;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.mini-stepper {
  display: flex;
  align-items: center;
  gap: 4px;
}

.mini-stepper button {
  width: 34px;
  height: 34px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--navy-900);
  font-size: 1.1rem;
  cursor: pointer;
}

.mini-stepper button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.mini-value {
  min-width: 30px;
  text-align: center;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.remove {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.remove:hover {
  background: var(--danger-bg);
  color: var(--danger);
}

.remove svg {
  width: 18px;
  height: 18px;
}

/* ---------- Total ---------- */
.total {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 12px 16px;
  border-radius: var(--radius);
  background: var(--navy-100);
  color: var(--navy-900);
}

/* Um gás por linha, para não espremer quando houver os três. */
.total-items {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

@media (max-width: 767px) {
  .picker {
    padding: 14px 12px;
  }

  /* 5 colunas no celular, como na referência. */
  .sizes {
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 6px;
  }

  .types {
    gap: 6px;
  }

  .stepper {
    grid-template-columns: 44px 88px 44px;
    gap: 6px;
  }

  .add {
    flex: 1;
  }
}
</style>
