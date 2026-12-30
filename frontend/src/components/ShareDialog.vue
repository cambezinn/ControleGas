<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useUiStore } from '@/stores/ui'
import { useCamada } from '@/utils/camadas'
import AppIcon from './AppIcon.vue'

/**
 * Comprovante gerado: mostra as páginas do PDF na tela e, por cima, o painel para
 * compartilhar (menu do aparelho: WhatsApp, e-mail...), visualizar (abre o PDF no leitor do aparelho, onde também dá para imprimir) ou baixar.
 *
 * As páginas são desenhadas com o pdf.js, porque o navegador do celular não mostra PDF
 * dentro da página (o Chrome do Android não mostra nada; o Safari, só a 1ª página).
 */
const ui = useUiStore()
const pdf = computed(() => ui.pdf)

const pagesEl = ref(null)
const rendering = ref(false)
const previewFailed = ref(false)

const file = computed(() =>
  pdf.value?.blob ? new File([pdf.value.blob], pdf.value.fileName, { type: 'application/pdf' }) : null,
)

// Compartilhar arquivo exige https (ou localhost) e um navegador com suporte:
// Chrome (Android, Windows, Mac), Safari (iPhone, iPad, Mac), Edge.
const canShare = computed(() => {
  try {
    return Boolean(file.value && navigator.canShare?.({ files: [file.value] }))
  } catch {
    return false
  }
})
const insecure = typeof window !== 'undefined' && !window.isSecureContext

let url = null
let renderId = 0

watch(
  () => pdf.value?.blob,
  async (blob) => {
    if (url) URL.revokeObjectURL(url)
    url = blob ? URL.createObjectURL(blob) : null
    previewFailed.value = false
    if (!blob) return
    await nextTick()
    renderizar(blob)
  },
  { immediate: true },
)

// Trava a rolagem da página de trás enquanto o comprovante está aberto.
watch(
  () => Boolean(pdf.value),
  (open) => {
    document.body.style.overflow = open ? 'hidden' : ''
  },
  { immediate: true },
)

async function renderizar(blob) {
  const id = ++renderId
  const container = pagesEl.value
  if (!container) return
  container.replaceChildren()
  rendering.value = true
  let task = null
  try {
    const [pdfjs, { default: workerUrl }] = await Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
    ])
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
    task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) })
    const doc = await task.promise
    const cssWidth = Math.min(container.clientWidth - 24, 820)
    const dpr = Math.min(window.devicePixelRatio || 1, 2)

    for (let n = 1; n <= doc.numPages; n++) {
      if (id !== renderId) return // outro comprovante foi aberto no meio do caminho
      const page = await doc.getPage(n)
      const scale = (cssWidth * dpr) / page.getViewport({ scale: 1 }).width
      const viewport = page.getViewport({ scale })
      const canvas = document.createElement('canvas')
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      canvas.style.width = `${cssWidth}px`
      canvas.className = 'pdf-page'
      canvas.setAttribute('aria-label', `Página ${n} de ${doc.numPages}`)
      container.appendChild(canvas)
      await page.render({ canvas, viewport }).promise
    }
  } catch (e) {
    console.error('Pré-visualização do PDF falhou', e)
    if (id === renderId) previewFailed.value = true
  } finally {
    if (id === renderId) rendering.value = false
    // Libera a memória do leitor; uma falha aqui não afeta o que já está na tela.
    task?.destroy().catch(() => {})
  }
}

async function compartilhar() {
  try {
    await navigator.share({
      files: [file.value],
      title: `${pdf.value.title} ${pdf.value.protocol}`,
      text: `${pdf.value.title} ${pdf.value.protocol} – ${pdf.value.clientName}`,
    })
  } catch (e) {
    if (e?.name !== 'AbortError') ui.notify('Não foi possível compartilhar. Baixe o PDF e envie pelo aplicativo.', 'error')
  }
}

function abrir() {
  if (!window.open(url, '_blank')) baixar()
}

function baixar() {
  const a = document.createElement('a')
  a.href = url
  a.download = pdf.value.fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
}

function fechar() {
  renderId++
  ui.closePdf()
}

const janela = ref(null)
useCamada(() => Boolean(pdf.value), fechar)
watch(janela, (el) => el?.focus())

