<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useUsersStore, normalizeLogin, PAPEIS } from '@/stores/users'
import { useAuthStore, LOGIN_REGEX, SENHA_MIN } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { useClientesStore } from '@/stores/clientes'
import { formatDateTime, formatThousands } from '@/utils/format'
import AppIcon from '@/components/AppIcon.vue'
import BackupPanel from '@/components/BackupPanel.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'

const users = useUsersStore()
const auth = useAuthStore()
const ui = useUiStore()
const clientes = useClientesStore()

onMounted(() => {
  if (auth.isAdmin) users.carregar()
})

// ---------------------------------------------------------------------------
// Permissões (as mesmas regras da Edge Function admin-usuarios; lá é que valem de verdade)
// ---------------------------------------------------------------------------
const papeisAtribuiveis = computed(() =>
  auth.isSuporte ? ['admin', 'operador'] : auth.papel === 'admin' ? ['operador'] : [],
)
const podeGerenciar = (u) =>
  u.id !== auth.user?.id && u.papel !== 'suporte' && papeisAtribuiveis.value.includes(u.papel)

// ---------------------------------------------------------------------------
// Formulário: novo usuário / editar usuário / redefinir senha
// ---------------------------------------------------------------------------
const modo = ref(null) // 'novo' | 'editar' | 'senha' | null
const alvo = ref(null) // usuário sendo editado
const salvando = ref(false)
const form = reactive({ name: '', login: '', password: '', password2: '', papel: 'operador' })
const errors = reactive({ name: '', login: '', password: '', password2: '', geral: '' })

function limpar() {
  Object.assign(form, { name: '', login: '', password: '', password2: '', papel: papeisAtribuiveis.value.at(-1) ?? 'operador' })
  Object.keys(errors).forEach((k) => (errors[k] = ''))
}

function abrirNovo() {
  limpar()
  alvo.value = null
  modo.value = 'novo'
}

function abrirEditar(u) {
  limpar()
  Object.assign(form, { name: u.name, login: u.login, papel: u.papel })
  alvo.value = u
  modo.value = 'editar'
}

function abrirSenha(u) {
  limpar()
  alvo.value = u
  modo.value = 'senha'
}

function fechar() {
  modo.value = null
  alvo.value = null
  limpar()
}

const tituloForm = computed(
  () => ({ novo: 'Novo usuário', editar: `Editar ${alvo.value?.name ?? ''}`, senha: `Nova senha de ${alvo.value?.name ?? ''}` })[modo.value],
)

function validarSenhas() {
  errors.password = form.password.length >= SENHA_MIN ? '' : `A senha deve ter ao menos ${SENHA_MIN} caracteres.`
  errors.password2 = errors.password || form.password === form.password2 ? '' : 'As senhas não conferem.'
  return !errors.password && !errors.password2
}

function validar() {
  errors.geral = ''
  if (modo.value === 'senha') return validarSenhas()
  const login = normalizeLogin(form.login)
  errors.name = form.name.trim() ? '' : 'Informe o nome.'
  if (!login) errors.login = 'Informe o login.'
  else if (!LOGIN_REGEX.test(login)) errors.login = 'Use de 2 a 40 letras minúsculas, números, ponto, hífen ou _ (sem espaços).'
  else if (users.loginExists(login, alvo.value?.id)) errors.login = 'Este login já está em uso.'
  else errors.login = ''
  const senhaOk = modo.value === 'novo' ? validarSenhas() : true
  return !errors.name && !errors.login && senhaOk
}

async function salvar() {
  if (salvando.value || !validar()) return
  salvando.value = true
  try {
    if (modo.value === 'novo') {
      const u = await users.create({ name: form.name, login: form.login, password: form.password, papel: form.papel })
      ui.notify(`Usuário ${u.login} criado.`)
    } else if (modo.value === 'editar') {
      const u = await users.update(alvo.value.id, { name: form.name, login: form.login, papel: form.papel })
      ui.notify(`Usuário ${u.login} atualizado.`)
    } else {
      await users.resetPassword(alvo.value.id, form.password)
      ui.notify(`Senha de ${alvo.value.login} redefinida.`)
    }
    fechar()
  } catch (e) {
    errors.geral = e.message
  } finally {
    salvando.value = false
  }
}

