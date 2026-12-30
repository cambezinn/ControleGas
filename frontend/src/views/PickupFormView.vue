<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useOperationsStore, erroDeData, resumoAssinado, protocolR, LIMITES } from '@/stores/operations'
import { useUiStore } from '@/stores/ui'
import { toLocalInput, fromLocalInput } from '@/utils/format'
import { useProtecaoFormulario } from '@/utils/formulario'
import { abrirComprovante } from '@/utils/pdf'
import AppIcon from '@/components/AppIcon.vue'
import LinesEditor, { ITEM_PENDENTE, validateLines, formLinesFrom, linesToSave } from '@/components/LinesEditor.vue'
import SignatureField from '@/components/SignatureField.vue'
import ClientePicker from '@/components/ClientePicker.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import ConflitoEdicao from '@/components/ConflitoEdicao.vue'

// Etapa 1 da operação: registrar (ou corrigir) a retirada dos cilindros vazios.
const route = useRoute()
const router = useRouter()
const store = useOperationsStore()
const ui = useUiStore()

const isNew = route.name === 'retirada-nova'
const op = ref(null)
const situacao = ref(isNew ? 'pronto' : 'carregando') // carregando | erro | bloqueado | pronto
const erroCarga = ref('')
const salvando = ref(false)
const erroSalvar = ref('')
const conflito = ref(null) // versão salva em outro lugar durante a edição
const confirmarSemAssinatura = ref(false)

const form = reactive({
  clientName: '',
  prontosoftId: null,
  address: '',
  at: toLocalInput(),
  lines: formLinesFrom([]),
  notes: '',
  signature: null,
})

// Acompanham o rascunho.
const extra = reactive({
  chave: crypto.randomUUID(), // não registrar em dobro (ver createPickup)
  repetida: false, // já houve uma tentativa de registrar, que pode ter sido gravada
  versao: null, // a que foi aberta
  assinado: null, // o que valia quando o cliente assinou (resumoAssinado)
  assinouAgora: false, // a assinatura foi colhida, refeita ou removida nesta tela
})
const protecao = useProtecaoFormulario(form, extra, salvando)
const { recuperado, confirmandoSaida } = protecao
const restaurar = (dados) => ({ ...dados, lines: formLinesFrom(dados.lines) })

function preencher(o) {
  op.value = o
  Object.assign(extra, { versao: o.versao, assinado: resumoAssinado({ clientName: o.clientName, ...o.pickup }), assinouAgora: false })
  Object.assign(form, {
    clientName: o.clientName,
    prontosoftId: o.prontosoftId,
    address: o.address,
    at: toLocalInput(o.pickup.at),
    lines: formLinesFrom(o.pickup.lines),
    notes: o.pickup.notes,
    signature: o.pickup.signature,
  })
}

async function carregar() {
  situacao.value = 'carregando'
  try {
    const o = await store.buscar(route.params.numero)
    op.value = o
    if (!o || o.status !== 'aguardando') {
      situacao.value = 'bloqueado'
      return
    }
    // Sem a assinatura atual, salvar a apagaria: só abre o formulário depois de baixá-la.
    await store.garantirAssinaturas(o)
    preencher(o)
    protecao.iniciar(restaurar)
    // Rascunho feito sobre uma versão antiga: avisa já, em vez de só ao salvar.
    if (extra.versao !== o.versao) conflito.value = o
    situacao.value = 'pronto'
  } catch (e) {
    erroCarga.value = e.message
    situacao.value = 'erro'
  }
}
if (isNew) protecao.iniciar(restaurar)
else carregar()

function descartarRascunho() {
  if (isNew) {
    Object.assign(form, { clientName: '', prontosoftId: null, address: '', at: toLocalInput(), lines: [], notes: '', signature: null })
    Object.assign(extra, { chave: crypto.randomUUID(), repetida: false, assinado: null, assinouAgora: false })
  } else preencher(op.value)
  conflito.value = null
  erroSalvar.value = ''
  protecao.reiniciar()
}

