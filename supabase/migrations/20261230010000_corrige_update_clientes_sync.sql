-- Corrige as funções de sincronização: a API do Supabase recusa UPDATE sem WHERE (extensão
-- safeupdate), mesmo em tabela de uma linha só. Única mudança: "where id" nos UPDATEs de clientes_sync.
-- As permissões não mudam (create or replace mantém os grants).

-- Edge Function: pede para começar uma sincronização.
-- Recusa se já há uma em andamento (há menos de 2 min) ou, no pedido manual,
-- se a última terminou há menos de 5 min.
create or replace function public.clientes_iniciar_sync(p_manual boolean)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  s public.clientes_sync;
begin
  select * into s from public.clientes_sync for update;
  if s.iniciado_em > now() - interval '2 minutes' then
    return false;
  end if;
  if p_manual and s.atualizado_em > now() - interval '5 minutes' then
    return false;
  end if;
  update public.clientes_sync set iniciado_em = now() where id;
  return true;
end
$$;

-- Edge Function: troca a lista inteira de uma vez (numa transação só).
-- p_clientes: [[id, razao, fantasia, cidade, uf], ...]
create or replace function public.clientes_substituir(p_clientes jsonb)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_total integer;
begin
  if p_clientes is null or jsonb_typeof(p_clientes) <> 'array' or jsonb_array_length(p_clientes) = 0 then
    raise exception 'Lista de clientes vazia: nada foi alterado.' using errcode = '22023';
  end if;

  delete from public.clientes where true;
  insert into public.clientes (id, razao, fantasia, cidade, uf)
  select (e ->> 0)::bigint, e ->> 1, coalesce(e ->> 2, ''), coalesce(e ->> 3, ''), coalesce(e ->> 4, '')
    from jsonb_array_elements(p_clientes) e
  on conflict (id) do nothing;
  get diagnostics v_total = row_count;

  update public.clientes_sync
     set atualizado_em = now(), total = v_total, iniciado_em = null,
         ultimo_erro = null, ultimo_erro_em = null
   where id;
  return v_total;
end
$$;

-- Edge Function: registra uma falha de sincronização (a lista anterior continua valendo).
create or replace function public.clientes_sync_falhou(p_erro text)
returns void
language sql security definer set search_path = ''
as $$
  update public.clientes_sync
     set iniciado_em = null, ultimo_erro = left(p_erro, 500), ultimo_erro_em = now()
   where id;
$$;
