<script setup>
import { ref } from 'vue'
import AppIcon from './AppIcon.vue'
import SignaturePad from './SignaturePad.vue'
import { useCamada } from '@/utils/camadas'

/**
 * Campo de assinatura do cliente (opcional) dentro de um formulário.
 * Abre a tela de assinatura (dedo ou mouse, com "Limpar"); depois dá para refazer ou remover.
 * v-model: PNG em data URL ou null.
 */
const signature = defineModel({ type: String, default: null })
defineProps({ clientName: { type: String, default: '' } })

const signing = ref(false)
useCamada(signing, () => (signing.value = false))

function confirmar(png) {
  signature.value = png
  signing.value = false
}
</script>

<template>
  <div class="sig-field">
    <div v-if="signature" class="sig-preview">
      <img :src="signature" alt="Assinatura do cliente" />
      <div class="sig-actions">
        <button type="button" class="btn btn-sm btn-outline" @click="signing = true">
          <AppIcon name="signature" /><span>Refazer</span>
        </button>
        <button type="button" class="btn btn-sm btn-ghost" @click="signature = null">
          <AppIcon name="x" /><span>Remover</span>
        </button>
      </div>
    </div>
    <button v-else type="button" class="sig-empty" @click="signing = true">
      <AppIcon name="signature" />
      <span>
        <strong>Coletar assinatura do cliente</strong>
        <small>Opcional. Sem ela, o comprovante sai com a linha para assinar à mão.</small>
      </span>
    </button>

    <SignaturePad
      v-if="signing"
      :client-name="clientName"
      confirm-label="Confirmar"
      @confirm="confirmar"
      @cancel="signing = false"
    />
  </div>
</template>

<style scoped>
.sig-empty {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  padding: 16px 18px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--navy-50);
  color: var(--navy-900);
  text-align: left;
  cursor: pointer;
}

.sig-empty:hover {
  border-color: var(--navy-600);
}

.sig-empty svg {
  width: 26px;
  height: 26px;
  flex: none;
}

.sig-empty span {
  display: flex;
  flex-direction: column;
}

.sig-empty small {
  color: var(--text-muted);
}

.sig-preview {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 16px;
}

.sig-preview img {
  max-width: min(100%, 360px);
  max-height: 110px;
  padding: 10px 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--navy-50);
}

.sig-actions {
  display: flex;
  gap: 8px;
}
</style>
