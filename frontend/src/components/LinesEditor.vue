<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { useItemsStore } from '@/stores/items'
import AppIcon from './AppIcon.vue'

/**
 * Lista de itens + quantidade, escolhidos do cadastro de itens.
 * v-model: [{ key, itemId, quantity }]
 */
const lines = defineModel({ type: Array, required: true })
defineProps({
  error: { type: String, default: '' },
  labelledby: { type: String, default: '' },
})

const catalog = useItemsStore()

// Itens já escolhidos que foram inativados depois: continuam aparecendo para não
// sumirem do registro, mas não podem ser escolhidos de novo.
const inactiveChosen = computed(() =>
  [...new Set(lines.value.map((l) => Number(l.itemId)).filter(Boolean))]
    .filter((id) => !catalog.isSelectable(id))
    .map((id) => catalog.findItem(id))
    .filter(Boolean),
)

// Itens que foram excluídos do cadastro depois de usados: aparecem com o nome salvo,
// mas é preciso escolher outro para salvar.
const deletedChosen = computed(() => {
  const seen = new Set()
  return lines.value.filter((l) => {
    const id = Number(l.itemId)
    if (!id || catalog.findItem(id) || seen.has(id)) return false
    seen.add(id)
    return true
  })
})

function addLine() {
  lines.value = [...lines.value, ...formLinesFrom()]
}

function removeLine(key) {
  const rest = lines.value.filter((l) => l.key !== key)
  lines.value = rest.length ? rest : formLinesFrom()
}
</script>

<script>
/** Validação compartilhada pelas telas de retirada e entrega. */
export function validateLines(lines, catalog) {
  if (lines.some((l) => !l.itemId)) return 'Selecione o item em todas as linhas (ou remova a linha vazia).'
  const gone = lines.find((l) => !catalog.findItem(l.itemId))
  if (gone) return `${gone.label || 'Um item'} foi excluído do cadastro. Escolha outro item nessa linha.`
  if (lines.some((l) => !Number.isInteger(Number(l.quantity)) || Number(l.quantity) < 1))
    return 'Informe a quantidade de cada item (número inteiro, a partir de 1).'
  const ids = lines.map((l) => Number(l.itemId))
  const dup = ids.find((id, i) => ids.indexOf(id) !== i)
  if (dup)
    return `${catalog.findItem(dup)?.name ?? 'Um item'} foi adicionado mais de uma vez. Use uma linha só e ajuste a quantidade.`
  return ''
}

let k = 0
/** Converte linhas salvas em linhas do formulário (sempre ao menos uma). */
export function formLinesFrom(saved) {
  return saved?.length
    ? saved.map((l) => ({ key: `s${++k}`, itemId: l.itemId, quantity: l.quantity, label: l.label }))
    : [{ key: `s${++k}`, itemId: '', quantity: 1 }]
}
</script>

<template>
  <div class="lines-editor">
    <div v-if="!catalog.selectableGroups.length" class="alert alert-warning">
      Nenhum item ativo cadastrado.
      <RouterLink :to="{ name: 'itens' }">Cadastre os itens</RouterLink> para continuar.
    </div>

    <div class="head" aria-hidden="true">
      <span>Item</span>
      <span>Qtd.</span>
      <span />
    </div>

    <div class="lines" role="group" :aria-labelledby="labelledby || undefined">
      <div v-for="(line, i) in lines" :key="line.key" class="line">
        <select
          v-model="line.itemId"
          class="input"
          :class="{ 'has-error': error && !line.itemId }"
          :aria-label="`Item ${i + 1}`"
        >
          <option value="" disabled>Selecione o item…</option>
          <optgroup v-for="g in catalog.selectableGroups" :key="g.type.id" :label="g.type.name">
            <option v-for="it in g.items" :key="it.id" :value="it.id">{{ it.name }}</option>
          </optgroup>
          <optgroup v-if="inactiveChosen.length" label="Inativos">
            <option v-for="it in inactiveChosen" :key="it.id" :value="it.id" disabled>{{ it.name }} (inativo)</option>
          </optgroup>
          <optgroup v-if="deletedChosen.length" label="Excluídos do cadastro">
            <option v-for="l in deletedChosen" :key="l.itemId" :value="l.itemId" disabled>
              {{ l.label || 'Item' }} (excluído)
            </option>
          </optgroup>
        </select>
        <input
          v-model.number="line.quantity"
          class="input qty"
          type="number"
          inputmode="numeric"
          min="1"
          step="1"
          :aria-label="`Quantidade do item ${i + 1}`"
        />
        <button
          type="button"
          class="remove"
          :aria-label="`Remover item ${i + 1}`"
          title="Remover"
          @click="removeLine(line.key)"
        >
          <AppIcon name="trash" />
        </button>
      </div>
    </div>

    <button type="button" class="btn btn-sm btn-ghost add" @click="addLine">
      <AppIcon name="plus" /><span>Adicionar item</span>
    </button>
    <span v-if="error" class="field-error">{{ error }}</span>
  </div>
</template>

<style scoped>
.lines-editor {
  display: grid;
  gap: 8px;
}

.head,
.line {
  display: grid;
  grid-template-columns: 1fr 96px 44px;
  gap: 8px;
  align-items: center;
}

.head {
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.head span:nth-child(2) {
  text-align: center;
}

.lines {
  display: grid;
  gap: 8px;
}

.qty {
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.remove {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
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

.add {
  justify-self: start;
  margin-left: -6px;
}

@media (max-width: 767px) {
  .head,
  .line {
    grid-template-columns: 1fr 72px 40px;
    gap: 6px;
  }
}
</style>
