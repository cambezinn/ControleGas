import { defineStore, acceptHMRUpdate } from 'pinia'
import { conexaoTemporaria, supabase } from '@/lib/supabase'
import { apagarRascunhos } from '@/utils/rascunhos'

/*
 * Login pelo Supabase Auth. A pessoa digita só o login ("carlos"); por baixo o Supabase usa
 * um e-mail interno "carlos@controlegas.invalid" (domínio reservado, nunca recebe e-mail).
 * O perfil (nome, papel, ativo) vem da tabela public.perfis.
 */
const DOMINIO_LOGIN = 'controlegas.invalid'
export const normalizeLogin = (login) => String(login || '').trim().toLowerCase()
export const LOGIN_REGEX = /^[a-z0-9._-]{2,40}$/
export const SENHA_MIN = 6

const TEMPO_MS = 10_000
export const SESSAO_EXPIRADA = 'Sua sessão expirou. Entre novamente para continuar.'
const ACESSO_ENCERRADO = 'Seu acesso foi encerrado. Procure o administrador.'

const ehFalhaDeRede = (e) => e?.name === 'AuthRetryableFetchError' || !(e?.code || e?.status)

/** Mensagem para uma senha recusada. */
function erroDeSenha(error, invalida) {
  if (error.code === 'user_banned') return 'Este usuário está inativo. Procure o administrador.'
  if (error.code === 'invalid_credentials' || error.status === 400) return invalida
  if (error.status === 429) return 'Muitas tentativas. Aguarde alguns minutos e tente novamente.'
  if (ehFalhaDeRede(error)) return 'Sem conexão com o servidor. Verifique a internet e tente novamente.'
  return ''
}

function comLimite(promessa) {
  let timer
  const limite = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error('Tempo esgotado.')), TEMPO_MS)))
  return Promise.race([promessa, limite]).finally(() => clearTimeout(timer))
}

let pronto = null // promessa que o roteador espera; só resolve quando dá para saber quem está logado
let liberar = null

