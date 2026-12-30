<script setup>
import { onBeforeUnmount, onMounted } from 'vue'
import { RouterView } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import BrandLogo from '@/components/BrandLogo.vue'

const auth = useAuthStore()
const ui = useUiStore()
const recarregar = () => location.reload()

// A internet voltou: tenta sozinho.
const aoConectar = () => auth.estado === 'semConexao' && auth.conectar()
onMounted(() => window.addEventListener('online', aoConectar))
onBeforeUnmount(() => window.removeEventListener('online', aoConectar))
</script>

<template>
  <RouterView v-if="auth.estado === 'pronto' && !ui.falhaAbertura" />
  <main v-else class="abertura">
    <BrandLogo :size="64" />
    <template v-if="ui.falhaAbertura">
      <h1>Não foi possível abrir</h1>
      <p class="muted" role="alert">{{ ui.falhaAbertura }}</p>
      <button type="button" class="btn btn-primary" @click="recarregar">Recarregar</button>
    </template>
    <p v-else-if="auth.estado === 'carregando'" class="muted" role="status">Carregando…</p>
    <template v-else>
      <h1>Sem conexão com o servidor</h1>
      <p class="muted" role="alert">Verifique a internet. Você continua conectado à sua conta.</p>
      <button type="button" class="btn btn-primary" @click="auth.conectar()">Tentar novamente</button>
    </template>
  </main>
</template>

<style scoped>
.abertura {
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 12px;
  min-height: 100vh;
  min-height: 100dvh;
  padding: 24px;
  text-align: center;
}

.abertura h1 {
  font-size: 1.25rem;
}

.abertura p {
  margin: 0 0 8px;
}
</style>
