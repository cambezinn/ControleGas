-- =============================================================================
-- ControleGas · esquema inicial
--
-- Regras gerais:
--   * O app só LÊ tabelas diretamente (select, protegido por RLS).
--   * Toda escrita passa por funções (RPC) "security definer", que validam o usuário
--     e as regras de negócio. Assim as regras valem mesmo se alguém burlar o app.
--   * Nada é liberado automaticamente: cada permissão (grant) está escrita aqui.
-- =============================================================================

-- Funções novas não ficam executáveis por qualquer um por padrão.
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Perfis (complemento do usuário do Supabase Auth)
-- -----------------------------------------------------------------------------
create type public.papel as enum ('suporte', 'admin', 'operador');

create table public.perfis (
  id         uuid primary key references auth.users (id) on delete cascade,
  nome       text not null check (length(trim(nome)) > 0),
  login      text not null unique check (login ~ '^[a-z0-9._-]+$'),
  papel      public.papel not null default 'operador',
  ativo      boolean not null default true,
  oculto     boolean not null default false, -- suporte: não aparece na lista de Configurações
  criado_em  timestamptz not null default now()
);
comment on table public.perfis is 'Usuários do app. Criados/alterados só pela Edge Function admin-usuarios.';

-- Papel do usuário logado, se estiver ativo (null = sem acesso).
-- security definer: lê perfis sem passar pelo RLS (evita recursão nas políticas).
create function public.meu_papel()
returns public.papel
language sql stable security definer set search_path = ''
as $$
  select p.papel from public.perfis p where p.id = auth.uid() and p.ativo
$$;

-- Uso interno: devolve o perfil do usuário logado ou barra quem não tem acesso.
create function public._exigir_usuario()
returns public.perfis
language plpgsql stable security definer set search_path = ''
as $$
declare
  u public.perfis;
begin
  select * into u from public.perfis where id = auth.uid() and ativo;
  if not found then
    raise exception 'Usuário sem acesso.' using errcode = '42501';
  end if;
  return u;
end
$$;

-- -----------------------------------------------------------------------------
-- Operações: etapa R (retirada dos vazios) e D (entrega dos cheios)
-- -----------------------------------------------------------------------------
create table public.operacoes (
  -- identity: o Postgres gera o número; nunca repete, nem entre dois aparelhos ao mesmo tempo.
  numero         bigint generated always as identity primary key,
  cliente_nome   text not null check (length(trim(cliente_nome)) > 0),
  prontosoft_id  bigint, -- código do cliente na ProntoSoft (null = digitado, fora da lista)
  endereco       text not null default '',
  status         text not null default 'aguardando' check (status in ('aguardando', 'concluida')),
  criado_por     uuid references public.perfis (id) on delete set null,
  criado_em      timestamptz not null default now()
);
create index operacoes_status_idx on public.operacoes (status, numero desc);

create table public.etapas (
  operacao_numero      bigint not null references public.operacoes (numero) on delete cascade,
  tipo                 char(1) not null check (tipo in ('R', 'D')),
  data                 timestamptz not null,
  -- [{ gas, capacity, unit, quantity, label, gasName }] — mesmo formato do app (src/utils/gases.js)
  linhas               jsonb not null check (jsonb_typeof(linhas) = 'array' and jsonb_array_length(linhas) > 0),
  observacao           text not null default '',
  assinatura_path      text, -- arquivo no bucket "assinaturas"
  assinado_em          timestamptz,
  registrado_por       uuid references public.perfis (id) on delete set null,
  registrado_por_nome  text not null default '', -- nome na época (vai no comprovante)
  emitido_em           timestamptz not null default now(),
  atualizado_em        timestamptz,
  primary key (operacao_numero, tipo)
);

-- Uso interno: valida a lista de cilindros.
create function public._validar_linhas(p jsonb)
returns void
language plpgsql immutable set search_path = ''
as $$
begin
  if p is null or jsonb_typeof(p) <> 'array' or jsonb_array_length(p) = 0 then
    raise exception 'Informe ao menos um cilindro.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p) e
    where jsonb_typeof(e) <> 'object'
       or jsonb_typeof(e -> 'quantity') <> 'number'
       or (e ->> 'quantity')::numeric <= 0
  ) then
    raise exception 'Quantidade de cilindros inválida.' using errcode = '22023';
  end if;
end
$$;

-- Etapa 1: registra a retirada e gera o número da operação (protocolo R).
create function public.criar_retirada(
  p_cliente_nome    text,
  p_prontosoft_id   bigint,
  p_endereco        text,
  p_data            timestamptz,
  p_linhas          jsonb,
  p_observacao      text,
  p_assinatura_path text
)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  u public.perfis := public._exigir_usuario();
  v_numero bigint;
  v_assinatura text := nullif(trim(coalesce(p_assinatura_path, '')), '');