// A assinatura confirma os dados do momento em que foi colhida: se eles mudaram, é preciso assinar de novo.
const assinaturaCaiu = computed(() => Boolean(form.signature) && extra.assinado !== resumoAssinado(fields()))

function mudarAssinatura(png) {
  form.signature = png
  extra.assinado = resumoAssinado(fields())
  extra.assinouAgora = true
}

async function usarVersaoSalva() {
  try {
    const o = conflito.value
    await store.garantirAssinaturas(o)
    preencher(o)
    conflito.value = null
    erroSalvar.value = ''
    protecao.reiniciar()
  } catch (e) {
    erroSalvar.value = e.message
  }
}

async function manterMinhaVersao() {
  try {
    const o = conflito.value
    await store.garantirAssinaturas(o)
    // Assinatura que não foi mexida aqui acompanha a versão salva (não traz a antiga de volta).
    if (!extra.assinouAgora) {
      form.signature = o.pickup.signature
      extra.assinado = resumoAssinado({ clientName: o.clientName, ...o.pickup })
    }
    op.value = o
    extra.versao = o.versao
    conflito.value = null
    erroSalvar.value = ''
    ui.notify('Confira os dados e salve novamente.')
  } catch (e) {
    erroSalvar.value = e.message
  }
}

const errors = reactive({ clientName: '', at: '', lines: '' })
const editor = ref(null)
watch(() => form.lines, () => (errors.lines = ''))

