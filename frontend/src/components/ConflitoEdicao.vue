<script setup>
import { ref } from 'vue'
import { formatDateTime } from '@/utils/format'
import LinesTable from '@/components/LinesTable.vue'

/**
 * A mesma retirada foi salva antes, em outro lugar: mostra a versão salva e deixa escolher qual vale.
 * O que está no formulário só muda se a pessoa pedir.
 */
defineProps({ atual: { type: Object, required: true } })
const emit = defineEmits(['usar-atual', 'manter-minha'])
const vendo = ref(false)
</script>

<template>
  <div class="alert alert-warning conflito" role="alert">
    <p>
      <strong>Esta retirada foi alterada depois que você a abriu.</strong>
      Nada foi salvo ainda e o que você preencheu continua aqui.
    </p>

    <dl v-if="vendo" class="versao">
      <div>
        <dt>Cliente</dt>
        <dd>{{ atual.clientName }}</dd>
      </div>
      <div>
        <dt>Endereço</dt>
        <dd>{{ atual.address || '—' }}</dd>
      </div>
      <div>
        <dt>Data da retirada</dt>
        <dd>{{ formatDateTime(atual.pickup.at) }}</dd>
      </div>
      <div>
        <dt>Observação</dt>
        <dd>{{ atual.pickup.notes || '—' }}</dd>
      </div>
      <div>
        <dt>Assinatura</dt>
        <dd>{{ atual.pickup.signaturePath ? 'Coletada' : 'Não coletada' }}</dd>
      </div>
      <LinesTable :lines="atual.pickup.lines" />
    </dl>

    <div class="acoes">
      <button v-if="!vendo" type="button" class="btn btn-sm btn-outline" @click="vendo = true">Ver versão salva</button>
      <template v-else>
        <button type="button" class="btn btn-sm btn-outline" @click="emit('usar-atual')">Usar a versão salva</button>
        <button type="button" class="btn btn-sm btn-outline" @click="emit('manter-minha')">Manter a minha</button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.conflito {
  display: grid;
  gap: 12px;
  margin: 18px 0 0;
}

.conflito p {
  margin: 0;
}

.versao {
  display: grid;
  gap: 8px;
  margin: 0;
  color: var(--text);
}

.versao :deep(.lines-table) {
  background: var(--surface);
}

dt {
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-muted);
}

dd {
  margin: 0;
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.acoes {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
</style>
