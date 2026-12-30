<script setup>
import { onMounted, reactive, ref } from 'vue'
import { useOperationsStore, protocolD, LIMITES } from '@/stores/operations'
import ConfirmDialog from '@/components/ConfirmDialog.vue'

/** Reabre uma operação concluída, com a senha de quem está usando e o motivo. */
const props = defineProps({ op: { type: Object, required: true } })
const emit = defineEmits(['reaberta', 'mudou', 'cancel'])

const store = useOperationsStore()
const form = reactive({ motivo: '', senha: '' })
const erro = ref('')
const salvando = ref(false)
const campoMotivo = ref(null)
onMounted(() => campoMotivo.value?.focus())

async function reabrir() {
  if (salvando.value) return
  erro.value = !form.motivo.trim() ? 'Informe o motivo.' : !form.senha ? 'Digite sua senha.' : ''
  if (erro.value) return
  salvando.value = true
  try {
    await store.reabrir(props.op, { motivo: form.motivo, senha: form.senha })
    emit('reaberta')
  } catch (e) {
    if (e.atual) emit('mudou', e.message)
    else erro.value = e.message
  } finally {
    salvando.value = false
  }
}
</script>

<template>
  <ConfirmDialog
    title="Reabrir operação?"
    :message="`A devolução ${protocolD(op.number)} volta a ficar pendente para ser corrigida e finalizada de novo. A versão atual fica guardada no histórico.`"
    :confirm-label="salvando ? 'Reabrindo…' : 'Reabrir'"
    @confirm="reabrir"
    @cancel="salvando || emit('cancel')"
  >
    <form class="campos" novalidate :inert="salvando" @submit.prevent="reabrir">
      <div class="field">
        <label for="reabrir-motivo">Motivo</label>
        <textarea id="reabrir-motivo" ref="campoMotivo" v-model="form.motivo" class="input" rows="2" :maxlength="LIMITES.motivo" />
      </div>
      <div class="field">
        <label for="reabrir-senha">Sua senha de login</label>
        <input id="reabrir-senha" v-model="form.senha" class="input" type="password" autocomplete="off" />
      </div>
      <p v-if="erro" class="alert alert-error" role="alert">{{ erro }}</p>
      <button type="submit" hidden />
    </form>
  </ConfirmDialog>
</template>

<style scoped>
.campos {
  display: grid;
  gap: 14px;
  margin-top: 16px;
}

.campos .alert {
  margin: 0;
}
</style>