// ---------------------------------------------------------------------------
// Inativar / reativar
// ---------------------------------------------------------------------------
const toDeactivate = ref(null)
const alterando = ref(null) // id do usuário sendo inativado ou reativado

function inativar() {
  const u = toDeactivate.value
  toDeactivate.value = null
  return mudarAtivo(u, false)
}

async function mudarAtivo(u, ativo) {
  if (!u || alterando.value) return
  alterando.value = u.id
  try {
    await users.setActive(u.id, ativo)
    ui.notify(`Usuário ${u.login} ${ativo ? 'reativado' : 'inativado'}.`)
  } catch (e) {
    ui.notify(e.message, 'error')
  } finally {
    alterando.value = null
  }
}

// ---------------------------------------------------------------------------
// Minha conta: trocar a própria senha
// ---------------------------------------------------------------------------
const minhaSenha = reactive({ aberto: false, nova: '', confirma: '', erro: '', salvando: false })

async function trocarMinhaSenha() {
  if (minhaSenha.salvando) return
  minhaSenha.erro =
    minhaSenha.nova.length < SENHA_MIN
      ? `A senha deve ter ao menos ${SENHA_MIN} caracteres.`
      : minhaSenha.nova !== minhaSenha.confirma
        ? 'As senhas não conferem.'
        : ''
  if (minhaSenha.erro) return
  minhaSenha.salvando = true
  const r = await auth.trocarMinhaSenha(minhaSenha.nova)
  minhaSenha.salvando = false
  if (!r.ok) {
    minhaSenha.erro = r.error
    return
  }
  Object.assign(minhaSenha, { aberto: false, nova: '', confirma: '', erro: '' })
  ui.notify('Sua senha foi alterada.')
}

