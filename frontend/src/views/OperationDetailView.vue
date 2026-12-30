<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useOperationsStore, protocolR, protocolD, STATUS } from '@/stores/operations'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { formatDateTime } from '@/utils/format'
import { ehFalhaDeArquivo, recarregarVersaoNova } from '@/utils/atualizacao'
import { abrirComprovante } from '@/utils/pdf'
import AppIcon from '@/components/AppIcon.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import LinesTable from '@/components/LinesTable.vue'
import ReabrirDialog from '@/components/ReabrirDialog.vue'

const route = useRoute()
const router = useRouter()
const store = useOperationsStore()
const auth = useAuthStore()
const ui = useUiStore()

const op = ref(null)
const carregando = ref(true)
const erroCarga = ref('')
const erroAssinatura = ref(false)
const excluindo = ref(false)

async function carregar() {
  carregando.value = true
  erroCarga.value = ''
  try {
    op.value = await store.buscar(route.params.numero)
  } catch (e) {
    erroCarga.value = e.message
  } finally {
    carregando.value = false
  }
  if (op.value) carregarAssinaturas()
}

async function carregarAssinaturas() {
  erroAssinatura.value = false
  try {
    await store.garantirAssinaturas(op.value)
  } catch {
    erroAssinatura.value = true
  }
}
carregar()

// Ao voltar para o app: outro aparelho pode ter mudado a operação. Sem internet, fica como está.
async function atualizar() {
  if (document.visibilityState !== 'visible' || !op.value || carregando.value) return
  try {
    op.value = await store.buscar(route.params.numero)
    if (op.value) carregarAssinaturas()
  } catch (e) {
    console.error(e)
  }
}
onMounted(() => document.addEventListener('visibilitychange', atualizar))
onBeforeUnmount(() => document.removeEventListener('visibilitychange', atualizar))

const waiting = computed(() => op.value?.status === 'aguardando')
const confirmDelete = ref(false)
const printing = ref(null) // 'R' | 'D' enquanto gera

// Abre o comprovante com o que está gravado agora (o que está na tela pode ter mudado em outro aparelho).
async function comprovante(kind) {
  printing.value = kind
  try {
    op.value = await store.buscar(route.params.numero)
    if (op.value) await abrirComprovante(op.value, kind)
  } catch (e) {
    console.error(e)
    const mensagem = ehFalhaDeArquivo(e)
      ? await recarregarVersaoNova(route.fullPath)
      : e.rede
        ? e.message
        : 'Não foi possível gerar o comprovante. Tente novamente.'
    if (mensagem) ui.notify(mensagem, 'error')
  } finally {
    printing.value = null
  }
}

async function excluir() {
  const number = op.value.number
  confirmDelete.value = false
  if (excluindo.value) return
  excluindo.value = true
  try {
    await store.remove(number)
    ui.notify(`Operação ${protocolR(number)} excluída.`)
    router.replace({ name: 'operacoes' })
  } catch (e) {
    ui.notify(e.message, 'error')
    if (!e.rede) carregar() // outro aparelho pode ter concluído ou excluído
  } finally {
    excluindo.value = false
  }
}

const reabrindo = ref(false)

function aoReabrir() {
  reabrindo.value = false
  ui.notify(`Operação ${protocolR(op.value.number)} reaberta.`)
  router.push({ name: 'entrega-registrar', params: { numero: op.value.number } })
}

/** Outra pessoa mudou a operação antes: mostra como está agora. */
function mudouAntes(mensagem) {
  reabrindo.value = false
  ui.notify(mensagem, 'error')
  carregar()
}

// Etapas exibidas lado a lado (computador) ou uma abaixo da outra (celular).
const stages = computed(() => {
  const o = op.value
  if (!o) return []
  return [
    {
      kind: 'R',
      title: 'Retirada',
      subtitle: 'Cilindros vazios recolhidos',
      protocol: protocolR(o.number),
      data: o.pickup,
      dateLabel: 'Data da retirada',
      notesLabel: 'Observação',
    },
    {
      kind: 'D',
      title: 'Devolução',
      subtitle: 'Cilindros cheios devolvidos',
      protocol: protocolD(o.number),
      data: o.delivery,
      dateLabel: 'Data da devolução',
      notesLabel: 'Observação da devolução',
    },
  ]
})
</script>

