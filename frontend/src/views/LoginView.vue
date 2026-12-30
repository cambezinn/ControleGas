<script setup>
import { reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import AppIcon from '@/components/AppIcon.vue'
import BrandLogo from '@/components/BrandLogo.vue'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()

const form = reactive({ login: '', password: '' })
const error = ref('')
const loading = ref(false)

async function entrar() {
  error.value = ''
  if (!form.login.trim() || !form.password) {
    error.value = 'Informe usuário e senha.'
    return
  }
  if (loading.value) return
  loading.value = true
  const res = await auth.login(form.login, form.password)
  loading.value = false
  if (!res.ok) {
    error.value = res.error
    return
  }
  // Volta para onde estava quando a sessão terminou (só caminhos do próprio app).
  const voltar = String(route.query.voltar ?? '')
  router.replace(/^\/(?!\/|login)/.test(voltar) ? voltar : { name: 'operacoes' })
}
</script>

<template>
  <div class="login">
    <section class="hero" aria-hidden="true">
      <BrandLogo :size="56" class="hero-logo" />
    </section>

    <section class="panel">
      <form class="login-card" novalidate @submit.prevent="entrar">
        <div class="mobile-brand">
          <span class="hero-mark"><BrandLogo :size="40" /></span>
        </div>
        <h1>Entrar</h1>
        <p class="muted subtitle">Acesse o painel com seu usuário e senha.</p>

        <div v-if="error" class="alert alert-error" role="alert">{{ error }}</div>
        <div v-else-if="auth.aviso" class="alert alert-warning" role="alert">{{ auth.aviso }}</div>

        <div class="field">
          <label for="login">Usuário</label>
          <div class="input-icon">
            <AppIcon name="user" />
            <input
              id="login"
              v-model="form.login"
              class="input"
              type="text"
              autocomplete="username"
              autocapitalize="none"
              spellcheck="false"
              placeholder="seu.usuario"
            />
          </div>
        </div>

        <div class="field">
          <label for="password">Senha</label>
          <div class="input-icon">
            <AppIcon name="lock" />
            <input
              id="password"
              v-model="form.password"
              class="input"
              type="password"
              autocomplete="current-password"
              placeholder="••••••••"
            />
          </div>
        </div>

        <button class="btn btn-primary btn-block btn-lg" type="submit" :disabled="loading">
          {{ loading ? 'Entrando…' : 'Entrar' }}
        </button>

      </form>
    </section>
  </div>
</template>

<style scoped>
.login {
  display: grid;
  grid-template-columns: 1.05fr 1fr;
  min-height: 100vh;
  min-height: 100dvh;
  background: #fff;
}

.hero {
  position: relative;
  display: grid;
  place-items: center;
  padding: 56px;
  overflow: hidden;
  background:
    radial-gradient(circle at 85% 10%, rgba(255, 255, 255, 0.08) 0 180px, transparent 181px),
    radial-gradient(circle at 10% 95%, rgba(255, 255, 255, 0.05) 0 240px, transparent 241px),
    var(--navy-900);
}

.hero-logo {
  position: absolute;
  right: 40px;
  bottom: 36px;
  opacity: 0.9;
}

.hero-mark {
  display: grid;
  place-items: center;
  width: 60px;
  height: 60px;
  border-radius: 14px;
  background: var(--navy-900);
}

.panel {
  display: grid;
  place-items: center;
  padding: 32px;
}

.login-card {
  display: flex;
  flex-direction: column;
  gap: 18px;
  width: 100%;
  max-width: 380px;
}

.login-card h1 {
  font-size: 1.75rem;
}

.subtitle {
  margin: -12px 0 4px;
}

.mobile-brand {
  display: none;
}

.input-icon {
  position: relative;
}

.input-icon svg {
  position: absolute;
  left: 14px;
  top: 50%;
  width: 18px;
  height: 18px;
  transform: translateY(-50%);
  color: var(--text-muted);
  pointer-events: none;
}

.input-icon .input {
  padding-left: 42px;
}

.btn-lg {
  min-height: 50px;
  margin-top: 4px;
  font-size: 1rem;
}


@media (max-width: 860px) {
  .login {
    grid-template-columns: 1fr;
  }

  .hero {
    display: none;
  }

  .panel {
    place-items: start center;
    padding: calc(48px + env(safe-area-inset-top)) 20px 32px;
  }

  .mobile-brand {
    display: block;
    margin-bottom: 8px;
  }

}
</style>
