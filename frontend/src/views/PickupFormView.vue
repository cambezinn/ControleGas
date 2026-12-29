<script setup>
import { computed, reactive } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useOperationsStore, protocolR } from '@/stores/operations'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { toLocalInput, fromLocalInput } from '@/utils/format'
import { abrirComprovante } from '@/utils/pdf'
import AppIcon from '@/components/AppIcon.vue'
import LinesEditor, { validateLines, formLinesFrom, linesToSave } from '@/components/LinesEditor.vue'
import SignatureField from '@/components/SignatureField.vue'
import ClientePicker from '@/components/ClientePicker.vue'

// Etapa 1 da operação: registrar (ou corrigir) a retirada dos cilindros vazios.
const route = useRoute()
const router = useRouter()
const store = useOperationsStore()
const auth = useAuthStore()
const ui = useUiStore()

const isNew = route.name === 'retirada-nova'
const op = isNew ? null : store.getByNumber(route.params.numero)
const blocked = !isNew && (!op || op.status !== 'aguardando')
const nextProtocol = computed(() => protocolR(store.nextNumber()))

const form = reactive({
  clientName: op?.clientName ?? '',
  prontosoftId: op?.prontosoftId ?? null,
  address: op?.address ?? '',
  at: toLocalInput(op?.pickup.at),
  lines: formLinesFrom(op?.pickup.lines),
  notes: op?.pickup.notes ?? '',
  signature: op?.pickup.signature ?? null,
})
const errors = reactive({ clientName: '', at: '', lines: '' })

function validate() {
  errors.clientName = form.clientName.trim() ? '' : 'Informe o cliente.'
  errors.at = fromLocalInput(form.at) ? '' : 'Informe a data e o horário da retirada.'
  errors.lines = validateLines(form.lines)
  return !errors.clientName && !errors.at && !errors.lines
}

function fields() {
  return {
    clientName: form.clientName,
    prontosoftId: form.prontosoftId,
    address: form.address,
    at: fromLocalInput(form.at),
    lines: linesToSave(form.lines),
    notes: form.notes,
    signature: form.signature,
  }
}

function salvar() {
  if (!validate()) return
  if (isNew) {
    const created = store.createPickup(fields(), auth.user?.name ?? '')
    const protocol = protocolR(created.number)
    // Comprovante R gerado na hora (janela para compartilhar, abrir/imprimir ou baixar).
    abrirComprovante(created, 'R').catch((e) => {
      console.error(e)
      ui.notify(`Retirada ${protocol} registrada, mas o PDF não abriu. Use "Comprovante R" na operação.`, 'error')
    })
    ui.notify(`Retirada ${protocol} registrada. Comprovante gerado.`)
    router.replace({ name: 'operacao', params: { numero: created.number } })
  } else {
    store.updatePickup(op.number, fields())
    ui.notify(`Retirada ${protocolR(op.number)} atualizada.`)
    router.replace({ name: 'operacao', params: { numero: op.number } })
  }
}
</script>

<template>
  <div class="page">
    <RouterLink :to="isNew || !op ? { name: 'operacoes' } : { name: 'operacao', params: { numero: op.number } }" class="back">
      <AppIcon name="back" />
      <span>{{ isNew || !op ? 'Operações' : protocolR(op.number) }}</span>
    </RouterLink>

    <div v-if="blocked" class="card blocked">
      <h1>{{ op ? 'Retirada já concluída' : 'Operação não encontrada' }}</h1>
      <p class="muted">
        {{
          op
            ? 'A entrega desta operação já foi registrada, então a retirada não pode mais ser alterada.'
            : `A operação nº ${route.params.numero} não existe ou foi removida.`
        }}
      </p>
      <RouterLink :to="{ name: 'operacoes' }" class="btn btn-primary">Voltar para a lista</RouterLink>
    </div>

    <template v-else>
      <header class="page-header">
        <div>
          <p class="eyebrow">Etapa 1 · Retirada dos cilindros vazios</p>
          <h1>{{ isNew ? 'Nova retirada' : 'Editar retirada' }}</h1>
        </div>
        <span class="protocol" :title="isNew ? 'Protocolo gerado automaticamente ao registrar' : ''">
          {{ isNew ? nextProtocol : protocolR(op.number) }}
        </span>
      </header>

      <form class="card form" novalidate @submit.prevent="salvar">
        <div class="form-grid-3">
          <div class="field span-2">
            <label for="client">Cliente</label>
            <ClientePicker
              v-model="form.clientName"
              v-model:cliente-id="form.prontosoftId"
              input-id="client"
              :invalid="Boolean(errors.clientName)"
              placeholder="Nome do cliente ou estabelecimento"
            />
            <span v-if="errors.clientName" class="field-error">{{ errors.clientName }}</span>
          </div>

          <div class="field">
            <label for="at">Data e horário</label>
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
            <label for="address">Endereço <span class="optional">(opcional)</span></label>
            <input
              id="address"
              v-model="form.address"
              class="input"
              type="text"
              autocomplete="off"
              placeholder="Rua, número, bairro, cidade"
            />
          </div>

          <div class="field span-all">
            <span id="lines-label" class="label">Cilindros recolhidos</span>
            <LinesEditor v-model="form.lines" :error="errors.lines" labelledby="lines-label" />
          </div>

          <div class="field span-all">
            <label for="notes">Observação <span class="optional">(opcional)</span></label>
            <textarea id="notes" v-model="form.notes" class="input" rows="3" />
          </div>

          <div class="field span-all">
            <span class="label">Assinatura do cliente</span>
            <SignatureField v-model="form.signature" :client-name="form.clientName" />
          </div>
        </div>

        <div class="form-actions-bar">
          <RouterLink
            :to="isNew ? { name: 'operacoes' } : { name: 'operacao', params: { numero: op.number } }"
            class="btn btn-ghost"
          >
            Cancelar
          </RouterLink>
          <button type="submit" class="btn btn-primary push">
            <AppIcon name="save" />
            <span>{{ isNew ? 'Registrar retirada' : 'Salvar alterações' }}</span>
          </button>
        </div>
        <p v-if="isNew" class="muted footnote">
          Ao registrar, o protocolo é gerado e o comprovante de retirada fica pronto para compartilhar (WhatsApp, e-mail…), imprimir ou baixar.
        </p>
      </form>
    </template>
  </div>
</template>

<style scoped>
.page {
  max-width: 860px;
}

.page-header h1 {
  font-variant-numeric: tabular-nums;
}

.page-header .protocol {
  padding: 6px 14px;
  font-size: 1rem;
}

.form {
  padding: 24px;
}

.span-2 {
  grid-column: span 2;
}

.optional {
  text-transform: none;
  letter-spacing: 0;
  font-weight: 500;
}

.footnote {
  margin: 12px 0 0;
  font-size: 0.85rem;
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
  .form {
    padding: 18px 16px;
  }

  .span-2 {
    grid-column: 1 / -1;
  }

  .form-grid-3 > .field:nth-child(2) {
    grid-column: 1 / -1;
  }
}
</style>
