<script setup>
import { reactive, ref } from 'vue'
import { useUsersStore, normalizeLogin } from '@/stores/users'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { useClientesStore } from '@/stores/clientes'
import { formatDateTime } from '@/utils/format'
import AppIcon from '@/components/AppIcon.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'

const users = useUsersStore()
const auth = useAuthStore()
const ui = useUiStore()
const clientes = useClientesStore()
const milhar = (n) => n.toLocaleString('pt-BR')

async function atualizarClientes() {
  const ok = await clientes.atualizar({ forcar: true })
  if (ok) ui.notify(`Lista de clientes atualizada: ${milhar(clientes.total)} clientes.`)
  else ui.notify(`Não foi possível atualizar: ${clientes.erro}`, 'error')
}

const showForm = ref(false)
const form = reactive({ name: '', login: '', password: '' })
const errors = reactive({ name: '', login: '', password: '' })
const toDeactivate = ref(null)

function resetForm() {
  form.name = form.login = form.password = ''
  errors.name = errors.login = errors.password = ''
}

function abrirForm() {
  resetForm()
  showForm.value = true
}

function fecharForm() {
  resetForm()
  showForm.value = false
}

function validate() {
  const login = normalizeLogin(form.login)
  errors.name = form.name.trim() ? '' : 'Informe o nome.'
  if (!login) errors.login = 'Informe o login.'
  else if (!/^[a-z0-9._-]+$/.test(login)) errors.login = 'Use apenas letras, números, ponto, hífen ou _ (sem espaços).'
  else if (users.loginExists(login)) errors.login = 'Este login já está em uso.'
  else errors.login = ''
  errors.password = form.password.length >= 4 ? '' : 'A senha deve ter ao menos 4 caracteres.'
  return !errors.name && !errors.login && !errors.password
}

function criar() {
  if (!validate()) return
  const u = users.create({ ...form })
  ui.notify(`Usuário ${u.login} criado.`)
  fecharForm()
}

function pedirInativar(u) {
  toDeactivate.value = u
}

function inativar() {
  users.setActive(toDeactivate.value.id, false)
  ui.notify(`Usuário ${toDeactivate.value.login} inativado.`)
  toDeactivate.value = null
}

function reativar(u) {
  users.setActive(u.id, true)
  ui.notify(`Usuário ${u.login} reativado.`)
}

const initials = (name) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase()
</script>

<template>
  <div class="page">
    <header class="page-header">
      <div>
        <h1>Configurações</h1>
        <p>Gerencie quem tem acesso ao painel.</p>
      </div>
    </header>

    <div class="section-head">
      <div>
        <h2><AppIcon name="users" /> Usuários</h2>
        <p class="muted">{{ users.activeCount }} ativos de {{ users.items.length }} cadastrados.</p>
      </div>
      <button v-if="!showForm" type="button" class="btn btn-primary" @click="abrirForm">
        <AppIcon name="plus" />
        <span>Novo usuário</span>
      </button>
    </div>

    <Transition name="slide">
      <form v-if="showForm" class="card new-user" novalidate @submit.prevent="criar">
        <div class="new-user-head">
          <h2>Novo usuário</h2>
          <button type="button" class="icon-btn" aria-label="Fechar" @click="fecharForm">
            <AppIcon name="x" />
          </button>
        </div>

        <div class="form-grid">
          <div class="field">
            <label for="u-name">Nome</label>
            <input id="u-name" v-model="form.name" class="input" :class="{ 'has-error': errors.name }" type="text" autocomplete="off" />
            <span v-if="errors.name" class="field-error">{{ errors.name }}</span>
          </div>
          <div class="field">
            <label for="u-login">Login</label>
            <input
              id="u-login"
              v-model="form.login"
              class="input"
              :class="{ 'has-error': errors.login }"
              type="text"
              autocomplete="off"
              autocapitalize="none"
              spellcheck="false"
            />
            <span v-if="errors.login" class="field-error">{{ errors.login }}</span>
          </div>
          <div class="field">
            <label for="u-pass">Senha</label>
            <input
              id="u-pass"
              v-model="form.password"
              class="input"
              :class="{ 'has-error': errors.password }"
              type="password"
              autocomplete="new-password"
            />
            <span v-if="errors.password" class="field-error">{{ errors.password }}</span>
          </div>
        </div>

        <div class="form-actions">
          <button type="button" class="btn btn-ghost" @click="fecharForm">Cancelar</button>
          <button type="submit" class="btn btn-primary"><AppIcon name="save" /><span>Criar usuário</span></button>
        </div>
      </form>
    </Transition>

    <ul class="card user-list">
      <li v-for="u in users.sorted" :key="u.id" class="user" :class="{ inactive: !u.active }">
        <span class="avatar">{{ initials(u.name) }}</span>
        <div class="info">
          <strong>
            {{ u.name }}
            <span v-if="u.id === auth.user?.id" class="you">você</span>
          </strong>
          <span class="muted">@{{ u.login }}</span>
        </div>
        <span class="badge" :class="u.active ? 'badge-finalizado' : 'badge-inativo'">
          {{ u.active ? 'Ativo' : 'Inativo' }}
        </span>
        <div class="user-action">
          <button
            v-if="u.active"
            type="button"
            class="btn btn-sm btn-danger-outline"
            :disabled="u.id === auth.user?.id"
            :title="u.id === auth.user?.id ? 'Você não pode inativar o próprio usuário' : ''"
            @click="pedirInativar(u)"
          >
            <AppIcon name="ban" /><span>Inativar</span>
          </button>
          <button v-else type="button" class="btn btn-sm btn-outline" @click="reativar(u)">
            <AppIcon name="restore" /><span>Reativar</span>
          </button>
        </div>
      </li>
    </ul>

    <div class="section-head section-gap section-clientes">
      <div>
        <h2><AppIcon name="users" /> Clientes da ProntoSoft</h2>
        <p v-if="!clientes.configurado" class="muted">Integração com a ProntoSoft não configurada neste ambiente.</p>
        <p v-else-if="clientes.total" class="muted">
          {{ milhar(clientes.total) }} clientes para sugestão · lista de {{ formatDateTime(clientes.atualizadoEm) }}
        </p>
        <p v-else class="muted">Lista ainda não baixada.</p>
        <p v-if="clientes.erro" class="erro-clientes">{{ clientes.erro }}</p>
      </div>
      <button
        v-if="clientes.configurado"
        type="button"
        class="btn btn-outline"
        :disabled="clientes.carregando"
        @click="atualizarClientes"
      >
        <AppIcon name="restore" />
        <span>{{ clientes.carregando ? 'Atualizando…' : 'Atualizar clientes' }}</span>
      </button>
    </div>

    <ConfirmDialog
      v-if="toDeactivate"
      title="Inativar usuário?"
      :message="`${toDeactivate.name} (@${toDeactivate.login}) não conseguirá mais acessar o painel. Você pode reativá-lo depois.`"
      confirm-label="Inativar"
      variant="danger"
      @confirm="inativar"
      @cancel="toDeactivate = null"
    />
  </div>
