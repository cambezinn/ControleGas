<script setup>
import { lineCapacity, totalQty } from '@/stores/operations'

// Tabela somente leitura dos itens de uma etapa (retirada ou entrega).
defineProps({ lines: { type: Array, required: true } })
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
        <td class="q">{{ l.quantity }}</td>
        <td>{{ l.label }}</td>
        <td class="hide-sm">{{ l.gasName || '—' }}</td>
        <td class="hide-sm">{{ lineCapacity(l) }}</td>
      </tr>
      <tr v-if="!lines.length">
        <td colspan="4" class="muted">Nenhum item registrado.</td>
      </tr>
    </tbody>
    <tfoot v-if="lines.length > 1">
      <tr>
        <td class="q">{{ totalQty(lines) }}</td>
        <td colspan="3">cilindros no total</td>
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
