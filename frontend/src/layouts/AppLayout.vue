<script setup>
import { computed, onMounted, watch } from 'vue'
import { RouterLink, RouterView, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useOperationsStore } from '@/stores/operations'
import { useBackupStore } from '@/stores/backup'
import { useClientesStore } from '@/stores/clientes'
import { useUiStore } from '@/stores/ui'
import { useUsersStore } from '@/stores/users'
import { avisoDeAtualizacao } from '@/utils/atualizacao'
import { podeDescartar } from '@/utils/formulario'
import AppIcon from '@/components/AppIcon.vue'
import BrandLogo from '@/components/BrandLogo.vue'
import ShareDialog from '@/components/ShareDialog.vue'

const auth = useAuthStore()
const operations = useOperationsStore()
const backup = useBackupStore()
const clientes = useClientesStore()
const users = useUsersStore()
const ui = useUiStore()
const router = useRouter()

const initials = computed(() =>
  (auth.user?.name || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase(),
)

onMounted(() => {
  const aviso = avisoDeAtualizacao()
  if (aviso) ui.notify(aviso)
})

async function sair() {
  if (await podeDescartar()) await auth.logout()
}

// Sessão encerrada (saiu, expirou, usuário inativado...): limpa o que era dela e volta para o login.
watch(
  () => auth.isAuthenticated,
  (ok) => {
    if (ok) return
    operations.limpar()
    users.limpar()
    clientes.limpar()
    backup.limpar()
    ui.closePdf()
    // Só guarda o caminho se a pessoa não pediu para sair.
    router.replace({ name: 'login', query: auth.aviso ? { voltar: router.currentRoute.value.fullPath } : {} })
  },
)
</script>

<template>
  <div class="shell">
    <!-- Barra superior: só no celular -->
    <header class="topbar">
      <div class="brand">
        <BrandLogo :size="30" />
        <span class="brand-name">Dioxigases Entregas</span>
      </div>
      <span class="avatar" :title="auth.user?.name">{{ initials }}</span>
    </header>

    <!-- Menu: lateral no computador, inferior no celular -->
    <nav class="nav" aria-label="Menu principal">
      <div class="brand nav-brand">
        <BrandLogo :size="40" />
        <span>
          <span class="brand-name">Dioxigases Entregas</span>
        </span>
      </div>

      <RouterLink :to="{ name: 'operacoes' }" class="nav-item">
        <AppIcon name="deliveries" />
        <span>Operações</span>
      </RouterLink>

      <div class="nav-user">
        <span class="avatar">{{ initials }}</span>
        <span class="nav-user-info">
          <strong>{{ auth.user?.name }}</strong>
          <small>@{{ auth.user?.login }}</small>
        </span>
      </div>

      <div class="nav-bottom">
        <RouterLink
          :to="{ name: 'configuracoes' }"
          class="nav-item nav-settings"
          title="Configurações"
          aria-label="Configurações"
        >
          <AppIcon name="settings" />
          <span class="mobile-label">Configurações</span>
        </RouterLink>
        <button type="button" class="nav-item nav-logout" @click="sair">
          <AppIcon name="logout" />
          <span>Sair</span>
        </button>
      </div>
    </nav>

    <main class="content">
      <RouterView :key="$route.fullPath" />
    </main>

    <ShareDialog />
    <Transition name="toast">
      <div v-if="ui.toast" :key="ui.toast.at" class="toast" :class="`toast-${ui.toast.type}`" role="status">
        <AppIcon :name="ui.toast.type === 'success' ? 'check' : 'x'" />
        <span>{{ ui.toast.message }}</span>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.shell {
  min-height: 100vh;
  min-height: 100dvh;
}

/* ---------- Marca ---------- */
.brand {
  display: flex;
  align-items: center;
  gap: 12px;
}

.brand-name {
  display: block;
  font-weight: 700;
  font-size: 1.02rem;
  letter-spacing: -0.01em;
}

.avatar {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--navy-700);
  color: #fff;
  font-size: 0.8rem;
  font-weight: 700;
  flex: none;
}

/* ---------- Menu lateral (computador) ---------- */
.topbar {
  display: none;
}

.nav {
  position: fixed;
  inset: 0 auto 0 0;
  width: var(--sidebar-w);
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 22px 14px 16px;
  background: var(--navy-900);
  color: #fff;
  z-index: 20;
}