</template>

<style scoped>
.page {
  max-width: 900px;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.section-head h2 {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 1.1rem;
}

.section-head h2 svg {
  width: 20px;
  height: 20px;
}

.section-head p {
  margin: 2px 0 0;
  font-size: 0.9rem;
}

.section-gap {
  margin-top: 32px;
}

.erro-clientes {
  color: var(--danger);
}

@media (max-width: 767px) {
  .section-clientes {
    flex-direction: column;
    align-items: stretch;
  }
}

/* ---------- Formulário ---------- */
.new-user {
  margin-bottom: 18px;
  padding: 20px 24px 22px;
  border-color: var(--navy-600);
  box-shadow: var(--shadow);
}

.new-user-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}

.new-user-head h2 {
  font-size: 1.1rem;
}

.icon-btn {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.icon-btn:hover {
  background: var(--navy-50);
  color: var(--navy-900);
}

.icon-btn svg {
  width: 20px;
  height: 20px;
}

.form-grid {
  display: grid;
  grid-template-columns: 1.4fr 1fr 1fr;
  gap: 16px;
  align-items: start;
}

.form-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 20px;
}

.slide-enter-active,
.slide-leave-active {
  transition: opacity 0.18s, transform 0.18s;
}

.slide-enter-from,
.slide-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

/* ---------- Lista ---------- */
.user-list {
  margin: 0;
  padding: 0;
  list-style: none;
  overflow: hidden;
}

.user {
  display: grid;
  grid-template-columns: auto 1fr auto 130px;
  align-items: center;
  gap: 14px;
  padding: 14px 20px;
  border-bottom: 1px solid var(--border);
}

.user:last-child {
  border-bottom: 0;
}

.avatar {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--navy-900);
  color: #fff;
  font-size: 0.82rem;
  font-weight: 700;
}

.inactive .avatar {
  background: #c9d1de;
}

.inactive .info strong {
  color: var(--text-muted);
}

.info {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.35;
}

.info strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.info .muted {
  font-size: 0.88rem;
}

.you {
  margin-left: 6px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--navy-100);
  color: var(--navy-800);
  font-size: 0.72rem;
  font-weight: 700;
  vertical-align: 2px;
}

.user-action {
  display: flex;
  justify-content: flex-end;
}

/* ---------- Celular ---------- */
@media (max-width: 767px) {
  .new-user {
    padding: 16px;
  }

  .form-grid {
    grid-template-columns: 1fr;
  }

  .form-actions .btn {
    flex: 1;
  }

  .user {
    grid-template-columns: auto 1fr auto;
    grid-template-areas:
      'avatar info badge'
      'avatar action action';
    gap: 6px 12px;
    padding: 14px 16px;
  }

  .avatar {
    grid-area: avatar;
    align-self: start;
  }

  .info {
    grid-area: info;
  }

  .badge {
    grid-area: badge;
    align-self: start;
  }

  .user-action {
    grid-area: action;
    justify-content: flex-start;
  }
}
</style>
