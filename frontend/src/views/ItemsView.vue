<script setup>
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { useItemsStore, suggestItemName, UNITS } from '@/stores/items'
import { useUiStore } from '@/stores/ui'
import { formatCapacity, parseDecimal } from '@/utils/format'
import AppIcon from '@/components/AppIcon.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'

const catalog = useItemsStore()
const ui = useUiStore()

const confirm = ref(null) // { kind: 'type-off' | 'type-delete' | 'item-delete', target }

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

// =====================================================================
// Tipos de gás
// =====================================================================
const typeFormEl = ref(null)
const typeForm = reactive({ open: false, id: null, name: '', symbol: '', unit: UNITS[0] })
const typeErrors = reactive({ name: '' })

const activeTypes = computed(() => catalog.types.filter((t) => t.active).length)

function abrirTipo(type = null) {
  fecharItem()
  Object.assign(typeForm, {
    open: true,
    id: type?.id ?? null,
    name: type?.name ?? '',
    symbol: type?.symbol ?? '',
    unit: type?.unit ?? UNITS[0],
  })
  typeErrors.name = ''
  nextTick(() => typeFormEl.value?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
}

function fecharTipo() {
  typeForm.open = false
  typeErrors.name = ''
}

function salvarTipo() {
  const name = typeForm.name.trim()
  if (!name) typeErrors.name = 'Informe o nome do gás.'
  else if (catalog.typeNameExists(name, typeForm.id)) typeErrors.name = 'Já existe um tipo de gás com esse nome.'
  else typeErrors.name = ''
  if (typeErrors.name) return

  const fields = { name, symbol: typeForm.symbol, unit: typeForm.unit }
  if (typeForm.id) {
    catalog.updateType(typeForm.id, fields)
    ui.notify(`Tipo ${name} atualizado.`)
  } else {
    const t = catalog.createType(fields)
    ui.notify(`Tipo ${t.name} cadastrado. Agora cadastre as capacidades.`)
  }
  fecharTipo()
}

function alternarTipo(type) {
  if (type.active) {
    confirm.value = { kind: 'type-off', target: type }
  } else {
    catalog.setTypeActive(type.id, true)
    ui.notify(`Tipo ${type.name} reativado.`)
  }
}

// =====================================================================
// Itens (capacidades)
// =====================================================================
const itemFormEl = ref(null)
const itemForm = reactive({ open: false, id: null, gasTypeId: '', capacity: '', unit: UNITS[0], name: '' })
const itemErrors = reactive({ gasTypeId: '', capacity: '', name: '' })
const nameTouched = ref(false)

const suggestion = computed(() =>
  suggestItemName(catalog.findType(itemForm.gasTypeId), parseDecimal(itemForm.capacity), itemForm.unit),
)
// Enquanto o usuário não digitar um nome próprio, o nome acompanha tipo + capacidade.
watch(suggestion, (s) => {
  if (!nameTouched.value) itemForm.name = s
})

// Tipos disponíveis no formulário: os ativos + o tipo atual do item em edição.
const formTypes = computed(() =>
  catalog.sortedTypes.filter((t) => t.active || t.id === Number(itemForm.gasTypeId)),
)

function abrirItem(item = null) {
  fecharTipo()
  const typeId = item?.gasTypeId ?? (typeFilter.value !== 'todos' ? typeFilter.value : catalog.sortedTypes.find((t) => t.active)?.id)
  Object.assign(itemForm, {
    open: true,
    id: item?.id ?? null,
    gasTypeId: typeId ?? '',
    capacity: item ? formatCapacity(item.capacity) : '',
    unit: item?.unit ?? catalog.findType(typeId)?.unit ?? UNITS[0],
    name: item?.name ?? '',
  })
  nameTouched.value = Boolean(item) && item.name !== suggestItemName(catalog.findType(item.gasTypeId), item.capacity, item.unit)
  if (!nameTouched.value) itemForm.name = suggestion.value
  itemErrors.gasTypeId = itemErrors.capacity = itemErrors.name = ''
  nextTick(() => itemFormEl.value?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
}

function fecharItem() {
  itemForm.open = false
}

function trocarTipoDoItem() {
  // Ao trocar o tipo, usa a unidade padrão dele (dá para mudar em seguida).
  const t = catalog.findType(itemForm.gasTypeId)
  if (t) itemForm.unit = t.unit
}

function onNameInput() {
  nameTouched.value = itemForm.name.trim() !== '' && itemForm.name !== suggestion.value
}

function salvarItem() {
  const capacity = parseDecimal(itemForm.capacity)
  itemErrors.gasTypeId = itemForm.gasTypeId ? '' : 'Selecione o tipo de gás.'
  if (!(capacity > 0)) itemErrors.capacity = 'Informe a capacidade (ex.: 2,5).'
  else if (itemForm.gasTypeId && catalog.itemExists(itemForm.gasTypeId, capacity, itemForm.unit, itemForm.id))
    itemErrors.capacity = 'Essa capacidade já está cadastrada para este gás.'
  else itemErrors.capacity = ''
  itemErrors.name = itemForm.name.trim() ? '' : 'Informe o nome do item.'
  if (itemErrors.gasTypeId || itemErrors.capacity || itemErrors.name) return

  const fields = { name: itemForm.name, gasTypeId: itemForm.gasTypeId, capacity, unit: itemForm.unit }
  if (itemForm.id) {
    catalog.updateItem(itemForm.id, fields)
    ui.notify(`Item ${fields.name.trim()} atualizado.`)
    fecharItem()
  } else {
    const it = catalog.createItem(fields)
    ui.notify(`Item ${it.name} cadastrado.`)
    // Continua no formulário para cadastrar a próxima capacidade do mesmo gás.
    itemForm.capacity = ''
    nameTouched.value = false
    itemForm.name = suggestion.value
  }
}

function alternarItem(item) {
  catalog.setItemActive(item.id, !item.active)
  ui.notify(`Item ${item.name} ${item.active ? 'reativado' : 'inativado'}.`)
}

// ---------- Filtros da lista ----------
const typeFilter = ref('todos')
const statusFilter = ref('todos')
const statusOptions = [
  { value: 'todos', label: 'Todos' },
  { value: 'ativos', label: 'Ativos' },
  { value: 'inativos', label: 'Inativos' },
]

const groups = computed(() =>
  catalog.sortedTypes
    .filter((t) => typeFilter.value === 'todos' || t.id === typeFilter.value)
    .map((type) => ({
      type,
      items: catalog
        .itemsOfType(type.id)
        .filter((i) => statusFilter.value === 'todos' || i.active === (statusFilter.value === 'ativos')),
    }))
    .filter((g) => g.items.length || typeFilter.value !== 'todos'),
)

// =====================================================================
// Confirmações
// =====================================================================
const confirmData = computed(() => {
  const c = confirm.value
  if (!c) return null
  const t = c.target
  if (c.kind === 'type-off')
    return {
      title: 'Inativar tipo de gás?',
      message: `Os itens de ${t.name} deixarão de aparecer nas retiradas e entregas. Os itens e as operações já registradas não são alterados, e você pode reativar o tipo depois.`,
      label: 'Inativar',
    }
  const keep = 'As operações já registradas não são alteradas.'
  if (c.kind === 'type-delete') {
    const n = catalog.itemsOfType(t.id).length
    return {
      title: 'Excluir tipo de gás?',
      message: `${t.name} será removido do cadastro${n ? `, junto com ${plural(n, 'item', 'itens')}` : ''}. ${keep}`,
      label: 'Excluir',
    }
  }
  return { title: 'Excluir item?', message: `${t.name} será removido do cadastro. ${keep}`, label: 'Excluir' }
})

function confirmar() {
  const { kind, target } = confirm.value
  confirm.value = null
  if (kind === 'type-off') {
    catalog.setTypeActive(target.id, false)
    ui.notify(`Tipo ${target.name} inativado.`)
  } else if (kind === 'type-delete') {
    if (catalog.removeType(target.id)) ui.notify(`Tipo ${target.name} excluído.`)
    if (itemForm.open && !catalog.findType(itemForm.gasTypeId)) fecharItem()
    if (typeFilter.value === target.id) typeFilter.value = 'todos'
  } else {
    if (catalog.removeItem(target.id)) ui.notify(`Item ${target.name} excluído.`)
    if (itemForm.id === target.id) fecharItem()
  }
}
</script>

<template>
  <div class="page">
    <header class="page-header">
      <div>
        <h1>Itens</h1>
        <p>Cadastre os gases e as capacidades dos cilindros. Só os itens ativos aparecem nas retiradas e entregas.</p>
      </div>
    </header>

    <!-- ===================== Tipos de gás ===================== -->
    <section class="section">
      <div class="section-head">
        <div>
          <h2><AppIcon name="cylinder" /> Tipos de gás</h2>
          <p class="muted">{{ activeTypes }} ativos de {{ catalog.types.length }} cadastrados.</p>
        </div>
        <button v-if="!typeForm.open" type="button" class="btn btn-outline" @click="abrirTipo()">
          <AppIcon name="plus" /><span>Novo tipo</span>
        </button>
      </div>

      <Transition name="slide">
        <form v-if="typeForm.open" ref="typeFormEl" class="card form-card" novalidate @submit.prevent="salvarTipo">
          <div class="form-head">
            <h2>{{ typeForm.id ? 'Editar tipo de gás' : 'Novo tipo de gás' }}</h2>
            <button type="button" class="close-btn" aria-label="Fechar" @click="fecharTipo">
              <AppIcon name="x" />
            </button>
          </div>
          <div class="form-grid type-grid">
            <div class="field">
              <label for="t-name">Nome do gás</label>
              <input
                id="t-name"
                v-model="typeForm.name"
                class="input"
                :class="{ 'has-error': typeErrors.name }"
                type="text"
                autocomplete="off"
                placeholder="Ex.: Nitrogênio"
              />
              <span v-if="typeErrors.name" class="field-error">{{ typeErrors.name }}</span>
            </div>
            <div class="field">
              <label for="t-symbol">Sigla (opcional)</label>
              <input id="t-symbol" v-model="typeForm.symbol" class="input" type="text" autocomplete="off" placeholder="Ex.: N2" />
            </div>
            <div class="field">
              <label for="t-unit">Unidade padrão</label>
              <select id="t-unit" v-model="typeForm.unit" class="input">
                <option v-for="u in UNITS" :key="u" :value="u">{{ u }}</option>
              </select>
            </div>
          </div>
          <div class="form-actions">
            <button type="button" class="btn btn-ghost" @click="fecharTipo">Cancelar</button>
            <button type="submit" class="btn btn-primary">
              <AppIcon name="save" /><span>{{ typeForm.id ? 'Salvar' : 'Cadastrar tipo' }}</span>
            </button>
          </div>
        </form>
      </Transition>

      <ul class="card list">
        <li v-for="t in catalog.sortedTypes" :key="t.id" class="row type-row" :class="{ inactive: !t.active }">
          <span class="symbol">{{ t.symbol || t.name.slice(0, 2) }}</span>
          <div class="info">
            <strong>{{ t.name }}</strong>
            <span class="muted">
              {{ plural(catalog.itemsOfType(t.id).length, 'item', 'itens') }} · unidade padrão {{ t.unit }}
            </span>
          </div>
          <span class="badge" :class="t.active ? 'badge-finalizado' : 'badge-inativo'">
            {{ t.active ? 'Ativo' : 'Inativo' }}
          </span>
          <div class="row-actions">
            <button type="button" class="btn btn-sm btn-ghost" @click="abrirTipo(t)">
              <AppIcon name="edit" /><span>Editar</span>
            </button>
            <button
              type="button"
              class="btn btn-sm"
              :class="t.active ? 'btn-danger-outline' : 'btn-outline'"
              @click="alternarTipo(t)"
            >
              <AppIcon :name="t.active ? 'ban' : 'restore'" /><span>{{ t.active ? 'Inativar' : 'Reativar' }}</span>
            </button>
            <button
              type="button"
              class="btn btn-sm btn-danger-outline btn-icon"
              aria-label="Excluir tipo"
              title="Excluir"
              @click="confirm = { kind: 'type-delete', target: t }"
            >
              <AppIcon name="trash" />
            </button>
          </div>
        </li>
        <li v-if="!catalog.types.length" class="empty muted">Nenhum tipo de gás cadastrado.</li>
      </ul>
    </section>

    <!-- ===================== Itens ===================== -->
    <section class="section">
      <div class="section-head">
        <div>
          <h2><AppIcon name="deliveries" /> Itens (capacidades)</h2>
          <p class="muted">
            {{ catalog.items.filter((i) => i.active).length }} ativos de {{ catalog.items.length }} cadastrados.
          </p>
        </div>
        <button
          v-if="!itemForm.open"
          type="button"
          class="btn btn-primary"
          :disabled="!activeTypes"
          :title="activeTypes ? '' : 'Cadastre ou reative um tipo de gás primeiro'"
          @click="abrirItem()"
        >
          <AppIcon name="plus" /><span>Novo item</span>
        </button>
      </div>

      <Transition name="slide">
        <form v-if="itemForm.open" ref="itemFormEl" class="card form-card" novalidate @submit.prevent="salvarItem">
          <div class="form-head">
            <h2>{{ itemForm.id ? 'Editar item' : 'Novo item' }}</h2>
            <button type="button" class="close-btn" aria-label="Fechar" @click="fecharItem">
              <AppIcon name="x" />
            </button>
          </div>
          <div class="form-grid item-grid">
            <div class="field">
              <label for="i-type">Tipo de gás</label>
              <select
                id="i-type"
                v-model="itemForm.gasTypeId"
                class="input"
                :class="{ 'has-error': itemErrors.gasTypeId }"
                @change="trocarTipoDoItem"
              >
                <option value="" disabled>Selecione…</option>
                <option v-for="t in formTypes" :key="t.id" :value="t.id">
                  {{ t.name }}{{ t.active ? '' : ' (inativo)' }}
                </option>
              </select>
              <span v-if="itemErrors.gasTypeId" class="field-error">{{ itemErrors.gasTypeId }}</span>
            </div>
            <div class="field">
              <label for="i-cap">Capacidade</label>
              <input
                id="i-cap"
                v-model="itemForm.capacity"
                class="input"
                :class="{ 'has-error': itemErrors.capacity }"
                type="text"
                inputmode="decimal"
                autocomplete="off"
                placeholder="Ex.: 2,5"
              />
              <span v-if="itemErrors.capacity" class="field-error">{{ itemErrors.capacity }}</span>
            </div>
            <div class="field">
              <label for="i-unit">Unidade</label>
              <select id="i-unit" v-model="itemForm.unit" class="input">
                <option v-for="u in UNITS" :key="u" :value="u">{{ u }}</option>
              </select>
            </div>
            <div class="field span-all">
              <label for="i-name">Nome do item</label>
              <input
                id="i-name"
                v-model="itemForm.name"
                class="input"
                :class="{ 'has-error': itemErrors.name }"
                type="text"
                autocomplete="off"
                :placeholder="suggestion || 'Ex.: CO2 2,5 kg'"
                @input="onNameInput"
              />
              <span v-if="itemErrors.name" class="field-error">{{ itemErrors.name }}</span>
              <small v-else class="muted hint">
                É assim que o item aparece nas operações e nos comprovantes. Preenchido automaticamente; altere se quiser.
              </small>
            </div>
          </div>
          <div class="form-actions">
            <button type="button" class="btn btn-ghost" @click="fecharItem">
              {{ itemForm.id ? 'Cancelar' : 'Fechar' }}
            </button>
            <button type="submit" class="btn btn-primary">
              <AppIcon name="save" /><span>{{ itemForm.id ? 'Salvar' : 'Cadastrar item' }}</span>
            </button>
          </div>
        </form>
      </Transition>

      <div class="toolbar">
        <div class="segmented scroll" role="tablist" aria-label="Filtrar por tipo de gás">
          <button
            type="button"
            role="tab"
            :aria-selected="typeFilter === 'todos'"
            :class="{ active: typeFilter === 'todos' }"
            @click="typeFilter = 'todos'"
          >
            Todos <span class="count">{{ catalog.items.length }}</span>
          </button>
          <button
            v-for="t in catalog.sortedTypes"
            :key="t.id"
            type="button"
            role="tab"
            :aria-selected="typeFilter === t.id"
            :class="{ active: typeFilter === t.id }"
            @click="typeFilter = t.id"
          >
            {{ t.symbol || t.name }} <span class="count">{{ catalog.itemsOfType(t.id).length }}</span>
          </button>
        </div>
        <div class="segmented" role="tablist" aria-label="Filtrar por status">
          <button
            v-for="s in statusOptions"
            :key="s.value"
            type="button"
            role="tab"
            :aria-selected="statusFilter === s.value"
            :class="{ active: statusFilter === s.value }"
            @click="statusFilter = s.value"
          >
            {{ s.label }}
          </button>
        </div>
      </div>

      <div v-for="g in groups" :key="g.type.id" class="card list group">
        <div class="group-head">
          <strong>{{ g.type.name }}</strong>
          <span v-if="!g.type.active" class="badge badge-inativo">Tipo inativo</span>
        </div>
        <ul>
          <li v-for="it in g.items" :key="it.id" class="row item-row" :class="{ inactive: !it.active }">
            <div class="info">
              <strong>{{ it.name }}</strong>
              <!-- Capacidade só aparece se o nome personalizado não a mostrar (ex.: "Oxigênio medicinal") -->
              <span v-if="!it.name.includes(formatCapacity(it.capacity, it.unit))" class="muted">
                {{ formatCapacity(it.capacity, it.unit) }}
              </span>
            </div>
            <span class="badge" :class="it.active ? 'badge-finalizado' : 'badge-inativo'">
              {{ it.active ? 'Ativo' : 'Inativo' }}
            </span>
            <div class="row-actions">
              <button type="button" class="btn btn-sm btn-ghost" @click="abrirItem(it)">
                <AppIcon name="edit" /><span>Editar</span>
              </button>
              <button
                type="button"
                class="btn btn-sm"
                :class="it.active ? 'btn-danger-outline' : 'btn-outline'"
                @click="alternarItem(it)"
              >
                <AppIcon :name="it.active ? 'ban' : 'restore'" /><span>{{ it.active ? 'Inativar' : 'Reativar' }}</span>
              </button>
              <button
                type="button"
                class="btn btn-sm btn-danger-outline btn-icon"
                aria-label="Excluir item"
                title="Excluir"
                @click="confirm = { kind: 'item-delete', target: it }"
              >
                <AppIcon name="trash" />
              </button>
            </div>
          </li>
          <li v-if="!g.items.length" class="empty muted">Nenhum item {{ statusFilter === 'todos' ? '' : statusFilter }} neste tipo.</li>
        </ul>
      </div>
      <div v-if="!groups.length" class="card empty muted">Nenhum item encontrado.</div>
    </section>

    <ConfirmDialog
      v-if="confirmData"
      :title="confirmData.title"
      :message="confirmData.message"
      :confirm-label="confirmData.label"
      variant="danger"
      @confirm="confirmar"
      @cancel="confirm = null"
    />
  </div>
</template>

<style scoped>
.page {
  max-width: 900px;
}

.section + .section {
  margin-top: 34px;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.section-head h2 {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 1.1rem;
}

.section-head h2 svg {
  width: 20px;
  height: 20px;
}

.section-head p {
  margin: 2px 0 0;
  font-size: 0.9rem;
}

/* ---------- Formulários ---------- */
.form-card {
  margin-bottom: 18px;
  padding: 20px 24px 22px;
  border-color: var(--navy-600);
  box-shadow: var(--shadow);
  scroll-margin: 16px;
}

.form-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}

.form-head h2 {
  font-size: 1.1rem;
}

.close-btn {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.close-btn:hover {
  background: var(--navy-50);
  color: var(--navy-900);
}

.close-btn svg {
  width: 20px;
  height: 20px;
}

.form-grid {
  display: grid;
  gap: 16px;
  align-items: start;
}

.type-grid {
  grid-template-columns: 1.5fr 1fr 1fr;
}

.item-grid {
  grid-template-columns: 1.4fr 1fr 0.8fr;
}

.span-all {
  grid-column: 1 / -1;
}

.hint {
  font-size: 0.82rem;
}

.form-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 20px;
}

.slide-enter-active,
.slide-leave-active {
  transition: opacity 0.18s, transform 0.18s;
}

.slide-enter-from,
.slide-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

/* ---------- Filtros ---------- */
.toolbar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
}

.segmented {
  display: flex;
  padding: 4px;
  gap: 4px;
  background: var(--navy-100);
  border-radius: 10px;
  max-width: 100%;
}

.segmented.scroll {
  overflow-x: auto;
  scrollbar-width: none;
}

.segmented button {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 14px;
  min-height: 38px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--navy-800);
  font-weight: 600;
  font-size: 0.9rem;
  white-space: nowrap;
  cursor: pointer;
}

