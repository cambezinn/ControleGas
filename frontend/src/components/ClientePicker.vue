<script setup>
import { computed, onMounted, ref } from 'vue'
import { useClientesStore } from '@/stores/clientes'
import AppIcon from '@/components/AppIcon.vue'

/*
 * Campo Cliente com sugestões da ProntoSoft.
 * v-model           → nome do cliente (texto livre: aceita quem não está na ProntoSoft)
 * v-model:clienteId → código do cliente na ProntoSoft, ou null se não foi escolhido da lista
 */
const nome = defineModel({ type: String, default: '' })
const clienteId = defineModel('clienteId', { type: Number, default: null })
const props = defineProps({
  inputId: { type: String, default: 'cliente' },
  invalid: { type: Boolean, default: false },
  maxlength: { type: Number, default: undefined },
  placeholder: { type: String, default: 'Digite o nome do cliente' },
})

const clientes = useClientesStore()
const input = ref(null)
const aberto = ref(false)
const ativo = ref(-1)
const listaId = `${props.inputId}-sugestoes`

onMounted(() => clientes.garantirAtualizada())

const sugestoes = computed(() => (aberto.value ? clientes.buscar(nome.value) : []))
const vinculado = computed(() => clientes.porId(clienteId.value))
const mostrarLista = computed(() => aberto.value && sugestoes.value.length > 0)
const naoEncontrado = computed(
  () => clienteId.value == null && clientes.total > 0 && nome.value.trim().length >= 3 && !mostrarLista.value,
)

// Razões sociais que aparecem mais de uma vez nas sugestões: mostra o código para diferenciar.
const repetidas = computed(() => {
  const vistas = new Set()
  const rep = new Set()
  for (const c of sugestoes.value) (vistas.has(c._razao) ? rep : vistas).add(c._razao)
  return rep
})

const local = (c) => (c.cidade ? (c.uf ? `${c.cidade}/${c.uf}` : c.cidade) : '')
const detalhe = (c) =>
  [c.fantasia, local(c), repetidas.value.has(c._razao) && `cód. ${c.id}`].filter(Boolean).join(' · ')

function digitou(e) {
  nome.value = e.target.value
  if (clienteId.value != null) clienteId.value = null // mudou o texto: deixa de ser o cliente escolhido
  aberto.value = true
  ativo.value = -1
}

function escolher(c) {
  nome.value = c.razao
  clienteId.value = c.id
  aberto.value = false
  ativo.value = -1
}

function focou() {
  aberto.value = true
  // No celular o teclado ocupa metade da tela: sobe o campo para as sugestões aparecerem.
  if (window.matchMedia('(max-width: 767px)').matches) {
    setTimeout(() => input.value?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 250)
  }
}

function saiu() {
  aberto.value = false
  // Digitou o nome exato de um cliente (e só existe um com esse nome): vincula sozinho.
  if (clienteId.value == null) {
    const exatos = clientes.exatos(nome.value)
    if (exatos.length === 1) escolher(exatos[0])
  }
}

function tecla(e) {
  if (!mostrarLista.value) return
  const n = sugestoes.value.length
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    ativo.value = (ativo.value + 1) % n
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    ativo.value = (ativo.value - 1 + n) % n
  } else if (e.key === 'Enter' && ativo.value >= 0) {
    e.preventDefault() // não envia o formulário
    escolher(sugestoes.value[ativo.value])
  } else if (e.key === 'Escape') {
    aberto.value = false
  }
}
</script>

<template>
  <div class="cliente-picker">
    <div class="campo">
      <input
        :id="inputId"
        ref="input"
        :value="nome"
        class="input"
        :class="{ 'has-error': invalid }"
        type="text"
        :maxlength="maxlength"
        autocomplete="off"
        autocapitalize="words"
        spellcheck="false"
        enterkeyhint="next"
        role="combobox"
        aria-autocomplete="list"
        :aria-expanded="mostrarLista"
        :aria-controls="listaId"
        :aria-activedescendant="ativo >= 0 ? `${listaId}-${ativo}` : undefined"
        :placeholder="placeholder"
        @input="digitou"
        @focus="focou"
        @blur="saiu"
        @keydown="tecla"
      />

      <ul v-if="mostrarLista" :id="listaId" class="sugestoes" role="listbox">
        <li
          v-for="(c, i) in sugestoes"
          :id="`${listaId}-${i}`"
          :key="c.id"
          role="option"
          :aria-selected="i === ativo"
          :class="{ ativo: i === ativo }"
          @mousedown.prevent
          @click="escolher(c)"
        >
          <span class="razao">{{ c.razao }}</span>
          <span v-if="detalhe(c)" class="detalhe">{{ detalhe(c) }}</span>
        </li>
      </ul>
    </div>

    <p v-if="clienteId != null" class="dica dica-ok">
      <AppIcon name="check" />
      <span>
        Cliente ProntoSoft · cód. {{ clienteId }}<template v-if="vinculado && local(vinculado)"> · {{ local(vinculado) }}</template>
      </span>
    </p>
    <p v-else-if="naoEncontrado" class="dica dica-aviso">Não encontrado na ProntoSoft. Será salvo como digitado.</p>
    <p v-else-if="!clientes.total && clientes.carregando" class="dica">Carregando clientes da ProntoSoft…</p>
    <p v-else-if="!clientes.total && clientes.erro" class="dica dica-aviso">
      Sugestões indisponíveis: {{ clientes.erro }}
    </p>
  </div>
</template>

<style scoped>
.cliente-picker {
  display: grid;
  gap: 6px;
}

.campo {
  position: relative;
}

.input {
  /* espaço para a barra superior fixa do celular ao rolar até o campo */
  scroll-margin-top: 76px;
}

.sugestoes {
  position: absolute;
  z-index: 20;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  max-height: min(340px, 45vh);
  margin: 0;
  padding: 4px;
  overflow-y: auto;
  overscroll-behavior: contain;
  list-style: none;
  background: var(--surface);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.sugestoes li {
  display: grid;
  gap: 1px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.sugestoes li + li {
  border-top: 1px solid var(--navy-50);
}

.sugestoes li:hover,
.sugestoes li.ativo {
  background: var(--navy-50);
}

/* Razão social: até 2 linhas, para nomes grandes não serem cortados cedo demais no celular. */
.razao {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  font-weight: 600;
  font-size: 0.95rem;
  line-height: 1.3;
  color: var(--navy-900);
  overflow-wrap: anywhere;
}

/* Fantasia e cidade: uma linha só, com reticências. */
.detalhe {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 0.82rem;
  color: var(--text-muted);
}

.dica {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 0.82rem;
  color: var(--text-muted);
}

.dica svg {
  width: 15px;
  height: 15px;
  flex: none;
}

.dica-ok {
  color: var(--success);
}

.dica-aviso {
  color: var(--warning);
}
</style>