function validate() {
  errors.clientName = form.clientName.trim() ? '' : 'Informe o cliente.'
  errors.at = erroDeData(fromLocalInput(form.at), 'retirada')
  errors.lines = editor.value?.pendente() ? ITEM_PENDENTE : validateLines(form.lines)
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

async function salvar({ semAssinatura = false } = {}) {
  confirmarSemAssinatura.value = false
  if (salvando.value || conflito.value || !validate()) return
  if (assinaturaCaiu.value && !semAssinatura) {
    confirmarSemAssinatura.value = true
    return
  }
  salvando.value = true
  erroSalvar.value = ''
  const dados = fields()
  // Assinatura colhida aqui que deixou de valer não vai; a que já estava gravada, o banco invalida e registra.
  if (assinaturaCaiu.value && extra.assinouAgora) dados.signature = null
  try {
    if (isNew) await registrar(dados)
    else {
      await store.updatePickup({ ...op.value, versao: extra.versao }, dados)
      protecao.concluir()
      ui.notify(`Retirada ${protocolR(op.value.number)} atualizada.`)
      router.replace({ name: 'operacao', params: { numero: op.value.number } })
    }
  } catch (e) {
    // O formulário continua na tela, com tudo o que foi digitado.
    if (e.atual?.status === 'aguardando') conflito.value = e.atual
    else erroSalvar.value = e.message
  } finally {
    salvando.value = false
  }
}

async function registrar(dados) {
  const { chave, repetida } = extra
  // Guardado antes de enviar: se o celular fechar o app no meio, a próxima tentativa confere o que foi gravado.
  extra.repetida = true
  protecao.guardar()
  const number = await store.createPickup(dados, { chave, repetida })
  protecao.concluir()
  const protocol = protocolR(number)
  ui.notify(`Retirada ${protocol} registrada.`)
  router.replace({ name: 'operacao', params: { numero: number } })
  // Comprovante R gerado na hora (janela para compartilhar, abrir/imprimir ou baixar).
  // Daqui em diante a retirada já está salva: uma falha não pode parecer que não registrou.
  try {
    const criada = await store.buscar(number)
    await abrirComprovante(criada, 'R')
  } catch (e) {
    console.error(e)
    ui.notify(`Retirada ${protocol} registrada, mas o PDF não abriu. Use "Comprovante R" na operação.`, 'error')
  }
}
</script>

<template>
  <div class="page">
    <RouterLink :to="isNew || !op ? { name: 'operacoes' } : { name: 'operacao', params: { numero: op.number } }" class="back">
      <AppIcon name="back" />
      <span>{{ isNew || !op ? 'Operações' : protocolR(op.number) }}</span>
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
      <h1>{{ op ? 'Retirada já concluída' : 'Operação não encontrada' }}</h1>
      <p class="muted">
        {{
          op
            ? 'A devolução desta operação já foi registrada, então a retirada não pode mais ser alterada.'
            : `A operação nº ${route.params.numero} não existe ou foi removida.`
        }}
      </p>
      <RouterLink :to="{ name: 'operacoes' }" class="btn btn-primary">Voltar para a lista</RouterLink>
    </div>

    <template v-else>
      <p v-if="recuperado" class="alert alert-warning recuperado" role="status">
        <span>Recuperamos o que você estava preenchendo.</span>
        <button type="button" class="btn btn-sm btn-ghost" @click="descartarRascunho">Descartar</button>
      </p>

      <header class="page-header">
        <div>
          <p class="eyebrow">Etapa 1 · Retirada dos cilindros vazios</p>
          <h1>{{ isNew ? 'Nova retirada' : 'Editar retirada' }}</h1>
        </div>
        <span v-if="!isNew" class="protocol">{{ protocolR(op.number) }}</span>
      </header>

      <form class="card form" novalidate :inert="salvando" @submit.prevent="salvar()">
        <div class="form-grid-3">
          <div class="field span-2">
            <label for="client">Cliente</label>
            <ClientePicker
              v-model="form.clientName"
              v-model:cliente-id="form.prontosoftId"
              input-id="client"
              :invalid="Boolean(errors.clientName)"
              :maxlength="LIMITES.cliente"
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
              :maxlength="LIMITES.endereco"
              autocomplete="off"
              placeholder="Rua, número, bairro, cidade"
            />
          </div>

          <div class="field span-all">
            <span id="lines-label" class="label">Cilindros recolhidos</span>
            <LinesEditor ref="editor" v-model="form.lines" :error="errors.lines" labelledby="lines-label" />
          </div>

          <div class="field span-all">
            <label for="notes">Observação <span class="optional">(opcional)</span></label>
            <textarea id="notes" v-model="form.notes" class="input" rows="3" :maxlength="LIMITES.observacao" />
          </div>

          <div class="field span-all">
            <span class="label">Assinatura do cliente</span>
            <SignatureField :model-value="form.signature" @update:model-value="mudarAssinatura" :client-name="form.clientName" />
            <p v-if="assinaturaCaiu" class="alert alert-warning aviso-assinatura" role="status">
              O cliente assinou antes desta alteração. Colete uma nova assinatura: a anterior não vale para os dados novos.
            </p>
          </div>
        </div>

        <ConflitoEdicao v-if="conflito" :atual="conflito" @usar-atual="usarVersaoSalva" @manter-minha="manterMinhaVersao" />
        <p v-if="erroSalvar" class="alert alert-error erro-salvar" role="alert">{{ erroSalvar }}</p>

        <div class="form-actions-bar">
          <RouterLink
            :to="isNew ? { name: 'operacoes' } : { name: 'operacao', params: { numero: op.number } }"
            class="btn btn-ghost"
          >
            Cancelar
          </RouterLink>
          <button type="submit" class="btn btn-primary push" :disabled="salvando || Boolean(conflito)">
            <AppIcon name="save" />
            <span>{{ salvando ? 'Salvando…' : isNew ? 'Registrar retirada' : 'Salvar alterações' }}</span>
          </button>
        </div>
        <p v-if="isNew" class="muted footnote">
          Ao registrar, o protocolo é gerado e o comprovante de retirada fica pronto para compartilhar (WhatsApp, e-mail…), imprimir ou baixar.
        </p>
      </form>
    </template>

    <ConfirmDialog
      v-if="confirmarSemAssinatura"
      title="Salvar sem assinatura?"
      message="Os dados mudaram depois que o cliente assinou. A assinatura anterior deixa de valer, e o comprovante sairá com a linha para assinar à mão."
      confirm-label="Salvar sem assinatura"
      @confirm="salvar({ semAssinatura: true })"
      @cancel="confirmarSemAssinatura = false"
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

.recuperado {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 0 0 14px;
}

.aviso-assinatura {
  margin: 10px 0 0;
}

.erro-salvar {
  margin: 18px 0 0;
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