// ---------------------------------------------------------------------------
// Clientes da ProntoSoft
// ---------------------------------------------------------------------------
async function atualizarClientes() {
  const resultado = await clientes.atualizar({ forcar: true })
  if (resultado === 'sincronizada') {
    ui.notify(`Lista de clientes atualizada: ${formatThousands(clientes.total)} clientes.`)
  } else if (resultado === 'recente') {
    ui.notify('A lista foi atualizada há menos de 5 minutos ou já está sendo atualizada. Aguarde para buscar de novo.')
  } else if (clientes.erro) {
    ui.notify('Não foi possível atualizar a lista de clientes.', 'error') // o motivo aparece abaixo do título
  }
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
        <p>{{ auth.isAdmin ? 'Sua conta, usuários, integração com a ProntoSoft e backup.' : 'Sua conta e integração com a ProntoSoft.' }}</p>
      </div>
    </header>

    <!-- ===== Minha conta ===== -->
    <div class="section-head">
      <div>
        <h2><AppIcon name="user" /> Minha conta</h2>
      </div>
    </div>
    <div class="card conta">
      <div class="conta-info">
        <span class="avatar">{{ initials(auth.user?.name || '?') }}</span>
        <div class="info">
          <strong>{{ auth.user?.name }}</strong>
          <span class="muted">@{{ auth.user?.login }} · {{ PAPEIS[auth.papel] }}</span>
        </div>
        <button v-if="!minhaSenha.aberto" type="button" class="btn btn-sm btn-outline" @click="minhaSenha.aberto = true">
          <AppIcon name="lock" /><span>Trocar minha senha</span>
        </button>
      </div>

      <form v-if="minhaSenha.aberto" class="minha-senha" novalidate @submit.prevent="trocarMinhaSenha">
        <div v-if="minhaSenha.erro" class="alert alert-error" role="alert">{{ minhaSenha.erro }}</div>
        <div class="form-grid form-grid-2">
          <div class="field">
            <label for="ms-nova">Nova senha</label>
            <input id="ms-nova" v-model="minhaSenha.nova" class="input" type="password" autocomplete="new-password" />
          </div>
          <div class="field">
            <label for="ms-conf">Repita a nova senha</label>
            <input id="ms-conf" v-model="minhaSenha.confirma" class="input" type="password" autocomplete="new-password" />
          </div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-ghost" @click="Object.assign(minhaSenha, { aberto: false, nova: '', confirma: '', erro: '' })">
            Cancelar
          </button>
          <button type="submit" class="btn btn-primary" :disabled="minhaSenha.salvando">
            <AppIcon name="save" /><span>{{ minhaSenha.salvando ? 'Salvando…' : 'Salvar senha' }}</span>
          </button>
        </div>
      </form>
    </div>

    <!-- ===== Usuários (admin e suporte) ===== -->
    <template v-if="auth.isAdmin">
      <div class="section-head section-gap">
        <div>
          <h2><AppIcon name="users" /> Usuários</h2>
          <p class="muted">
            <template v-if="users.carregando && !users.items.length">Carregando…</template>
            <template v-else-if="users.items.length">
              {{ users.activeCount }} {{ users.activeCount === 1 ? 'ativo' : 'ativos' }} de {{ users.items.length }}
              {{ users.items.length === 1 ? 'cadastrado' : 'cadastrados' }}.
            </template>
          </p>
        </div>
        <button v-if="!modo" type="button" class="btn btn-primary" @click="abrirNovo">
          <AppIcon name="plus" />
          <span>Novo usuário</span>
        </button>
      </div>

      <div v-if="users.erro" class="alert alert-error" role="alert">
        {{ users.erro }}
        <button type="button" class="btn btn-sm btn-ghost" @click="users.carregar()">Tentar novamente</button>
      </div>

      <Transition name="slide">
        <form v-if="modo" class="card new-user" novalidate @submit.prevent="salvar">
          <div class="new-user-head">
            <h2>{{ tituloForm }}</h2>
            <button type="button" class="icon-btn" aria-label="Fechar" @click="fechar">
              <AppIcon name="x" />
            </button>
          </div>

          <div v-if="errors.geral" class="alert alert-error" role="alert">{{ errors.geral }}</div>

          <div class="form-grid">
            <template v-if="modo !== 'senha'">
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
              <div v-if="papeisAtribuiveis.length > 1" class="field">
                <label for="u-papel">Papel</label>
                <select id="u-papel" v-model="form.papel" class="input">
                  <option v-for="p in papeisAtribuiveis" :key="p" :value="p">{{ PAPEIS[p] }}</option>
                </select>
              </div>
            </template>

            <template v-if="modo !== 'editar'">
              <div class="field">
                <label for="u-pass">{{ modo === 'senha' ? 'Nova senha' : 'Senha' }}</label>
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
              <div class="field">
                <label for="u-pass2">Repita a senha</label>
                <input
                  id="u-pass2"
                  v-model="form.password2"
                  class="input"
                  :class="{ 'has-error': errors.password2 }"
                  type="password"
                  autocomplete="new-password"
                />
                <span v-if="errors.password2" class="field-error">{{ errors.password2 }}</span>
              </div>
            </template>
          </div>

          <p v-if="modo === 'novo' && papeisAtribuiveis.length === 1" class="muted nota">
            O usuário será criado como <strong>operador</strong>: registra retiradas e devoluções, mas não gerencia usuários nem exclui operações.
          </p>

          <div class="form-actions">
            <button type="button" class="btn btn-ghost" @click="fechar">Cancelar</button>
            <button type="submit" class="btn btn-primary" :disabled="salvando">
              <AppIcon name="save" />
              <span>{{ salvando ? 'Salvando…' : modo === 'novo' ? 'Criar usuário' : 'Salvar' }}</span>
            </button>
          </div>
        </form>
      </Transition>

      <ul v-if="users.items.length" class="card user-list">
        <li v-for="u in users.sorted" :key="u.id" class="user" :class="{ inactive: !u.active }">
          <span class="avatar">{{ initials(u.name) }}</span>
          <div class="info">
            <strong>
              {{ u.name }}
              <span v-if="u.id === auth.user?.id" class="you">você</span>
            </strong>
            <span class="muted">@{{ u.login }} · {{ PAPEIS[u.papel] }}<template v-if="u.oculto"> · oculto</template></span>
          </div>
          <span class="badge" :class="u.active ? 'badge-ativo' : 'badge-inativo'">
            {{ u.active ? 'Ativo' : 'Inativo' }}
          </span>
          <div class="user-action">
            <template v-if="podeGerenciar(u)">
              <button type="button" class="btn btn-sm btn-ghost" title="Editar" @click="abrirEditar(u)">
                <AppIcon name="edit" /><span>Editar</span>
              </button>
              <button type="button" class="btn btn-sm btn-ghost" title="Redefinir senha" @click="abrirSenha(u)">
                <AppIcon name="lock" /><span>Senha</span>
              </button>
              <button v-if="u.active" type="button" class="btn btn-sm btn-danger-outline" :disabled="Boolean(alterando)" @click="toDeactivate = u">
                <AppIcon name="ban" /><span>{{ alterando === u.id ? 'Inativando…' : 'Inativar' }}</span>
              </button>
              <button v-else type="button" class="btn btn-sm btn-outline" :disabled="Boolean(alterando)" @click="mudarAtivo(u, true)">
                <AppIcon name="restore" /><span>{{ alterando === u.id ? 'Reativando…' : 'Reativar' }}</span>
              </button>
            </template>
          </div>
        </li>
      </ul>
    </template>

    <div class="section-head section-gap section-clientes">
      <div>
        <h2><AppIcon name="users" /> Clientes da ProntoSoft</h2>
        <p v-if="clientes.total" class="muted">
          {{ formatThousands(clientes.total) }} clientes para sugestão · lista de {{ formatDateTime(clientes.atualizadoEm) }}
        </p>
        <p v-else class="muted">Lista ainda não baixada.</p>
        <p v-if="clientes.erro" class="erro-clientes" role="alert">{{ clientes.erro }}</p>
      </div>
      <button
        type="button"
        class="btn btn-outline"
        :disabled="clientes.carregando"
        @click="atualizarClientes"
      >
        <AppIcon name="restore" />
        <span>{{ clientes.carregando ? 'Atualizando…' : 'Atualizar clientes' }}</span>
      </button>
    </div>

    <template v-if="auth.isAdmin">
      <div class="section-head section-gap">
        <h2><AppIcon name="save" /> Backup</h2>
      </div>
      <BackupPanel />
    </template>

    <ConfirmDialog
      v-if="toDeactivate"
      title="Inativar usuário?"
      :message="`${toDeactivate.name} (@${toDeactivate.login}) não conseguirá mais entrar no app. Você pode reativá-lo depois.`"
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
  grid-template-columns: auto 1fr auto auto;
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
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}