.segmented button.active {
  background: #fff;
  color: var(--navy-900);
  box-shadow: var(--shadow-sm);
}

.count {
  min-width: 22px;
  padding: 0 6px;
  border-radius: 999px;
  background: rgba(10, 31, 68, 0.08);
  font-size: 0.75rem;
  line-height: 20px;
  text-align: center;
}

.active .count {
  background: var(--navy-900);
  color: #fff;
}

/* ---------- Listas ---------- */
.list,
.list ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.list {
  overflow: hidden;
}

.group + .group {
  margin-top: 14px;
}

.group-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 20px;
  background: var(--navy-50);
  border-bottom: 1px solid var(--border);
  color: var(--navy-900);
}

.row {
  display: grid;
  align-items: center;
  gap: 14px;
  padding: 12px 20px;
  border-bottom: 1px solid var(--border);
}

.row:last-child {
  border-bottom: 0;
}

/* Colunas fixas: status e botões ficam alinhados em todas as linhas. */
.type-row {
  grid-template-columns: 44px 1fr 84px auto;
}

.item-row {
  grid-template-columns: 1fr 84px auto;
}

.row > .badge {
  justify-self: start;
}

.symbol {
  display: grid;
  place-items: center;
  width: 44px;
  height: 40px;
  padding: 0 6px;
  border-radius: 10px;
  background: var(--navy-900);
  color: #fff;
  font-size: 0.8rem;
  font-weight: 700;
}

