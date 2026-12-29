// Utilidades compartilhadas pelas Edge Functions do ControleGas.
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

export const DOMINIO_LOGIN = 'controlegas.invalid'
export const emailDoLogin = (login: string) => `${login}@${DOMINIO_LOGIN}`

export function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  })
}

/** Erro com mensagem para mostrar ao usuário. */
export class ErroApp extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

/** Cliente com a chave de serviço: ignora o RLS. Só dentro das funções. */
export function clienteAdmin(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL')!
  const chave = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!chave) throw new Error('SUPABASE_SERVICE_ROLE_KEY ausente no ambiente da função.')
  return createClient(url, chave, { auth: { persistSession: false, autoRefreshToken: false } })
}

export type Perfil = {
  id: string
  nome: string
  login: string
  papel: 'suporte' | 'admin' | 'operador'
  ativo: boolean
  oculto: boolean
}

/** Confere o token do usuário que chamou e devolve o perfil dele (ativo), ou lança 401/403. */
export async function usuarioQueChamou(req: Request, admin: SupabaseClient): Promise<Perfil> {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!token) throw new ErroApp('Faça login novamente.', 401)
  const { data, error } = await admin.auth.getUser(token)
  if (error || !data.user) throw new ErroApp('Sessão expirada. Faça login novamente.', 401)
  const { data: perfil } = await admin.from('perfis').select('*').eq('id', data.user.id).maybeSingle()
  if (!perfil || !perfil.ativo) throw new ErroApp('Usuário sem acesso.', 403)
  return perfil as Perfil
}