const onKey = (e) => e.key === 'Escape' && pdf.value && fechar()
onMounted(() => document.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey)
  document.body.style.overflow = ''
  if (url) URL.revokeObjectURL(url)
})
</script>

<template>
  <Teleport to="body">
    <Transition name="fade">
      <div v-if="pdf" ref="janela" class="viewer" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="viewer-title">
        <header class="bar">
          <div class="bar-text">
            <h2 id="viewer-title">{{ pdf.title }}</h2>
            <p>{{ pdf.protocol }} · {{ pdf.clientName }}</p>
          </div>
          <button type="button" class="close-btn" aria-label="Fechar" @click="fechar">
            <AppIcon name="x" />
          </button>
        </header>

        <div class="doc">
          <p v-if="pdf.loading || (rendering && !previewFailed)" class="state">
            {{ pdf.loading ? 'Gerando comprovante…' : 'Carregando pré-visualização…' }}
          </p>
          <p v-if="previewFailed" class="state">
            Não foi possível mostrar a pré-visualização aqui. Use “Visualizar” para ver o comprovante.
          </p>
          <div ref="pagesEl" class="pages" />
        </div>

        <!-- Painel de ações, por cima do comprovante -->
        <div v-if="!pdf.loading" class="sheet">
          <button v-if="canShare" type="button" class="btn btn-primary share" @click="compartilhar">
            <AppIcon name="share" /><span>Compartilhar</span>
          </button>
          <p v-else class="hint">
            <template v-if="insecure">
              Para compartilhar direto, o app precisa estar em um endereço <strong>https://</strong>.
            </template>
            <template v-else>Este navegador não compartilha arquivos direto.</template>
            Por enquanto, baixe o PDF e anexe no WhatsApp ou no e-mail.
          </p>
          <div class="row">
            <button type="button" class="btn btn-outline" @click="abrir">
              <AppIcon name="eye" /><span>Visualizar</span>
            </button>
            <button type="button" class="btn btn-outline" @click="baixar">
              <AppIcon name="download" /><span>Baixar</span>
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.viewer {
  outline: none;
  position: fixed;
  inset: 0;
  z-index: 110;
  display: flex;
  flex-direction: column;
  background: #525a66;
}

/* ---------- Barra do topo ---------- */
.bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px 10px 18px;
  padding-top: calc(10px + env(safe-area-inset-top));
  background: var(--navy-900);
  color: #fff;
}

.bar-text {
  min-width: 0;
}

.bar h2 {
  font-size: 1rem;
  color: #fff;
}

.bar p {
  margin: 2px 0 0;
  font-size: 0.85rem;
  color: rgba(255, 255, 255, 0.75);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.close-btn {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  border: 0;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
  cursor: pointer;
}

.close-btn:hover {
  background: rgba(255, 255, 255, 0.22);
}

.close-btn svg {
  width: 22px;
  height: 22px;
}

/* ---------- Páginas ---------- */
.doc {
  flex: 1;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  /* espaço para o painel de baixo não cobrir o fim do documento */
  padding-bottom: 210px;
}

.pages {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 12px;
}

.pages :deep(.pdf-page) {
  display: block;
  max-width: 100%;
  height: auto;
  background: #fff;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
}

.state {
  margin: 28px 16px 0;
  text-align: center;
  color: #fff;
}

/* ---------- Painel de ações ---------- */
.sheet {
  position: absolute;
  left: 50%;
  bottom: 0;
  transform: translateX(-50%);
  width: min(100%, 520px);
  display: grid;
  gap: 10px;
  padding: 16px;
  padding-bottom: calc(16px + env(safe-area-inset-bottom));
  background: #fff;
  border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  box-shadow: 0 -8px 30px rgba(6, 21, 49, 0.3);
  animation: up 0.2s ease-out;
}

.sheet .btn {
  width: 100%;
  justify-content: center;
}

.share {
  min-height: 52px;
  font-size: 1rem;
}

.row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.hint {
  margin: 0;
  font-size: 0.88rem;
  color: var(--text-muted);
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.15s;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

@keyframes up {
  from {
    transform: translate(-50%, 24px);
    opacity: 0;
  }
}

@media (min-width: 768px) {
  .sheet {
    bottom: 20px;
    border-radius: var(--radius-lg);
  }
}
</style>