.inactive .symbol {
  background: #c9d1de;
}

.inactive .info strong {
  color: var(--text-muted);
}

.info {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.35;
}

.info strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.info .muted {
  font-size: 0.88rem;
}

.row-actions {
  display: grid;
  grid-template-columns: 92px 112px 36px;
  gap: 6px;
}

.row-actions .btn {
  width: 100%;
}

.btn-icon {
  padding: 0;
}

.empty {
  padding: 18px 20px;
}

/* ---------- Celular ---------- */
@media (max-width: 767px) {
  .form-card {
    padding: 16px;
  }

  .type-grid,
  .item-grid {
    grid-template-columns: 1fr 1fr;
  }

  .type-grid > .field:first-child,
  .item-grid > .field:first-child {
    grid-column: 1 / -1;
  }

  .form-actions .btn {
    flex: 1;
  }

  .toolbar .segmented {
    width: 100%;
  }

  .toolbar .segmented:not(.scroll) button {
    flex: 1;
    justify-content: center;
  }

  .row {
    gap: 8px 12px;
    padding: 12px 16px;
  }

  .type-row {
    grid-template-columns: auto 1fr auto;
    grid-template-areas:
      'symbol info badge'
      'symbol actions actions';
  }

  .type-row .symbol {
    grid-area: symbol;
    align-self: start;
  }

  .type-row .info {
    grid-area: info;
  }

  .row .badge {
    grid-area: badge;
    align-self: start;
  }

  .item-row {
    grid-template-columns: 1fr auto;
    grid-template-areas:
      'info badge'
      'actions actions';
  }

  .item-row .info {
    grid-area: info;
  }

  .row-actions {
    grid-area: actions;
    grid-template-columns: 1fr 1fr 44px;
    margin-top: 4px;
  }

  .group-head {
    padding: 10px 16px;
  }
}
</style>
