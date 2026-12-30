<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useOperationsStore, erroDeData, mesmasLinhas, resumoAssinado, protocolR, protocolD, LIMITES } from '@/stores/operations'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { formatDateTime, toLocalInput, fromLocalInput } from '@/utils/format'
import { useProtecaoFormulario } from '@/utils/formulario'
import { abrirComprovante } from '@/utils/pdf'
import AppIcon from '@/components/AppIcon.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import LinesEditor, { ITEM_PENDENTE, validateLines, formLinesFrom, linesToSave } from '@/components/LinesEditor.vue'
import LinesTable from '@/components/LinesTable.vue'
import SignatureField from '@/components/SignatureField.vue'

// Etapa 2 da operação: devolução dos cilindros cheios. Não é uma nova retirada:
// conclui a operação original e gera o comprovante D com o mesmo número.
const route = useRoute()
const router = useRouter()
const store = useOperationsStore()
const auth = useAuthStore()
const ui = useUiStore()

const op = ref(null)
const situacao = ref('carregando') // carregando | erro | bloqueado | pronto
const erroCarga = ref('')
const salvando = ref(false)
const erroSalvar = ref('')
const mudou = ref(null) // a retirada foi alterada em outro lugar enquanto a devolução era preenchida

const form = reactive({
  at: toLocalInput(),
  lines: formLinesFrom([]),
  notes: '',
  signature: null,
})
const errors = reactive({ at: '', lines: '' })
const editor = ref(null)
watch(() => form.lines, () => (errors.lines = ''))
const confirming = ref(false)

// Acompanham o rascunho. versao: a da retirada que está na tela. assinado: o que valia quando o cliente assinou.
const extra = reactive({ versao: null, assinado: null })
const protecao = useProtecaoFormulario(form, extra, salvando)
const { recuperado, confirmandoSaida } = protecao

/** Ponto de partida: a devolução anterior, se foi reaberta para correção; senão, os itens da retirada. */
function preencher() {
  const { reopened, pickup, versao } = op.value
  const d = reopened?.delivery
  Object.assign(form, {
    at: toLocalInput(d?.at),
    lines: formLinesFrom((d ?? pickup).lines),
    notes: d?.notes ?? '',
    signature: d?.signature ?? null,
  })
  extra.versao = versao
  extra.assinado = d ? resumoAssinado({ clientName: reopened.clientName, at: d.at, lines: d.lines }) : null
}

async function carregar() {
  situacao.value = 'carregando'
  try {
    op.value = await store.buscar(route.params.numero)
    if (op.value?.status !== 'aguardando') {
      situacao.value = 'bloqueado'
      return
    }
    if (op.value.reopened) await store.garantirAssinaturas(op.value)
    preencher()
    protecao.iniciar((dados) => ({ ...dados, lines: formLinesFrom(dados.lines) }))
    if (extra.versao !== op.value.versao) mudou.value = op.value
    situacao.value = 'pronto'
  } catch (e) {
    erroCarga.value = e.message
    situacao.value = 'erro'
  }
}
carregar()

function descartarRascunho() {
  preencher()
  mudou.value = null
  erroSalvar.value = ''
  protecao.reiniciar()
}

