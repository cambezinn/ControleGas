<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import AppIcon from './AppIcon.vue'

/**
 * Tela cheia para o cliente assinar com o dedo.
 * - Sempre em layout horizontal: com o celular em pé, a tela é girada 90° para o
 *   usuário virar o aparelho (funciona mesmo com a rotação automática travada no iPhone).
 * - No Android tenta também tela cheia + travar em paisagem.
 * - Emite `confirm` com a assinatura em PNG (data URL, fundo transparente, recortada).
 */
const props = defineProps({
  clientName: { type: String, default: '' },
  confirmLabel: { type: String, default: 'Confirmar' },
})
const emit = defineEmits(['confirm', 'cancel'])

const INK = '#0b1d4d'

// Imagem gerada: tamanho parecido em qualquer tela (o Storage aceita até 512 KB).
const PNG_LARGURA = 900
const PNG_ALTURA = 360
const PNG_MARGEM = 8
const PNG_TRACO_MIN = 2.6 // mais fino que isso some no comprovante impresso

const canvas = ref(null)
const tela = ref(null)
const onKey = (e) => e.key === 'Escape' && emit('cancel')
const rotated = ref(false)
const hasInk = ref(false)

// Traços em coordenadas normalizadas (0..1) para sobreviver a redimensionamentos.
const strokes = []
let current = null
let ctx = null
let usedFullscreen = false

const portraitTouch = window.matchMedia('(orientation: portrait) and (pointer: coarse)')
const isTouch = window.matchMedia('(pointer: coarse)').matches

function lineWidth(h) {
  return Math.max(2.2, Math.min(4.5, h / 85))
}

function resize() {
  const c = canvas.value
  if (!c) return
  const dpr = Math.max(1, window.devicePixelRatio || 1)
  c.width = Math.round(c.offsetWidth * dpr)
  c.height = Math.round(c.offsetHeight * dpr)
  ctx = c.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  redraw()
}

function drawStroke(g, pts, w, h, lw) {
  g.strokeStyle = INK
  g.fillStyle = INK
  g.lineWidth = lw
  g.lineCap = 'round'
  g.lineJoin = 'round'
  if (pts.length === 1) {
    g.beginPath()
    g.arc(pts[0].x * w, pts[0].y * h, lw / 2, 0, Math.PI * 2)
    g.fill()
    return
  }
  g.beginPath()
  g.moveTo(pts[0].x * w, pts[0].y * h)
  // curvas suaves pelos pontos médios
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = ((pts[i].x + pts[i + 1].x) / 2) * w
    const my = ((pts[i].y + pts[i + 1].y) / 2) * h
    g.quadraticCurveTo(pts[i].x * w, pts[i].y * h, mx, my)
  }
  const last = pts[pts.length - 1]
  g.lineTo(last.x * w, last.y * h)
  g.stroke()
}

function redraw() {
  const c = canvas.value
  if (!ctx || !c) return
  const w = c.offsetWidth
  const h = c.offsetHeight
  ctx.clearRect(0, 0, w, h)
  strokes.forEach((s) => drawStroke(ctx, s, w, h, lineWidth(h)))
}

// Converte o toque para coordenadas do canvas, considerando a rotação da tela.
function toPoint(e) {
  const c = canvas.value
  const r = c.getBoundingClientRect()
  let x, y
  if (rotated.value) {
    x = e.clientY - r.top
    y = r.right - e.clientX
  } else {
    x = e.clientX - r.left
    y = e.clientY - r.top
  }
  return { x: x / c.offsetWidth, y: y / c.offsetHeight }
}

function onDown(e) {
  e.preventDefault()
  canvas.value.setPointerCapture?.(e.pointerId)
  current = [toPoint(e)]
  strokes.push(current)
  hasInk.value = true
  redraw()
}

function onMove(e) {
  if (!current) return
  e.preventDefault()
  const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e]
  for (const ev of events.length ? events : [e]) current.push(toPoint(ev))
  redraw()
}

function onUp() {
  current = null
}

function limpar() {
  strokes.length = 0
  current = null
  hasInk.value = false
  redraw()
}

// Gera o PNG só com a área assinada (fundo transparente), reduzida para caber em
// PNG_LARGURA × PNG_ALTURA sem deformar. Assinatura pequena é ampliada no máximo 2×.
function exportar() {
  const c = canvas.value
  const w = c.offsetWidth
  const h = c.offsetHeight
  const lw = lineWidth(h)
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  strokes.flat().forEach((p) => {
    minX = Math.min(minX, p.x * w)
    maxX = Math.max(maxX, p.x * w)
    minY = Math.min(minY, p.y * h)
    maxY = Math.max(maxY, p.y * h)
  })
  const largura = Math.max(1, maxX - minX)
  const altura = Math.max(1, maxY - minY)
  const m = PNG_MARGEM
  const escala = Math.min(2, (PNG_LARGURA - m * 2) / largura, (PNG_ALTURA - m * 2) / altura)
  const out = document.createElement('canvas')
  out.width = Math.min(PNG_LARGURA, Math.ceil(largura * escala + m * 2))
  out.height = Math.min(PNG_ALTURA, Math.ceil(altura * escala + m * 2))
  const g = out.getContext('2d')
  g.setTransform(escala, 0, 0, escala, m - minX * escala, m - minY * escala)
  const traco = Math.max(PNG_TRACO_MIN, lw * escala) / escala
  strokes.forEach((s) => drawStroke(g, s, w, h, traco))
  return out.toDataURL('image/png')
}

