import { createClient } from '@supabase/supabase-js'

// Conexão com o Supabase. A chave "publishable" é pública por natureza: o que protege os dados
// são o login e as regras (RLS) do banco. A chave "secret" nunca entra no frontend.
const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

if (!url || !key) {
  console.error('Supabase não configurado: defina VITE_SUPABASE_URL e VITE_SUPABASE_PUBLISHABLE_KEY em frontend/.env.local')
}

export const supabase = createClient(url, key, {
  auth: { persistSession: true, autoRefreshToken: true },
})

/** Conexão à parte, só na memória: serve para conferir a senha sem mexer na sessão de quem está usando o app. */
export const conexaoTemporaria = () =>
  createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'controlegas-confirmacao' },
  })
