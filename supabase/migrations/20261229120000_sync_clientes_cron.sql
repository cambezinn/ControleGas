-- Sincronização diária dos clientes da ProntoSoft (Edge Function sync-clientes), às 6h de Brasília.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Token que prova à Edge Function que a chamada veio do cron. É gerado aqui mesmo e fica
-- só no Vault (criptografado): não passa pelo repositório nem precisa ser copiado para lugar nenhum.
select vault.create_secret(
  encode(extensions.gen_random_bytes(32), 'hex'),
  'sync_clientes_cron_token',
  'Cabeçalho x-cron-token que o pg_cron manda para a Edge Function sync-clientes'
)
where not exists (select 1 from vault.secrets where name = 'sync_clientes_cron_token');

-- Edge Function: confere o token recebido.
create function public.clientes_token_cron_ok(p_token text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from vault.decrypted_secrets
     where name = 'sync_clientes_cron_token' and decrypted_secret = p_token
  )
$$;
revoke execute on function public.clientes_token_cron_ok(text) from public, anon, authenticated;
grant execute on function public.clientes_token_cron_ok(text) to service_role;

-- O pg_cron usa UTC: 09:00 UTC = 6h de Brasília.
select cron.schedule(
  'sync-clientes',
  '0 9 * * *',
  $$
  select net.http_post(
    url     := 'https://hurkwviqzawfyjxamzzu.supabase.co/functions/v1/sync-clientes',
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'x-cron-token', (select decrypted_secret from vault.decrypted_secrets
                                   where name = 'sync_clientes_cron_token')
               ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 120000
  )
  $$
);