export const useAuthStore = defineStore('auth', {
  state: () => ({
    perfil: null, // { id, nome, login, papel, ativo, oculto }
    estado: 'carregando', // carregando | semConexao | pronto
    aviso: '', // por que voltou para o login (sessão expirada, acesso encerrado)
  }),

  getters: {
    // Formato que o resto do app já usa (auth.user.name / auth.user.id).
    user: (s) => (s.perfil ? { id: s.perfil.id, name: s.perfil.nome, login: s.perfil.login, papel: s.perfil.papel } : null),
    isAuthenticated: (s) => Boolean(s.perfil),
    papel: (s) => s.perfil?.papel ?? null,
    isAdmin: (s) => s.perfil?.papel === 'admin' || s.perfil?.papel === 'suporte',
    isSuporte: (s) => s.perfil?.papel === 'suporte',
  },

  actions: {
    /** Restaura a sessão salva. O roteador espera isto antes de decidir a rota. */
    init() {
      if (!pronto) {
        pronto = new Promise((resolve) => (liberar = resolve))
        supabase.auth.onAuthStateChange((event) => {
          if (event !== 'SIGNED_OUT' || !this.perfil) return
          this.aviso = SESSAO_EXPIRADA // as saídas pedidas pelo app já deixaram perfil = null
          this.perfil = null
        })
        this.conectar()
      }
      return pronto
    },

    /** Tenta restaurar a sessão. Sem conexão, fica em "semConexao" até tentar de novo (App.vue). */
    async conectar() {
      this.estado = 'carregando'
      // Se havia sessão salva e ela não vale mais, o Supabase a apaga sem avisar.
      const haviaSessao = Boolean(localStorage.getItem(supabase.auth.storageKey))
      try {
        const { data, error } = await comLimite(supabase.auth.getSession())
        if (error && ehFalhaDeRede(error)) throw error
        if (!data.session && haviaSessao) this.aviso = SESSAO_EXPIRADA
        if (data.session) {
          this.perfil = await this.buscarPerfil(data.session.user.id)
          if (!this.perfil) await this.encerrar(ACESSO_ENCERRADO, { descartar: true })
        }
      } catch (e) {
        console.error('Sessão:', e)
        if (!/^PGRST30/.test(e?.code ?? '')) {
          this.estado = 'semConexao'
          return
        }
        await this.encerrar(SESSAO_EXPIRADA)
      }
      this.estado = 'pronto'
      liberar()
    },

    /** Perfil do usuário, ou null se estiver inativo (o banco não mostra nem o próprio perfil). */
    async buscarPerfil(id) {
      const { data, error } = await comLimite(
        supabase.from('perfis').select('id, nome, login, papel, ativo, oculto').eq('id', id).retry(false).maybeSingle(),
      )
      if (error) throw error
      return data?.ativo ? data : null
    },

    /** Uma consulta veio vazia ou foi recusada: confere se não é porque o usuário foi inativado. */
    async conferirAcesso() {
      const id = this.perfil?.id
      if (!id) return
      try {
        if (!(await this.buscarPerfil(id)) && this.perfil?.id === id) await this.encerrar(ACESSO_ENCERRADO, { descartar: true })
      } catch (e) {
        console.error(e) // sem conexão para conferir: segue como está
      }
    },

    async login(login, password) {
      const l = normalizeLogin(login)
      if (!LOGIN_REGEX.test(l)) return { ok: false, error: 'Usuário ou senha inválidos.' }

      const { data, error } = await supabase.auth.signInWithPassword({ email: `${l}@${DOMINIO_LOGIN}`, password })
      if (error) {
        return { ok: false, error: erroDeSenha(error, 'Usuário ou senha inválidos.') || 'Não foi possível entrar. Tente novamente.' }
      }

      try {
        const perfil = await this.buscarPerfil(data.user.id)
        if (!perfil) {
          await this.encerrar('')
          return { ok: false, error: 'Este usuário está inativo. Procure o administrador.' }
        }
        apagarRascunhos(perfil.id) // o que outra pessoa deixou preenchido neste aparelho não fica
        this.perfil = perfil
        this.aviso = ''
      } catch (e) {
        console.error(e)
        await this.encerrar('')
        return { ok: false, error: 'Não foi possível carregar seu perfil. Tente novamente.' }
      }
      return { ok: true }
    },

    /** Saída pedida pela pessoa: não deixa nada dela no aparelho. */
    async logout() {
      await this.encerrar('', { descartar: true })
    },

    /** Encerra a sessão neste aparelho, mesmo sem internet. descartar: apaga também o que estava sendo preenchido. */
    async encerrar(aviso, { descartar = false } = {}) {
      this.aviso = aviso
      this.perfil = null
      if (descartar) apagarRascunhos()
      // "local" apaga a sessão do aparelho antes de avisar o servidor: funciona sem internet.
      await supabase.auth.signOut({ scope: 'local' }).catch((e) => console.error(e))
    },

    /**
     * Confere a senha de quem está usando e executa fn com uma conexão recém-autenticada: é nela que o
     * banco vê que a senha foi digitada agora. Lança erro com a mensagem para a tela.
     */
    async comSenha(password, fn) {
      const conexao = conexaoTemporaria()
      let r
      try {
        r = await comLimite(conexao.auth.signInWithPassword({ email: `${this.perfil.login}@${DOMINIO_LOGIN}`, password }))
      } catch (e) {
        r = { error: e }
      }
      if (r.error) throw new Error(erroDeSenha(r.error, 'Senha incorreta.') || 'Não foi possível conferir a senha. Tente novamente.')
      try {
        return await fn(conexao)
      } finally {
        conexao.auth.signOut({ scope: 'local' }).catch((e) => console.error(e))
      }
    },

    /** Troca a senha do próprio usuário. */
    async trocarMinhaSenha(nova) {
      const { error } = await supabase.auth.updateUser({ password: nova })
      if (!error) return { ok: true }
      if (error.code === 'same_password') return { ok: false, error: 'A nova senha precisa ser diferente da atual.' }
      if (error.code === 'weak_password') return { ok: false, error: 'Senha fraca demais. Escolha outra.' }
      if (ehFalhaDeRede(error)) return { ok: false, error: 'Sem conexão com o servidor. Verifique a internet e tente novamente.' }
      return { ok: false, error: 'Não foi possível trocar a senha. Tente novamente.' }
    },
  },
})

if (import.meta.hot) import.meta.hot.accept(acceptHMRUpdate(useAuthStore, import.meta.hot))
