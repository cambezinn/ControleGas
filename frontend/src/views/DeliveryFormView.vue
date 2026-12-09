<script setup>
import { computed, reactive, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useOperationsStore, protocolR, protocolD } from '@/stores/operations'
import { useItemsStore } from '@/stores/items'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { formatDateTime, toLocalInput, fromLocalInput } from '@/utils/format'
import { abrirComprovante } from '@/utils/pdf'
import AppIcon from '@/components/AppIcon.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import LinesEditor, { validateLines, formLinesFrom } from '@/components/LinesEditor.vue'
import LinesTable from '@/components/LinesTable.vue'
import SignatureField from '@/components/SignatureField.vue'

// Etapa 2 da operação: entrega dos cilindros cheios. Não é uma nova retirada:
// conclui a operação original e gera o comprovante D com o mesmo número.
const route = useRoute()
const router = useRouter()
const store = useOperationsStore()
const catalog = useItemsStore()
const auth = useAuthStore()
const ui = useUiStore()

const op = store.getByNumber(route.params.numero)
const blocked = !op || op.status !== 'aguardando'

const form = reactive({
  at: toLocalInput(),
  // Começa com os mesmos itens da retirada; o usuário confirma ou ajusta o que foi entregue.
  lines: formLinesFrom(op?.pickup.lines),
  notes: '',
  signature: null,
})
const errors = reactive({ at: '', lines: '' })
const confirming = ref(false)

const lineKey = (lines) =>
  JSON.stringify(
    lines
      .filter((l) => l.itemId)
      .map((l) => [Number(l.itemId), Number(l.quantity)])
      .sort((a, b) => a[0] - b[0]),
  )
const differs = computed(() => !blocked && lineKey(form.lines) !== lineKey(op.pickup.lines))

function validate() {
  const at = fromLocalInput(form.at)
  if (!at) errors.at = 'Informe a data e o horário da entrega.'
  else if (at < op.pickup.at) errors.at = 'A entrega não pode ser anterior à retirada.'
  else errors.at = ''
  errors.lines = validateLines(form.lines, catalog)
  return !errors.at && !errors.lines
}

function pedirFinalizar() {
  if (validate()) confirming.value = true
}

function finalizar() {
  confirming.value = false
  const done = store.registerDelivery(
    op.number,
    {
      at: fromLocalInput(form.at),
      lines: form.lines.map((l) => ({ itemId: Number(l.itemId), quantity: Number(l.quantity) })),
      notes: form.notes,
      signature: form.signature,
    },
    auth.user?.name ?? '',
  )
  if (!done) {
    ui.notify('Esta operação já foi concluída.', 'error')
    return
  }
  const protocol = protocolD(op.number)
  abrirComprovante(done, 'D').catch((e) => {
    console.error(e)
    ui.notify(`Entrega ${protocol} registrada, mas o PDF não abriu. Use "Comprovante D" na operação.`, 'error')
  })
  ui.notify(`Entrega ${protocol} registrada. Operação concluída.`)
  router.replace({ name: 'operacao', params: { numero: op.number } })
}
</script>