.nav-brand {
  padding: 0 8px 26px;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 46px;
  padding: 0 14px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: rgba(255, 255, 255, 0.78);
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
  transition: background-color 0.15s, color 0.15s;
}

.nav-item svg {
  width: 20px;
  height: 20px;
  flex: none;
}

.nav-item:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
}

.nav-item.router-link-active {
  background: #fff;
  color: var(--navy-900);
}

.nav-user {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: auto;
  padding: 14px 10px;
  border-top: 1px solid rgba(255, 255, 255, 0.12);
}

.nav-user-info {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.3;
}

.nav-user-info strong {
  font-size: 0.9rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nav-user-info small {
  opacity: 0.6;
}

.nav-bottom {
  display: flex;
  gap: 8px;
}

.nav-logout {
  flex: 1;
}

.nav-settings {
  flex: none;
  width: 46px;
  padding: 0;
  justify-content: center;
  background: rgba(255, 255, 255, 0.06);
}

.mobile-label {
  display: none;
}

.content {
  margin-left: var(--sidebar-w);
  min-height: 100vh;
  min-height: 100dvh;
}

/* ---------- Toast ---------- */
.toast {
  position: fixed;
  left: calc(var(--sidebar-w) + (100% - var(--sidebar-w)) / 2);
  bottom: 28px;
  transform: translateX(-50%);
  z-index: 90;
  display: flex;
  align-items: center;
  gap: 10px;
  width: max-content;
  max-width: calc(100% - 32px);
  padding: 12px 18px;
  border-radius: 10px;
  background: var(--navy-950);
  color: #fff;
  font-weight: 500;
  box-shadow: 0 10px 30px rgba(6, 21, 49, 0.3);
}

.toast svg {
  width: 20px;
  height: 20px;
  flex: none;
}

.toast-success svg {
  color: #6ee7a8;
}

.toast-error svg {
  color: #ff9b91;
}

.toast-enter-active,
.toast-leave-active {
  transition: opacity 0.2s, transform 0.2s;
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translate(-50%, 10px);
}

/* ---------- Celular: menu vira barra inferior ---------- */
@media (max-width: 767px) {
  .topbar {
    position: sticky;
    top: 0;
    z-index: 20;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: calc(10px + env(safe-area-inset-top)) 16px 10px;
    background: var(--navy-900);
    color: #fff;
  }

  .topbar .avatar {
    width: 32px;
    height: 32px;
    background: var(--navy-700);
  }

  .nav {
    inset: auto 0 0 0;
    width: auto;
    height: calc(var(--bottombar-h) + env(safe-area-inset-bottom));
    flex-direction: row;
    justify-content: space-around;
    gap: 0;
    padding: 6px 8px env(safe-area-inset-bottom);
    background: #fff;
    color: var(--navy-900);
    border-top: 1px solid var(--border);
    box-shadow: 0 -4px 20px rgba(10, 31, 68, 0.06);
  }

  .nav-brand,
  .nav-user {
    display: none;
  }

  .nav-item {
    flex: 1;
    flex-direction: column;
    justify-content: center;
    gap: 3px;
    min-height: 0;
    padding: 4px 0;
    font-size: 0.72rem;
    color: var(--text-muted);
    border-radius: 12px;
  }

  .nav-item svg {
    width: 54px;
    height: 28px;
    padding: 3px 16px;
    border-radius: 999px;
    transition: background-color 0.15s;
  }

  .nav-item:hover {
    background: transparent;
    color: var(--navy-900);
  }

  .nav-item.router-link-active {
    background: transparent;
    color: var(--navy-900);
  }

  .nav-item.router-link-active svg {
    background: var(--navy-100);
  }

  .nav-bottom {
    display: contents;
  }

  .nav-logout,
  .nav-settings {
    flex: 1;
    width: auto;
    padding: 4px 0;
    background: transparent;
  }

  .mobile-label {
    display: inline;
  }

  .content {
    margin-left: 0;
    min-height: 0;
    padding-bottom: calc(var(--bottombar-h) + env(safe-area-inset-bottom));
  }

  .toast {
    left: 50%;
    bottom: calc(var(--bottombar-h) + env(safe-area-inset-bottom) + 14px);
  }
}
</style>
