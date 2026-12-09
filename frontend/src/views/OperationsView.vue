<script setup>
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { useOperationsStore, protocolR, protocolD, STATUS } from '@/stores/operations'
import { formatDateTime } from '@/utils/format'
import AppIcon from '@/components/AppIcon.vue'

const store = useOperationsStore()

const search = ref('')
const filter = ref('todas')

const filters = computed(() => [
  { value: 'todas', label: 'Todas', count: store.counts.todas },
  { value: 'aguardando', label: 'Aguardando entrega', short: 'Aguardando', count: store.counts.aguardando },
  { value: 'concluida', label: 'Concluídas', count: store.counts.concluida },
])

// Busca por cliente ou protocolo: "R-0001", "D-0001", "0001" ou "1" encontram a mesma operação.
const list = computed(() => {
  const q = search.value.trim().toLowerCase()
  const qNum = q.replace(/^[rd]\s*-?\s*/, '')
  return store.sorted.filter((o) => {
    if (filter.value !== 'todas' && o.status !== filter.value) return false
    if (!q) return true
    if (o.clientName.toLowerCase().includes(q)) return true
    return /^\d+$/.test(qNum) && Number(qNum) === o.number
  })
})
</script>

<template>
  <div class="page">
    <header class="page-header">
      <div>
        <h1>Operações</h1>
        <p>Retiradas de cilindros vazios e entregas dos cheios. Toque em uma para ver os detalhes.</p>
      </div>
      <RouterLink :to="{ name: 'retirada-nova' }" class="btn btn-primary new-btn">
        <AppIcon name="plus" />
        <span>Nova retirada</span>
      </RouterLink>
    </header>

    <div class="toolbar">
      <label class="search">
        <span class="sr-only">Buscar</span>
        <AppIcon name="search" />
        <input v-model="search" class="input" type="search" placeholder="Buscar por cliente ou protocolo (R-0001)" />
      </label>

      <div class="segmented" role="tablist" aria-label="Filtrar por status">
        <button
          v-for="f in filters"
          :key="f.value"
          type="button"
          role="tab"
          :aria-selected="filter === f.value"
          :class="{ active: filter === f.value }"
          @click="filter = f.value"
        >
          <span class="f-long">{{ f.label }}</span><span class="f-short">{{ f.short || f.label }}</span>
          <span class="count">{{ f.count }}</span>
        </button>
      </div>
    </div>

    <div class="card list">
      <div class="row head" aria-hidden="true">
        <span>Protocolo</span>
        <span>Cliente</span>
        <span>Retirada</span>
        <span>Entrega</span>
        <span>Status</span>
        <span />
      </div>

      <RouterLink
        v-for="o in list"
        :key="o.number"
        :to="{ name: 'operacao', params: { numero: o.number } }"
        class="row item"
      >
        <span class="num">
          {{ protocolR(o.number) }}
          <small v-if="o.delivery">{{ protocolD(o.number) }}</small>
        </span>
        <span class="client">{{ o.clientName }}</span>
        <span class="date"><span class="date-label">Retirada </span>{{ formatDateTime(o.pickup.at) }}</span>
        <span class="date date-d">
          <template v-if="o.delivery"><span class="date-label">Entrega </span>{{ formatDateTime(o.delivery.at) }}</template>
          <template v-else>—</template>
        </span>
        <span class="status">
          <span class="badge" :class="`badge-${o.status}`">{{ STATUS[o.status] }}</span>
        </span>
        <span class="chev"><AppIcon name="chevron" /></span>
      </RouterLink>

      <div v-if="!list.length" class="empty">
        <AppIcon name="inbox" />
        <p>Nenhuma operação encontrada.</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  gap: 12px;
  margin-bottom: 16px;
  flex-wrap: wrap;
}

.search {
  position: relative;
  flex: 1 1 260px;
}

.search svg {
  position: absolute;
  left: 14px;
  top: 50%;
  width: 18px;
  height: 18px;
  transform: translateY(-50%);
  color: var(--text-muted);
  pointer-events: none;
}

.search .input {
  padding-left: 42px;
}

.segmented {
  display: flex;
  padding: 4px;
  gap: 4px;
  background: var(--navy-100);
  border-radius: 10px;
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
  cursor: pointer;
  white-space: nowrap;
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

/* ---------- Lista ---------- */
.list {
  overflow: hidden;
}

.row {
  display: grid;
  grid-template-columns: 96px 1fr 140px 140px 170px 24px;
  align-items: center;
  gap: 16px;
  padding: 0 20px;
}

.head {
  min-height: 46px;
  background: var(--navy-50);
  border-bottom: 1px solid var(--border);
  font-size: 0.75rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
}

.item {
  min-height: 64px;
  color: inherit;
  text-decoration: none;
  border-bottom: 1px solid var(--border);
  transition: background-color 0.12s;
}

.item:last-of-type {
  border-bottom: 0;
}

.item:hover {
  background: var(--navy-50);
}

.num {
  display: flex;
  flex-direction: column;
  font-weight: 700;
  color: var(--navy-900);
  font-variant-numeric: tabular-nums;
  line-height: 1.3;
}

.num small {
  color: var(--success);
  font-size: 0.8rem;
}

.date-label,
.f-short {
  display: none;
}

.client {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.date {
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.chev svg {
  width: 18px;
  height: 18px;
  color: var(--border-strong);
}

.item:hover .chev svg {
  color: var(--navy-700);
}

.empty {
  display: grid;
  place-items: center;
  gap: 4px;
  padding: 48px 16px;
  color: var(--text-muted);
}

.empty svg {
  width: 36px;
  height: 36px;
  opacity: 0.6;
}

.empty p {
  margin: 0;
}

/* ---------- Celular ---------- */
@media (max-width: 767px) {
  .page-header > div p {
    display: none;
  }

  .new-btn {
    padding: 0 14px;
  }

  .toolbar {
    flex-direction: column;
    gap: 10px;
  }

  .search {
    flex: none;
  }

  .segmented button {
    flex: 1;
    justify-content: center;
    padding: 0 6px;
  }

  .head {
    display: none;
  }

  .f-long {
    display: none;
  }

  .f-short,
  .date-label {
    display: inline;
  }

  .num {
    flex-direction: row;
    gap: 8px;
  }

  .row.item {
    grid-template-columns: 1fr auto;
    grid-template-areas:
      'num status'
      'client client'
      'date date'
      'dated dated';
    gap: 2px 12px;
    padding: 14px 16px;
  }

  .num {
    grid-area: num;
    font-size: 0.85rem;
  }

  .status {
    grid-area: status;
  }

  .client {
    grid-area: client;
    font-size: 1rem;
    white-space: normal;
  }

  .date {
    grid-area: date;
    font-size: 0.85rem;
  }

  .date-d {
    grid-area: dated;
  }

  .date-d:not(:has(.date-label)) {
    display: none;
  }

  .chev {
    display: none;
  }
}
</style>
