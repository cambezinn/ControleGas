<script setup>
import { onMounted, onBeforeUnmount, ref, useSlots } from 'vue'
import { useCamada } from '@/utils/camadas'

const props = defineProps({
  title: { type: String, required: true },
  message: { type: String, default: '' },
  confirmLabel: { type: String, default: 'Confirmar' },
  cancelLabel: { type: String, default: 'Cancelar' },
  variant: { type: String, default: 'primary' }, // primary | success | danger
})
const emit = defineEmits(['confirm', 'cancel'])

useCamada(() => true, () => emit('cancel'))

// Com botão extra (3 botões) a caixa fica mais larga e os botões dividem a linha.
const wide = Boolean(useSlots().actions)

const confirmBtn = ref(null)
const cancelBtn = ref(null)
const onKey = (e) => e.key === 'Escape' && emit('cancel')

onMounted(() => {
  document.addEventListener('keydown', onKey)
  // Ação que perde dados: o foco começa no botão seguro.
  const botao = props.variant === 'danger' ? cancelBtn : confirmBtn
  botao.value?.focus()
})
onBeforeUnmount(() => document.removeEventListener('keydown', onKey))
</script>

<template>
  <Teleport to="body">
    <div class="overlay" @click.self="emit('cancel')">
      <div class="dialog" :class="{ wide }" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
        <h2 id="dlg-title">{{ title }}</h2>
        <p v-if="message">{{ message }}</p>
        <slot />
        <div class="actions">
          <button ref="cancelBtn" class="btn btn-outline" type="button" @click="emit('cancel')">{{ cancelLabel }}</button>
          <slot name="actions" />
          <button
            ref="confirmBtn"
            type="button"
            class="btn"
            :class="variant === 'danger' ? 'btn-danger-outline' : variant === 'success' ? 'btn-success' : 'btn-primary'"
            @click="emit('confirm')"
          >
            {{ confirmLabel }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(6, 21, 49, 0.45);
  animation: fade 0.15s ease-out;
}

.dialog {
  width: 100%;
  max-width: 420px;
  padding: 24px;
  background: #fff;
  border-radius: var(--radius-lg);
  box-shadow: 0 20px 50px rgba(6, 21, 49, 0.3);
  animation: pop 0.18s ease-out;
}

h2 {
  font-size: 1.15rem;
}

p {
  margin: 8px 0 0;
  color: var(--text-muted);
}

.dialog.wide {
  max-width: 560px;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 22px;
}

.wide .actions :deep(.btn),
.wide .actions .btn {
  flex: 1 1 auto;
}

@media (max-width: 480px) {
  .overlay {
    place-items: end center;
    padding: 0;
  }
  .dialog {
    max-width: none;
    border-radius: var(--radius-lg) var(--radius-lg) 0 0;
    padding-bottom: calc(24px + env(safe-area-inset-bottom));
  }
  .actions {
    flex-direction: column-reverse;
  }
  .actions .btn {
    width: 100%;
  }
}

@keyframes fade {
  from { opacity: 0; }
}
@keyframes pop {
  from { opacity: 0; transform: translateY(8px); }
}
</style>
