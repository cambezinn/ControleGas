<script setup>
import { computed } from 'vue'
import { lineCapacity, totalQty } from '@/stores/operations'
import { formatThousands } from '@/utils/format'
import { totalsByGas } from '@/utils/gases'

// Tabela somente leitura dos itens de uma etapa (retirada ou devolução).
const props = defineProps({ lines: { type: Array, required: true } })

// Soma por gás (tamanho × quantidade), igual ao formulário: "CO2 11 kg", "Oxigênio 14 m³".
const totals = computed(() => totalsByGas(props.lines))
</script>

<template>
  <table class="lines-table">
    <thead>
      <tr>
        <th class="q">Qtd.</th>
        <th>Descrição</th>
        <th class="hide-sm">Gás</th>
        <th class="hide-sm">Capacidade</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="(l, i) in lines" :key="i">
        <td class="q">{{ formatThousands(l.quantity) }}</td>
        <td>{{ l.label }}</td>
        <td class="hide-sm">{{ l.gasName || '—' }}</td>
        <td class="hide-sm">{{ lineCapacity(l) }}</td>
      </tr>
      <tr v-if="!lines.length">
        <td colspan="4" class="muted">Nenhum item registrado.</td>
      </tr>
    </tbody>
    <tfoot v-if="lines.length">
      <tr>
        <td class="q">{{ formatThousands(totalQty(lines)) }}</td>
        <td colspan="3">
          <div class="rodape">
            <span>cilindro{{ totalQty(lines) === 1 ? '' : 's' }} no total</span>
            <span v-if="totals.length" class="por-gas">
              <strong v-for="t in totals" :key="t.label">{{ t.text }}</strong>
            </span>
          </div>
        </td>
      </tr>
    </tfoot>
  </table>
</template>

<style scoped>
.lines-table {
  width: 100%;
  border-collapse: collapse;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  overflow: hidden;
  font-variant-numeric: tabular-nums;
}

th,
td {
  padding: 9px 14px;
  text-align: left;
  border-bottom: 1px solid var(--border);
}

th {
  background: var(--navy-50);
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

tbody tr:last-child td {
  border-bottom: 0;
}

tfoot td {
  border-top: 1px solid var(--border);
  border-bottom: 0;
  color: var(--text-muted);
  font-size: 0.9rem;
}

.rodape {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 16px;
}

.por-gas {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
}

.por-gas strong {
  color: var(--navy-900);
  white-space: nowrap;
}

.q {
  width: 64px;
  text-align: center;
  font-weight: 700;
}

@media (max-width: 767px) {
  .hide-sm {
    display: none;
  }
}
</style>