function confirmar() {
  if (!hasInk.value) return
  emit('confirm', exportar())
}

function onOrientation() {
  rotated.value = portraitTouch.matches
  nextTick(resize)
}

async function entrarTelaCheia() {
  if (!isTouch) return
  try {
    if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' })
      usedFullscreen = true
    }
    await screen.orientation?.lock?.('landscape')
  } catch {
    /* iPhone/Safari não permite: a rotação via CSS resolve */
  }
}

function sairTelaCheia() {
  try {
    screen.orientation?.unlock?.()
  } catch {
    /* ignora */
  }
  if (usedFullscreen && document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
}

onMounted(() => {
  document.addEventListener('keydown', onKey)
  tela.value?.focus()
  rotated.value = portraitTouch.matches
  portraitTouch.addEventListener?.('change', onOrientation)
  window.addEventListener('resize', onOrientation)
  nextTick(resize)
  entrarTelaCheia()
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey)
  portraitTouch.removeEventListener?.('change', onOrientation)
  window.removeEventListener('resize', onOrientation)
  sairTelaCheia()
})
</script>

<template>
  <Teleport to="body">
    <div ref="tela" class="sig-overlay" tabindex="-1" role="dialog" aria-modal="true" aria-label="Assinatura do cliente">
      <div class="sig-stage" :class="{ rotated }">
        <header class="sig-bar">
          <button type="button" class="btn btn-ghost" @click="emit('cancel')">
            <AppIcon name="x" /><span>Cancelar</span>
          </button>
          <div class="sig-title">
            <strong>Assinatura do cliente</strong>
            <span v-if="props.clientName">{{ props.clientName }}</span>
          </div>
          <button type="button" class="btn btn-outline" :disabled="!hasInk" @click="limpar">
            <AppIcon name="restore" /><span>Limpar</span>
          </button>
          <button type="button" class="btn btn-success" :disabled="!hasInk" @click="confirmar">
            <AppIcon name="check" /><span>{{ confirmLabel }}</span>
          </button>
        </header>

        <div class="sig-area">
          <div class="sig-guide" aria-hidden="true">
            <span class="sig-x">✕</span>
          </div>
          <p v-if="!hasInk" class="sig-hint" aria-hidden="true">Assine aqui com o dedo ou o mouse</p>
          <canvas
            ref="canvas"
            class="sig-canvas"
            @pointerdown="onDown"
            @pointermove="onMove"
            @pointerup="onUp"
            @pointercancel="onUp"
            @pointerleave="onUp"
          />
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.sig-overlay {
  outline: none;
  position: fixed;
  inset: 0;
  z-index: 200;
  overflow: hidden;
  background: #fff;
  overscroll-behavior: none;
}

.sig-stage {
  position: absolute;
  top: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  width: 100vw;
  height: 100vh;
  height: 100dvh;
  padding: 0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  background: #fff;
}

/* Celular em pé: gira a tela 90° para o usuário virar o aparelho. */
.sig-stage.rotated {
  width: 100vh;
  width: 100dvh;
  height: 100vw;
  padding: 0 env(safe-area-inset-bottom) 0 env(safe-area-inset-top);
  transform-origin: top left;
  transform: translateX(100vw) rotate(90deg);
}

.sig-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  min-height: 56px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border);
}

.sig-bar .btn {
  min-height: 42px;
  padding: 0 14px;
}

.sig-title {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  line-height: 1.25;
  padding: 0 6px;
}

.sig-title strong {
  color: var(--navy-900);
  font-size: 0.95rem;
}

.sig-title span {
  color: var(--text-muted);
  font-size: 0.85rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sig-area {
  position: relative;
  flex: 1;
  min-height: 0;
  background: var(--navy-50);
}

.sig-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  touch-action: none;
  cursor: crosshair;
}

.sig-guide {
  position: absolute;
  left: 6%;
  right: 6%;
  bottom: 26%;
  border-bottom: 2px solid var(--border-strong);
  pointer-events: none;
}

.sig-x {
  position: absolute;
  left: 0;
  bottom: 6px;
  color: var(--text-muted);
  font-size: 1.3rem;
}

.sig-hint {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  margin: 0;
  color: var(--border-strong);
  font-size: 1.4rem;
  font-weight: 600;
  pointer-events: none;
  user-select: none;
}

/* Pouco espaço na barra: botões secundários só com ícone. */
@media (max-width: 560px) {
  .sig-stage:not(.rotated) .sig-bar .btn:not(.btn-success) span {
    display: none;
  }
}
@media (max-height: 560px) {
  .sig-stage.rotated .sig-bar .btn:not(.btn-success) span {
    display: none;
  }
}
</style>