<template>
  <div class="page">
    <RouterLink :to="op ? { name: 'operacao', params: { numero: op.number } } : { name: 'operacoes' }" class="back">
      <AppIcon name="back" />
      <span>{{ op ? protocolR(op.number) : 'Operações' }}</span>
    </RouterLink>

    <div v-if="blocked" class="card blocked">
      <h1>{{ op ? 'Entrega já registrada' : 'Operação não encontrada' }}</h1>
      <p class="muted">
        {{
          op
            ? `A entrega desta operação já foi registrada (${protocolD(op.number)}).`
            : `A operação nº ${route.params.numero} não existe ou foi removida.`
        }}
      </p>
      <RouterLink
        :to="op ? { name: 'operacao', params: { numero: op.number } } : { name: 'operacoes' }"
        class="btn btn-primary"
      >
        {{ op ? 'Ver operação' : 'Voltar para a lista' }}
      </RouterLink>
    </div>

    <template v-else>
      <header class="page-header">
        <div>
          <p class="eyebrow">Etapa 2 · Entrega dos cilindros cheios</p>
          <h1>Registrar entrega</h1>
        </div>
        <span class="protocol protocol-d">{{ protocolD(op.number) }}</span>
      </header>

      <!-- Dados da retirada original -->
      <section class="card origin">
        <div class="origin-head">
          <h2>Retirada original</h2>
          <span class="protocol">{{ protocolR(op.number) }}</span>
        </div>
        <div class="form-grid-3">
          <div class="field span-2">
            <span class="label">Cliente</span>
            <div class="value">{{ op.clientName }}</div>
          </div>
          <div class="field">
            <span class="label">Data da retirada</span>
            <div class="value">{{ formatDateTime(op.pickup.at) }}</div>
          </div>
          <div class="field span-all">
            <span class="label">Cilindros recolhidos</span>
            <LinesTable :lines="op.pickup.lines" />
          </div>
          <div v-if="op.pickup.notes" class="field span-all">
            <span class="label">Observação da retirada</span>
            <p class="notes">{{ op.pickup.notes }}</p>
          </div>
        </div>
      </section>

      <!-- Entrega -->
      <form class="card form" novalidate @submit.prevent="pedirFinalizar">
        <div class="form-grid-3">
          <div class="field">
            <label for="at">Data e horário da entrega</label>
            <input
              id="at"
              v-model="form.at"
              class="input"
              :class="{ 'has-error': errors.at }"
              type="datetime-local"
            />
            <span v-if="errors.at" class="field-error">{{ errors.at }}</span>
          </div>

          <div class="field span-all">
            <span id="lines-label" class="label">Cilindros entregues (cheios)</span>
            <p class="muted hint">Já vem com os itens da retirada. Confira e ajuste o que foi entregue de fato.</p>
            <LinesEditor v-model="form.lines" :error="errors.lines" labelledby="lines-label" />
            <p v-if="differs && !errors.lines" class="alert alert-warning diff">
              Os itens ou quantidades estão diferentes da retirada {{ protocolR(op.number) }}. Se for isso mesmo,
              vale explicar na observação.
            </p>
          </div>

          <div class="field span-all">
            <label for="notes">Observação da entrega <span class="optional">(opcional)</span></label>
            <textarea id="notes" v-model="form.notes" class="input" rows="3" />
          </div>

          <div class="field span-all">
            <span class="label">Assinatura do cliente (recebimento)</span>
            <SignatureField v-model="form.signature" :client-name="op.clientName" />
          </div>
        </div>

        <div class="form-actions-bar">
          <RouterLink :to="{ name: 'operacao', params: { numero: op.number } }" class="btn btn-ghost">Cancelar</RouterLink>
          <button type="submit" class="btn btn-success push">
            <AppIcon name="check" /><span>Finalizar entrega</span>
          </button>
        </div>
      </form>
    </template>

    <ConfirmDialog
      v-if="confirming"
      title="Finalizar a operação?"
      :message="`A entrega será registrada com o protocolo ${protocolD(op.number)}, o comprovante de devolução será gerado e a operação passará para Concluída.`"
      confirm-label="Finalizar"
      variant="success"
      @confirm="finalizar"
      @cancel="confirming = false"
    />
  </div>
</template>

<style scoped>
.page {
  max-width: 860px;
}

.page-header .protocol {
  padding: 6px 14px;
  font-size: 1rem;
}

.origin {
  margin-bottom: 18px;
  padding: 20px 24px 24px;
  background: var(--navy-50);
}

.origin :deep(.lines-table) {
  background: var(--surface);
}

.origin-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}

.origin-head h2 {
  font-size: 1.05rem;
}

.notes {
  margin: 0;
  white-space: pre-line;
}

.form {
  padding: 24px;
}

.span-2 {
  grid-column: span 2;
}

.hint {
  margin: -2px 0 4px;
  font-size: 0.88rem;
}

.diff {
  margin: 6px 0 0;
}

.optional {
  text-transform: none;
  letter-spacing: 0;
  font-weight: 500;
}

.blocked {
  display: grid;
  justify-items: start;
  gap: 8px;
  padding: 28px;
}

.blocked p {
  margin: 0 0 8px;
}

@media (max-width: 767px) {
  .origin,
  .form {
    padding: 18px 16px;
  }

  .span-2,
  .form-grid-3 > .field:first-child {
    grid-column: 1 / -1;
  }
}
</style>