/* ---------- Minha conta ---------- */
.conta {
  padding: 16px 20px;
}

.conta-info {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 14px;
}

.minha-senha {
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid var(--border);
}

.form-grid-2 {
  grid-template-columns: 1fr 1fr;
}

.nota {
  margin: 14px 0 0;
  font-size: 0.86rem;
}

.alert {
  margin-bottom: 14px;
}

/* ---------- Celular ---------- */
@media (max-width: 767px) {
  .new-user {
    padding: 16px;
  }

  .form-grid,
  .form-grid-2 {
    grid-template-columns: 1fr;
  }

  .conta {
    padding: 14px 16px;
  }

  .conta-info {
    grid-template-columns: auto 1fr;
  }

  .conta-info .btn {
    grid-column: 1 / -1;
  }

  .form-actions .btn {
    flex: 1;
  }
}

/* Celular e tablet: os botões vão para baixo do nome (ao lado do menu não cabem na mesma linha). */
@media (max-width: 1023px) {
  .user {
    grid-template-columns: auto 1fr auto;
    grid-template-areas:
      'avatar info badge'
      'avatar action action';
    gap: 6px 12px;
    padding: 14px 16px;
  }

  .user .avatar {
    grid-area: avatar;
    align-self: start;
  }

  .user .info {
    grid-area: info;
  }

  .user .badge {
    grid-area: badge;
    align-self: start;
  }

  .user-action {
    grid-area: action;
    justify-content: flex-start;
  }
}
</style>