/** Mostra a retirada como está agora; o que foi preenchido na devolução continua para conferência. */
function verRetiradaAtual() {
  const anterior = op.value.reopened?.delivery
  op.value = mudou.value
  // A imagem da assinatura anterior já foi baixada: continua reconhecida como a mesma.
  if (anterior && op.value.reopened?.delivery) op.value.reopened.delivery.signature = anterior.signature
  extra.versao = mudou.value.versao
  mudou.value = null
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

const differs = computed(() => situacao.value === 'pronto' && !mesmasLinhas(form.lines, op.value.pickup.lines))

const oQueFoiAssinado = () =>
  resumoAssinado({ clientName: op.value.clientName, at: fromLocalInput(form.at), lines: linesToSave(form.lines) })
const assinaturaCaiu = computed(() => Boolean(form.signature) && extra.assinado !== oQueFoiAssinado())

function mudarAssinatura(png) {
  form.signature = png
  extra.assinado = oQueFoiAssinado()
}

function validate() {
  const at = fromLocalInput(form.at)
  errors.at = erroDeData(at, 'devolução')
  // O campo não tem segundos: compara por minuto.
  if (!errors.at && Date.parse(at) < Math.floor(Date.parse(op.value.pickup.at) / 60_000) * 60_000) {
    errors.at = 'A devolução não pode ser anterior à retirada.'
  }
  errors.lines = editor.value?.pendente() ? ITEM_PENDENTE : validateLines(form.lines)
  return !errors.at && !errors.lines
}

function pedirFinalizar() {
  if (!salvando.value && !mudou.value && validate()) confirming.value = true
}

async function finalizar() {
  confirming.value = false
  if (salvando.value) return
  salvando.value = true
  erroSalvar.value = ''
  const { number } = op.value
  const protocol = protocolD(number)
  try {
    await store.registerDelivery({ ...op.value, versao: extra.versao }, {
      at: fromLocalInput(form.at),
      lines: linesToSave(form.lines),
      notes: form.notes,
      signature: assinaturaCaiu.value ? null : form.signature,
    })
  } catch (e) {
    // O formulário continua na tela, com tudo o que foi digitado.
    if (e.atual?.status === 'aguardando') mudou.value = e.atual
    else if (e.atual?.delivery) {
      const minha = e.atual.delivery.byId === auth.user?.id
      erroSalvar.value = minha
        ? 'Esta devolução já foi registrada por você, sem as últimas alterações desta tela. Abra a operação para conferir.'
        : `Esta devolução já foi registrada por ${e.atual.delivery.by || 'outra pessoa'}. Abra a operação para conferir.`
    } else erroSalvar.value = e.message
    salvando.value = false
    return
  }
  protecao.concluir()
  ui.notify(`Devolução ${protocol} registrada. Operação concluída.`)
  router.replace({ name: 'operacao', params: { numero: number } })
  // Daqui em diante a devolução já está salva: uma falha não pode parecer que não registrou.
  try {
    const concluida = await store.buscar(number)
    await abrirComprovante(concluida, 'D')
  } catch (e) {
    console.error(e)
    ui.notify(`Devolução ${protocol} registrada, mas o PDF não abriu. Use "Comprovante D" na operação.`, 'error')
  }
}
</script>

<template>
  <div class="page">
    <RouterLink :to="op ? { name: 'operacao', params: { numero: op.number } } : { name: 'operacoes' }" class="back">
      <AppIcon name="back" />
      <span>{{ op ? protocolR(op.number) : 'Operações' }}</span>
    </RouterLink>

    <div v-if="situacao === 'carregando'" class="card blocked">
      <p class="muted" role="status">Carregando operação…</p>
    </div>

    <div v-else-if="situacao === 'erro'" class="card blocked">
      <h1>Não foi possível abrir</h1>
      <p class="muted">{{ erroCarga }}</p>
      <button type="button" class="btn btn-primary" @click="carregar">Tentar novamente</button>
    </div>

    <div v-else-if="situacao === 'bloqueado'" class="card blocked">
      <h1>{{ op ? 'Devolução já registrada' : 'Operação não encontrada' }}</h1>
      <p class="muted">
        {{
          op
            ? `A devolução desta operação já foi registrada (${protocolD(op.number)}).`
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
      <p v-if="recuperado" class="alert alert-warning recuperado" role="status">
        <span>Recuperamos o que você estava preenchendo.</span>
        <button type="button" class="btn btn-sm btn-ghost" @click="descartarRascunho">Descartar</button>
      </p>

      <header class="page-header">
        <div>
          <p class="eyebrow">Etapa 2 · Devolução dos cilindros cheios</p>
          <h1>{{ op.reopened ? 'Corrigir devolução' : 'Registrar devolução' }}</h1>
        </div>
        <span class="protocol protocol-d">{{ protocolD(op.number) }}</span>
      </header>

      <p v-if="op.reopened" class="alert alert-warning reaberta">
        <strong>Reaberta por {{ op.reopened.by }} em {{ formatDateTime(op.reopened.at) }}.</strong> Motivo: {{ op.reopened.reason }}
      </p>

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

      <!-- Devolução -->
      <form class="card form" novalidate :inert="salvando" @submit.prevent="pedirFinalizar">
        <div class="form-grid-3">
          <div class="field">
            <label for="at">Data e horário da devolução</label>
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
            <span id="lines-label" class="label">Cilindros devolvidos (cheios)</span>
            <p class="muted hint">
              Já vem com os itens da {{ op.reopened ? 'devolução anterior' : 'retirada' }}. Confira e ajuste o que foi devolvido de fato.
            </p>
            <LinesEditor ref="editor" v-model="form.lines" :error="errors.lines" labelledby="lines-label" />
            <p v-if="differs && !errors.lines" class="alert alert-warning diff">
              Os itens ou quantidades estão diferentes da retirada {{ protocolR(op.number) }}. Se for isso mesmo,
              vale explicar na observação.
            </p>
          </div>

          <div class="field span-all">
            <label for="notes">Observação da devolução <span class="optional">(opcional)</span></label>
            <textarea id="notes" v-model="form.notes" class="input" rows="3" :maxlength="LIMITES.observacao" />
          </div>

          <div class="field span-all">
            <span class="label">Assinatura do cliente (recebimento)</span>
            <SignatureField :model-value="form.signature" :client-name="op.clientName" @update:model-value="mudarAssinatura" />
            <p v-if="assinaturaCaiu" class="alert alert-warning diff" role="status">
              O cliente assinou antes desta alteração. Colete uma nova assinatura, ou a devolução será registrada sem assinatura.
            </p>
          </div>
        </div>

        <div v-if="mudou" class="alert alert-warning recuperado mudou" role="alert">
          <span>
            <strong>A retirada foi alterada depois que você a abriu.</strong> Nada foi registrado ainda. Veja os dados atuais e confira os
            cilindros da devolução antes de finalizar.
          </span>
          <button type="button" class="btn btn-sm btn-outline" @click="verRetiradaAtual">Ver retirada atual</button>
        </div>
        <p v-if="erroSalvar" class="alert alert-error diff" role="alert">{{ erroSalvar }}</p>

        <div class="form-actions-bar">
          <RouterLink :to="{ name: 'operacao', params: { numero: op.number } }" class="btn btn-ghost">Cancelar</RouterLink>
          <button type="submit" class="btn btn-success push" :disabled="salvando || Boolean(mudou)">
            <AppIcon name="check" /><span>{{ salvando ? 'Salvando…' : 'Finalizar devolução' }}</span>
          </button>
        </div>
      </form>
    </template>

    <ConfirmDialog
      v-if="confirming"
      title="Finalizar a operação?"
      :message="`A devolução será registrada com o protocolo ${protocolD(op.number)}, o comprovante de devolução será gerado e a operação passará para Concluída.`"
      confirm-label="Finalizar"
      variant="success"
      @confirm="finalizar"
      @cancel="confirming = false"
    />
    <ConfirmDialog
      v-if="confirmandoSaida"
      title="Sair sem salvar?"
      message="O que você preencheu nesta tela será perdido."
      confirm-label="Sair sem salvar"
      cancel-label="Continuar preenchendo"
      variant="danger"
      @confirm="protecao.responderSaida(true)"
      @cancel="protecao.responderSaida(false)"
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

.reaberta {
  margin: 0 0 18px;
  overflow-wrap: anywhere;
  white-space: pre-line;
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

.recuperado {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 0 0 14px;
}

.mudou {
  margin: 18px 0 0;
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