begin
  if trim(coalesce(p_cliente_nome, '')) = '' then
    raise exception 'Informe o cliente.' using errcode = '22023';
  end if;
  if p_data is null then
    raise exception 'Informe a data e o horário da retirada.' using errcode = '22023';
  end if;
  perform public._validar_linhas(p_linhas);

  insert into public.operacoes (cliente_nome, prontosoft_id, endereco, criado_por)
  values (trim(p_cliente_nome), p_prontosoft_id, trim(coalesce(p_endereco, '')), u.id)
  returning numero into v_numero;

  insert into public.etapas (operacao_numero, tipo, data, linhas, observacao,
                             assinatura_path, assinado_em, registrado_por, registrado_por_nome)
  values (v_numero, 'R', p_data, p_linhas, trim(coalesce(p_observacao, '')),
          v_assinatura, case when v_assinatura is not null then now() end, u.id, u.nome);

  return v_numero;
end
$$;

-- Corrige a retirada enquanto a entrega não foi registrada. O número não muda.
create function public.editar_retirada(
  p_numero          bigint,
  p_cliente_nome    text,
  p_prontosoft_id   bigint,
  p_endereco        text,
  p_data            timestamptz,
  p_linhas          jsonb,
  p_observacao      text,
  p_assinatura_path text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  u public.perfis := public._exigir_usuario();
  v_status text;
  v_assinatura text := nullif(trim(coalesce(p_assinatura_path, '')), '');
begin
  select status into v_status from public.operacoes where numero = p_numero for update;
  if not found then
    raise exception 'Operação não encontrada.' using errcode = 'P0002';
  end if;
  if v_status <> 'aguardando' then
    raise exception 'A entrega já foi registrada; a retirada não pode mais ser alterada.' using errcode = '22023';
  end if;
  if trim(coalesce(p_cliente_nome, '')) = '' then
    raise exception 'Informe o cliente.' using errcode = '22023';
  end if;
  if p_data is null then
    raise exception 'Informe a data e o horário da retirada.' using errcode = '22023';
  end if;
  perform public._validar_linhas(p_linhas);

  update public.operacoes
     set cliente_nome = trim(p_cliente_nome),
         prontosoft_id = p_prontosoft_id,
         endereco = trim(coalesce(p_endereco, ''))
   where numero = p_numero;

  -- No UPDATE todas as expressões enxergam os valores antigos.
  update public.etapas
     set data = p_data,
         linhas = p_linhas,
         observacao = trim(coalesce(p_observacao, '')),
         assinado_em = case
                         when assinatura_path is not distinct from v_assinatura then assinado_em
                         when v_assinatura is not null then now()
                       end,
         assinatura_path = v_assinatura,
         atualizado_em = now()
   where operacao_numero = p_numero and tipo = 'R';
end
$$;

-- Etapa 2: registra a entrega dos cheios (protocolo D) e conclui a operação.
create function public.registrar_entrega(
  p_numero          bigint,
  p_data            timestamptz,
  p_linhas          jsonb,
  p_observacao      text,
  p_assinatura_path text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  u public.perfis := public._exigir_usuario();
  v_status text;
  v_assinatura text := nullif(trim(coalesce(p_assinatura_path, '')), '');
begin
  select status into v_status from public.operacoes where numero = p_numero for update;
  if not found then
    raise exception 'Operação não encontrada.' using errcode = 'P0002';
  end if;
  if v_status <> 'aguardando' then
    raise exception 'A entrega desta operação já foi registrada.' using errcode = '22023';
  end if;
  if p_data is null then
    raise exception 'Informe a data e o horário da entrega.' using errcode = '22023';
  end if;
  perform public._validar_linhas(p_linhas);

  insert into public.etapas (operacao_numero, tipo, data, linhas, observacao,
                             assinatura_path, assinado_em, registrado_por, registrado_por_nome)
  values (p_numero, 'D', p_data, p_linhas, trim(coalesce(p_observacao, '')),
          v_assinatura, case when v_assinatura is not null then now() end, u.id, u.nome);

  update public.operacoes set status = 'concluida' where numero = p_numero;
end
$$;

-- Exclui uma operação que ainda aguarda entrega (só admin/suporte). O número não volta.
-- Devolve os arquivos de assinatura, para o app apagar do Storage.
create function public.excluir_operacao(p_numero bigint)
returns text[]
language plpgsql security definer set search_path = ''
as $$
declare
  u public.perfis := public._exigir_usuario();
  v_status text;
  v_arquivos text[];
begin
  if u.papel not in ('admin', 'suporte') then
    raise exception 'Só administradores podem excluir operações.' using errcode = '42501';
  end if;
  select status into v_status from public.operacoes where numero = p_numero for update;
  if not found then
    raise exception 'Operação não encontrada.' using errcode = 'P0002';
  end if;
  if v_status <> 'aguardando' then
    raise exception 'Operações concluídas não podem ser excluídas.' using errcode = '22023';
  end if;

  select coalesce(array_agg(assinatura_path) filter (where assinatura_path is not null), '{}')
    into v_arquivos
    from public.etapas where operacao_numero = p_numero;

  delete from public.operacoes where numero = p_numero;
  return v_arquivos;
end
$$;

-- -----------------------------------------------------------------------------
-- Clientes da ProntoSoft (cópia para sugestão; preenchida pela Edge Function sync-clientes)
-- -----------------------------------------------------------------------------
create table public.clientes (
  id        bigint primary key, -- código do cliente na ProntoSoft
  razao     text not null,
  fantasia  text not null default '',
  cidade    text not null default '',
  uf        text not null default ''
);

-- Controle da sincronização (uma linha só).
create table public.clientes_sync (
  id              boolean primary key default true check (id),
  atualizado_em   timestamptz,          -- última sincronização bem-sucedida
  total           integer not null default 0,
  iniciado_em     timestamptz,          -- sincronização em andamento desde
  ultimo_erro     text,
  ultimo_erro_em  timestamptz
);
insert into public.clientes_sync default values;

-- Lista compacta para o app (mesmo formato que o Worker usava): uma chamada só,
-- sem o limite de 1.000 linhas da API.
create function public.clientes_lista()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v jsonb;
begin
  perform public._exigir_usuario();
  select jsonb_build_object(
           'atualizadoEm', s.atualizado_em,
           'total', s.total,
           'colunas', '["id","razao","fantasia","cidade","uf"]'::jsonb,
           'clientes', coalesce(
             (select jsonb_agg(jsonb_build_array(c.id, c.razao, c.fantasia, c.cidade, c.uf) order by c.razao)
                from public.clientes c),
             '[]'::jsonb)
         )
    into v
    from public.clientes_sync s;
  return v;
end
$$;

-- Só a data da última sincronização: o app confere antes de baixar a lista inteira.
create function public.clientes_versao()
returns timestamptz
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public._exigir_usuario();
  return (select atualizado_em from public.clientes_sync);
end
$$;

-- Edge Function: pede para começar uma sincronização.
-- Recusa se já há uma em andamento (há menos de 2 min) ou, no pedido manual,
-- se a última terminou há menos de 5 min.
create function public.clientes_iniciar_sync(p_manual boolean)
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
  update public.clientes_sync set iniciado_em = now();
  return true;
end
$$;

-- Edge Function: troca a lista inteira de uma vez (numa transação só).
-- p_clientes: [[id, razao, fantasia, cidade, uf], ...]
create function public.clientes_substituir(p_clientes jsonb)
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
         ultimo_erro = null, ultimo_erro_em = null;
  return v_total;
end
$$;

-- Edge Function: registra uma falha de sincronização (a lista anterior continua valendo).
create function public.clientes_sync_falhou(p_erro text)
returns void
language sql security definer set search_path = ''
as $$
  update public.clientes_sync
     set iniciado_em = null, ultimo_erro = left(p_erro, 500), ultimo_erro_em = now();
$$;

-- -----------------------------------------------------------------------------
-- RLS (segurança por linha)
-- -----------------------------------------------------------------------------
alter table public.perfis        enable row level security;
alter table public.operacoes     enable row level security;
alter table public.etapas        enable row level security;
alter table public.clientes      enable row level security;
alter table public.clientes_sync enable row level security;

-- Perfis: usuário ativo vê os outros; o suporte (oculto) só aparece para si mesmo e para o suporte.
create policy "perfis: usuarios ativos veem" on public.perfis
  for select to authenticated
  using (
    public.meu_papel() is not null
    and (not oculto or id = (select auth.uid()) or public.meu_papel() = 'suporte')
  );

create policy "operacoes: usuarios ativos veem" on public.operacoes
  for select to authenticated
  using (public.meu_papel() is not null);

create policy "etapas: usuarios ativos veem" on public.etapas
  for select to authenticated
  using (public.meu_papel() is not null);

-- clientes e clientes_sync: sem política = ninguém acessa direto (só pelas funções acima).

-- -----------------------------------------------------------------------------
-- Permissões explícitas
-- -----------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
grant select on public.perfis, public.operacoes, public.etapas to authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.meu_papel(),
  public.criar_retirada(text, bigint, text, timestamptz, jsonb, text, text),
  public.editar_retirada(bigint, text, bigint, text, timestamptz, jsonb, text, text),
  public.registrar_entrega(bigint, timestamptz, jsonb, text, text),
  public.excluir_operacao(bigint),
  public.clientes_lista(),
  public.clientes_versao()
to authenticated;

grant execute on function
  public.clientes_iniciar_sync(boolean),
  public.clientes_substituir(jsonb),
  public.clientes_sync_falhou(text)
to service_role;

-- -----------------------------------------------------------------------------
-- Storage: assinaturas (bucket privado, só PNG, até 512 KB)
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('assinaturas', 'assinaturas', false, 524288, array['image/png'])
on conflict (id) do nothing;

create policy "assinaturas: usuarios ativos enviam" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'assinaturas' and public.meu_papel() is not null);

create policy "assinaturas: usuarios ativos veem" on storage.objects
  for select to authenticated
  using (bucket_id = 'assinaturas' and public.meu_papel() is not null);

create policy "assinaturas: admin apaga" on storage.objects
  for delete to authenticated
  using (bucket_id = 'assinaturas' and public.meu_papel() in ('admin', 'suporte'));