<template>
  <div class="page">
    <RouterLink :to="{ name: 'operacoes' }" class="back">
      <AppIcon name="back" />
      <span>Operações</span>
    </RouterLink>

    <div v-if="carregando && !op" class="card not-found">
      <p class="muted" role="status">Carregando operação…</p>
    </div>

    <div v-else-if="erroCarga" class="card not-found">
      <h1>Não foi possível abrir</h1>
      <p class="muted">{{ erroCarga }}</p>
      <button type="button" class="btn btn-primary" @click="carregar">Tentar novamente</button>
    </div>

    <div v-else-if="!op" class="card not-found">
      <h1>Operação não encontrada</h1>
      <p class="muted">A operação nº {{ route.params.numero }} não existe ou foi removida.</p>
      <RouterLink :to="{ name: 'operacoes' }" class="btn btn-primary">Voltar para a lista</RouterLink>
    </div>

    <template v-else>
      <header class="page-header">
        <div>
          <p class="eyebrow">Operação</p>
          <h1>{{ op.clientName }}</h1>
          <p v-if="op.prontosoftId != null" class="prontosoft">Cliente ProntoSoft · cód. {{ op.prontosoftId }}</p>
          <p v-if="op.address">{{ op.address }}</p>
        </div>
        <span class="badge badge-lg" :class="`badge-${op.status}`">{{ STATUS[op.status] }}</span>
      </header>

      <!-- Linha do tempo: R → D -->
      <ol class="steps" aria-label="Etapas da operação">
        <li class="done"><span>1</span> Retirada <strong>{{ protocolR(op.number) }}</strong></li>
        <li :class="{ done: !waiting, current: waiting }">
          <span>2</span> Devolução
          <strong>{{ waiting ? 'pendente' : protocolD(op.number) }}</strong>
        </li>
      </ol>

      <div class="stages">
        <section v-for="s in stages" :key="s.kind" class="card stage" :class="{ pending: !s.data }">
          <header class="stage-head">
            <div>
              <h2>{{ s.title }}</h2>
              <p class="muted">{{ s.subtitle }}</p>
            </div>
            <span class="protocol" :class="{ 'protocol-d': s.kind === 'D' }">{{ s.protocol }}</span>
          </header>

          <!-- Devolução ainda não registrada -->
          <div v-if="!s.data" class="pending-body">
            <AppIcon name="cylinder" />
            <p v-if="op.reopened" class="reaberta">
              <strong>Reaberta por {{ op.reopened.by }} em {{ formatDateTime(op.reopened.at) }}.</strong><br />
              Motivo: {{ op.reopened.reason }}<br />
              <span class="muted">Corrija e finalize para gerar um novo comprovante {{ s.protocol }}. O anterior deixa de valer.</span>
            </p>
            <p v-else>
              <strong>Aguardando devolução dos cilindros cheios.</strong><br />
              <span class="muted">Ao registrar, o comprovante {{ s.protocol }} é gerado e a operação é concluída.</span>
            </p>
            <RouterLink :to="{ name: 'entrega-registrar', params: { numero: op.number } }" class="btn btn-success">
              <AppIcon name="check" /><span>{{ op.reopened ? 'Corrigir devolução' : 'Registrar devolução' }}</span>
            </RouterLink>
          </div>

          <template v-else>
            <dl class="meta">
              <div>
                <dt>{{ s.dateLabel }}</dt>
                <dd>{{ formatDateTime(s.data.at) }}</dd>
              </div>
              <div v-if="s.data.by">
                <dt>Registrado por</dt>
                <dd>{{ s.data.by }}</dd>
              </div>
              <div v-if="s.data.correctedAt">
                <dt>Corrigida em</dt>
                <dd>{{ formatDateTime(s.data.correctedAt) }}</dd>
              </div>
            </dl>

            <LinesTable :lines="s.data.lines" />

            <div class="block">
              <span class="label">{{ s.notesLabel }}</span>
              <p :class="{ muted: !s.data.notes }">{{ s.data.notes || 'Nenhuma observação.' }}</p>
            </div>

            <div class="block">
              <span class="label">Assinatura do cliente</span>
              <img v-if="s.data.signature" :src="s.data.signature" alt="Assinatura do cliente" class="signature" />
              <template v-else-if="s.data.signaturePath">
                <p v-if="!erroAssinatura" class="muted">Carregando assinatura…</p>
                <p v-else class="muted">
                  Não foi possível carregar a assinatura.
                  <button type="button" class="btn btn-sm btn-ghost" @click="carregarAssinaturas">Tentar novamente</button>
                </p>
              </template>
              <p v-else-if="s.data.signatureDroppedAt" class="alert alert-warning caiu">
                A retirada foi alterada depois que o cliente assinou, e a assinatura anterior deixou de valer. Use "Editar" para coletar
                outra, ou o comprovante sai com a linha para assinar à mão.
              </p>
              <p v-else class="muted">Não coletada no aparelho. O comprovante sai com a linha para assinar à mão.</p>
            </div>

            <div class="stage-actions">
              <button type="button" class="btn btn-outline" :disabled="printing === s.kind" @click="comprovante(s.kind)">
                <AppIcon name="print" />
                <span>{{ printing === s.kind ? 'Gerando…' : `Comprovante ${s.kind}` }}</span>
              </button>
              <button v-if="s.kind === 'D' && auth.isAdmin" type="button" class="btn btn-ghost push" @click="reabrindo = true">
                <AppIcon name="restore" /><span>Reabrir</span>
              </button>
              <template v-if="s.kind === 'R' && waiting">
                <RouterLink :to="{ name: 'retirada-editar', params: { numero: op.number } }" class="btn btn-ghost">
                  <AppIcon name="edit" /><span>Editar</span>
                </RouterLink>
                <button
                  v-if="auth.isAdmin && !op.reopened"
                  type="button"
                  class="btn btn-danger-outline push"
                  :disabled="excluindo"
                  @click="confirmDelete = true"
                >
                  <AppIcon name="trash" /><span>{{ excluindo ? 'Excluindo…' : 'Excluir' }}</span>
                </button>
              </template>
            </div>
          </template>
        </section>
      </div>
    </template>

    <ReabrirDialog v-if="reabrindo" :op="op" @reaberta="aoReabrir" @mudou="mudouAntes" @cancel="reabrindo = false" />
    <ConfirmDialog
      v-if="confirmDelete"
      title="Excluir operação?"
      :message="`A retirada ${protocolR(op.number)} de ${op.clientName} será removida. O número ${protocolR(op.number)} não será reaproveitado. Essa ação não pode ser desfeita.`"
      confirm-label="Excluir"
      variant="danger"
      @confirm="excluir"
      @cancel="confirmDelete = false"
    />
  </div>
