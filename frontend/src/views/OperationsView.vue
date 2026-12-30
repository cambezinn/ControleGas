<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { useOperationsStore, protocolR, protocolD, STATUS } from '@/stores/operations'
import { formatDateTime } from '@/utils/format'
import AppIcon from '@/components/AppIcon.vue'

const store = useOperationsStore()

const search = ref('')
const filter = ref('todas')

const filters = computed(() => [
  { value: 'todas', label: 'Todas', count: store.contagens.todas },
  { value: 'aguardando', label: 'Aguardando devolução', short: 'Aguardando', count: store.contagens.aguardando },
  { value: 'concluida', label: 'Concluídas', count: store.contagens.concluida },
])

// O banco filtra e busca; aqui só se pede de novo quando algo muda.
const carregar = (opcoes = {}) => store.listar({ status: filter.value, busca: search.value, ...opcoes })

let espera = null
watch(search, () => {
  clearTimeout(espera)
  espera = setTimeout(carregar, 300) // espera parar de digitar
})
watch(filter, () => {
  clearTimeout(espera)
  carregar()
})

// Voltou para o app: mostra o que os outros aparelhos registraram.
const aoVoltar = () => document.visibilityState === 'visible' && carregar()
onMounted(() => {
  carregar()
  document.addEventListener('visibilitychange', aoVoltar)
})
onBeforeUnmount(() => {
  clearTimeout(espera)
  document.removeEventListener('visibilitychange', aoVoltar)
})
</script>

<template>
  <div class="page">
    <header class="page-header">
      <div>
        <h1>Operações</h1>
        <p>Retiradas de cilindros vazios e devoluções dos cheios. Toque em uma para ver os detalhes.</p>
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

    <p v-if="store.erro" class="alert alert-error aviso-erro" role="alert">
      <span>{{ store.erro }}</span>
      <button type="button" class="btn btn-sm btn-outline" @click="carregar()">Tentar novamente</button>
    </p>

    <div class="card list" :aria-busy="store.carregando">
      <div class="row head" aria-hidden="true">
        <span>Protocolo</span>
        <span>Cliente</span>
        <span>Retirada</span>
        <span>Devolução</span>
        <span>Status</span>
        <span />
      </div>

      <RouterLink
        v-for="o in store.lista"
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
          <template v-if="o.delivery"><span class="date-label">Devolução </span>{{ formatDateTime(o.delivery.at) }}</template>
          <template v-else>—</template>
        </span>
        <span class="status">
          <span class="badge" :class="`badge-${o.status}`">{{ STATUS[o.status] }}</span>
        </span>
        <span class="chev"><AppIcon name="chevron" /></span>
      </RouterLink>

      <div v-if="!store.lista.length && (store.carregou || store.carregando)" class="empty">
        <AppIcon name="inbox" />
        <p>{{ store.carregando ? 'Carregando operações…' : 'Nenhuma operação encontrada.' }}</p>
      </div>

      <div v-if="store.temMais" class="mais">
        <button type="button" class="btn btn-outline" :disabled="store.carregando" @click="carregar({ mais: true })">
          {{ store.carregando ? 'Carregando…' : 'Carregar mais' }}
        </button>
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

.aviso-erro {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 0 0 16px;
}

.mais {
  display: grid;
  place-items: center;
  padding: 14px;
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

  .f-long {
    display: none;
  }

  .f-short {
    display: inline;
  }
}

/* ---------- Celular e tablet: a tabela não cabe ao lado do menu, então cada operação vira um cartão ---------- */
@media (max-width: 1199px) {
  .head {
    display: none;
  }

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
    overflow-wrap: anywhere;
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

/* Telas muito estreitas (320 px): os três filtros precisam caber na linha. */
@media (max-width: 359px) {
  .segmented {
    gap: 2px;
    padding: 3px;
  }

  .segmented button {
    gap: 4px;
    min-width: 0;
    padding: 0 2px;
    font-size: 0.74rem;
  }

  .segmented .count {
    min-width: 18px;
    padding: 0 4px;
    font-size: 0.7rem;
  }
}
</style>
