// Gerencia usuários do app (precisa da chave de serviço, por isso não roda no navegador).
//
// POST { acao, ... } com o token do usuário logado (supabase.functions.invoke já manda).
//   criar          { nome, login, senha, papel }
//   atualizar      { id, nome?, login?, papel? }
//   ativar         { id, ativo }
//   redefinir_senha{ id, senha }
//
// Permissões:
//   suporte → cria/altera admins e operadores (não cria outro suporte).
//   admin   → cria/altera só operadores.
//   operador→ nada.
//   Ninguém inativa a si mesmo nem rebaixa o próprio papel; o suporte não é alterado por outros.
import {
  CORS,
  ErroApp,
  clienteAdmin,
  emailDoLogin,
  json,
  usuarioQueChamou,
  type Perfil,
} from '../_shared/comum.ts'

const LOGIN_OK = /^[a-z0-9._-]{2,40}$/
const SENHA_MIN = 6
const BANIDO = '876000h' // ~100 anos: login bloqueado enquanto inativo

type Papel = Perfil['papel']

function papeisQuePodeAtribuir(quem: Perfil): Papel[] {
  if (quem.papel === 'suporte') return ['admin', 'operador']
  if (quem.papel === 'admin') return ['operador']
  return []
}

/** Pode mexer neste usuário? (alterar dados, senha, ativar/inativar) */
function podeGerenciar(quem: Perfil, alvo: Perfil): boolean {
  if (quem.id === alvo.id) return true // os próprios dados (com limites abaixo)
  if (alvo.papel === 'suporte') return false
  return papeisQuePodeAtribuir(quem).includes(alvo.papel)
}

const normalizarLogin = (s: unknown) => String(s ?? '').trim().toLowerCase()
const texto = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim()

function validarLogin(login: string) {
  if (!LOGIN_OK.test(login)) {
    throw new ErroApp('Login inválido: use de 2 a 40 letras minúsculas, números, ponto, hífen ou _ (sem espaços).')
  }
}

function validarSenha(senha: unknown) {
  if (typeof senha !== 'string' || senha.length < SENHA_MIN) {
    throw new ErroApp(`A senha deve ter ao menos ${SENHA_MIN} caracteres.`)
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ erro: 'Método não permitido.' }, 405)

  try {
    const admin = clienteAdmin()
    const quem = await usuarioQueChamou(req, admin)
    const body = await req.json().catch(() => ({}))

    const buscarAlvo = async (id: unknown): Promise<Perfil> => {
      const { data } = await admin.from('perfis').select('*').eq('id', String(id ?? '')).maybeSingle()
      if (!data) throw new ErroApp('Usuário não encontrado.', 404)
      if (!podeGerenciar(quem, data as Perfil)) throw new ErroApp('Você não tem permissão para alterar este usuário.', 403)
      return data as Perfil
    }

    const loginEmUso = async (login: string, excetoId?: string) => {
      let q = admin.from('perfis').select('id').eq('login', login)
      if (excetoId) q = q.neq('id', excetoId)
      const { data } = await q.maybeSingle()
      return Boolean(data)
    }

    switch (body.acao) {
      case 'criar': {
        const papeis = papeisQuePodeAtribuir(quem)
        if (!papeis.length) throw new ErroApp('Você não tem permissão para criar usuários.', 403)
        const nome = texto(body.nome)
        const login = normalizarLogin(body.login)
        const papel = (body.papel ?? 'operador') as Papel
        if (!nome) throw new ErroApp('Informe o nome.')
        validarLogin(login)
        validarSenha(body.senha)
        if (!papeis.includes(papel)) throw new ErroApp('Você não pode criar usuários com esse papel.', 403)
        if (await loginEmUso(login)) throw new ErroApp('Este login já está em uso.', 409)

        const { data: criado, error } = await admin.auth.admin.createUser({
          email: emailDoLogin(login),
          password: body.senha,
          email_confirm: true,
          user_metadata: { nome, login },
        })
        if (error || !criado.user) {
          throw new ErroApp(error?.message?.includes('already') ? 'Este login já está em uso.' : 'Não foi possível criar o usuário.', 409)
        }
        const perfil = { id: criado.user.id, nome, login, papel, ativo: true, oculto: false }
        const { error: erroPerfil } = await admin.from('perfis').insert(perfil)
        if (erroPerfil) {
          await admin.auth.admin.deleteUser(criado.user.id) // desfaz para não sobrar conta sem perfil
          throw new Error(`Falha ao gravar perfil: ${erroPerfil.message}`)
        }
        return json({ usuario: perfil })
      }

      case 'atualizar': {
        const alvo = await buscarAlvo(body.id)
        const mudancas: Partial<Perfil> = {}

        if (body.nome !== undefined) {
          const nome = texto(body.nome)
          if (!nome) throw new ErroApp('Informe o nome.')
          mudancas.nome = nome
        }
        if (body.papel !== undefined && body.papel !== alvo.papel) {
          if (alvo.id === quem.id) throw new ErroApp('Você não pode alterar o próprio papel.', 403)
          if (!papeisQuePodeAtribuir(quem).includes(body.papel)) throw new ErroApp('Você não pode atribuir esse papel.', 403)
          mudancas.papel = body.papel
        }
        if (body.login !== undefined) {
          const login = normalizarLogin(body.login)
          if (login !== alvo.login) {
            validarLogin(login)
            if (await loginEmUso(login, alvo.id)) throw new ErroApp('Este login já está em uso.', 409)
            const { error } = await admin.auth.admin.updateUserById(alvo.id, {
              email: emailDoLogin(login),
              email_confirm: true,
            })
            if (error) throw new Error(`Falha ao trocar login: ${error.message}`)
            mudancas.login = login
          }
        }
        if (!Object.keys(mudancas).length) return json({ usuario: alvo })

        const { data, error } = await admin.from('perfis').update(mudancas).eq('id', alvo.id).select().single()
        if (error) throw new Error(`Falha ao atualizar perfil: ${error.message}`)
        return json({ usuario: data })
      }

      case 'ativar': {
        const alvo = await buscarAlvo(body.id)
        const ativo = Boolean(body.ativo)
        if (alvo.id === quem.id && !ativo) throw new ErroApp('Você não pode inativar o próprio usuário.', 403)

        const { error } = await admin.auth.admin.updateUserById(alvo.id, { ban_duration: ativo ? 'none' : BANIDO })
        if (error) throw new Error(`Falha ao ${ativo ? 'liberar' : 'bloquear'} login: ${error.message}`)
        const { data, error: e2 } = await admin.from('perfis').update({ ativo }).eq('id', alvo.id).select().single()
        if (e2) throw new Error(`Falha ao atualizar perfil: ${e2.message}`)
        return json({ usuario: data })
      }

      case 'redefinir_senha': {
        const alvo = await buscarAlvo(body.id)
        validarSenha(body.senha)
        const { error } = await admin.auth.admin.updateUserById(alvo.id, { password: body.senha })
        if (error) throw new ErroApp(error.message.includes('weak') ? 'Senha fraca demais.' : 'Não foi possível trocar a senha.')
        return json({ ok: true })
      }

      default:
        throw new ErroApp('Ação desconhecida.')
    }
  } catch (e) {
    if (e instanceof ErroApp) return json({ erro: e.message }, e.status)
    console.error(e)
    return json({ erro: 'Erro interno. Tente novamente.' }, 500)
  }
})