</template>

<style scoped>
.prontosoft {
  margin-top: 2px;
  font-size: 0.85rem;
  color: var(--success);
}

.page {
  max-width: 1080px;
}

.page-header h1 {
  font-size: 1.5rem;
}

.badge-lg {
  padding: 6px 14px;
  font-size: 0.9rem;
}

/* ---------- Etapas ---------- */
.steps {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 28px;
  margin: 0 0 18px;
  padding: 0;
  list-style: none;
  color: var(--text-muted);
  font-weight: 600;
}

.steps li {
  display: flex;
  align-items: center;
  gap: 8px;
}

.steps li + li::before {
  content: '';
  width: 28px;
  height: 2px;
  margin-right: 4px;
  background: var(--border-strong);
}

.steps span {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 2px solid var(--border-strong);
  font-size: 0.8rem;
}

.steps .done span {
  border-color: var(--success);
  background: var(--success);
  color: #fff;
}

.steps .current span {
  border-color: var(--warning);
  color: var(--warning);
}

.steps strong {
  color: var(--navy-900);
  font-variant-numeric: tabular-nums;
}

.steps .current strong {
  color: var(--warning);
  font-weight: 600;
}

/* ---------- Cartões das etapas ---------- */
.stages {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 18px;
  align-items: start;
}

.stage {
  display: grid;
  min-width: 0;
  gap: 18px;
  padding: 22px 24px 24px;
}

.stage.pending {
  border-style: dashed;
  background: var(--navy-50);
  box-shadow: none;
}

.stage-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.stage-head h2 {
  font-size: 1.15rem;
}

.stage-head p {
  margin: 2px 0 0;
  font-size: 0.9rem;
}

.stage-head .protocol {
  padding: 4px 12px;
  font-size: 0.95rem;
}

.meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 32px;
  margin: 0;
}

.meta dt,
.block .label {
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.meta dd {
  margin: 2px 0 0;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.block {
  display: grid;
  gap: 4px;
}

.block p {
  margin: 0;
  white-space: pre-line;
}

.block .caiu {
  margin-top: 4px;
}

.signature {
  max-width: min(100%, 320px);
  max-height: 100px;
  padding: 8px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--navy-50);
}

.stage-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  padding-top: 16px;
  border-top: 1px solid var(--border);
}

.push {
  margin-left: auto;
}

.pending-body {
  display: grid;
  justify-items: start;
  gap: 12px;
}

.pending-body > svg {
  width: 34px;
  height: 34px;
  color: var(--warning);
}

.pending-body p {
  margin: 0;
  overflow-wrap: anywhere;
}

.not-found {
  display: grid;
  justify-items: start;
  gap: 8px;
  padding: 28px;
}

.not-found p {
  margin: 0 0 8px;
}

@media (max-width: 900px) {
  .stages {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 767px) {
  .page-header h1 {
    font-size: 1.25rem;
  }

  .stage {
    padding: 18px 16px 20px;
  }

  .stage-actions .btn,
  .pending-body .btn {
    flex: 1 1 auto;
    min-height: 48px;
  }

  .push {
    margin-left: 0;
  }
}
</style>
