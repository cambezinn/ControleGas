-- Integridade das operações: conflito entre edições, envio repetido, assinatura que só vale para
-- o que foi assinado, histórico de alterações e validações iguais às do app.
--
-- Compatível com a versão anterior do app: os parâmetros novos são opcionais.
-- Nenhum registro existente é alterado (colunas novas recebem o valor padrão).

-- -----------------------------------------------------------------------------
-- Colunas novas
-- -----------------------------------------------------------------------------
-- "José da Conceição" → "jose da conceicao" (o app normaliza o texto buscado do mesmo jeito).
create function public._sem_acento(p text)
returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select regexp_replace(normalize(lower(p), NFD), U&'[\0300-\036F]', '', 'g')
$$;
revoke execute on function public._sem_acento(text) from public, anon, authenticated;

alter table public.operacoes
  add column versao integer not null default 1,  -- sobe a cada alteração: detecta edição simultânea
  add column chave uuid unique,                  -- gerada pelo app: reenviar a mesma retirada não duplica
  add column cliente_busca text generated always as (public._sem_acento(cliente_nome)) stored;

alter table public.etapas
  add column assinatura_invalidada_em timestamptz; -- os dados mudaram depois de assinados: precisa assinar de novo
create index etapas_assinatura_idx on public.etapas (assinatura_path) where assinatura_path is not null;

-- -----------------------------------------------------------------------------
-- Histórico: como a operação estava ANTES de cada edição ou exclusão
-- -----------------------------------------------------------------------------
create table public.operacoes_historico (
  id                 bigint generated always as identity primary key,
  operacao_numero    bigint not null, -- sem chave estrangeira: sobrevive à exclusão da operação
  acao               text not null check (acao in ('edicao', 'exclusao')),
  dados              jsonb not null,  -- { operacao: {...}, etapas: [{...}] }
  alterado_por       uuid references public.perfis (id) on delete set null,
  alterado_por_nome  text not null default '',
  criado_em          timestamptz not null default now()
);
create index operacoes_historico_operacao_idx on public.operacoes_historico (operacao_numero, id);
create index operacoes_historico_dados_idx on public.operacoes_historico using gin (dados jsonb_path_ops);

alter table public.operacoes_historico enable row level security;
create policy "historico: admin ve" on public.operacoes_historico
  for select to authenticated
  using (public.meu_papel() in ('admin', 'suporte'));
revoke all on public.operacoes_historico from public, anon, authenticated;
grant select on public.operacoes_historico to authenticated;

-- Uso interno: guarda o retrato atual da operação.
create function public._guardar_historico(p_numero bigint, p_acao text, p_usuario public.perfis)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.operacoes_historico (operacao_numero, acao, dados, alterado_por, alterado_por_nome)
  select o.numero, p_acao,
         jsonb_build_object(
           'operacao', to_jsonb(o),
           'etapas', (select coalesce(jsonb_agg(to_jsonb(e) order by e.tipo desc), '[]'::jsonb)
                        from public.etapas e where e.operacao_numero = o.numero)
         ),
         p_usuario.id, p_usuario.nome
    from public.operacoes o
   where o.numero = p_numero
$$;
revoke execute on function public._guardar_historico(bigint, text, public.perfis) from public, anon, authenticated;

-- As assinaturas trocadas fazem parte do histórico: o app deixa de poder apagar arquivos.
drop policy "assinaturas: admin apaga" on storage.objects;

-- -----------------------------------------------------------------------------
-- Validações (uso interno)
-- -----------------------------------------------------------------------------
-- Mesmos gases e tamanhos da tela (frontend/src/utils/gases.js): mudou lá, mude aqui.
create or replace function public._validar_linhas(p jsonb)
returns void
language plpgsql immutable set search_path = ''
as $$
declare
  e jsonb;
  v_tamanhos numeric[];
  v_tamanho numeric;
  v_quantidade numeric;
  v_item text;
  v_vistos text[] := '{}';
begin
  if p is null or jsonb_typeof(p) <> 'array' or jsonb_array_length(p) = 0 then
    raise exception 'Informe ao menos um cilindro.' using errcode = '22023';
  end if;

  for e in select value from jsonb_array_elements(p) loop
    if jsonb_typeof(e) <> 'object' or coalesce(jsonb_typeof(e -> 'capacity'), '') <> 'number' then
      raise exception 'Gás ou tamanho de cilindro inválido.' using errcode = '22023';
    end if;
    v_tamanhos := case e ->> 'gas'
      when 'co2' then array[2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 7, 9, 10, 15, 20, 23, 25, 30, 33, 40, 45]
      when 'o2' then array[1, 2, 3, 4, 6, 7, 10]
      when 'n2' then array[1, 2, 3, 4, 6, 7, 10]
    end;
    v_tamanho := (e ->> 'capacity')::numeric;
    if v_tamanhos is null or v_tamanho <> all (v_tamanhos) then
      raise exception 'Gás ou tamanho de cilindro inválido.' using errcode = '22023';
    end if;

    if coalesce(jsonb_typeof(e -> 'quantity'), '') <> 'number' then
      raise exception 'Informe a quantidade de cada cilindro (número inteiro, a partir de 1).' using errcode = '22023';
    end if;
    v_quantidade := (e ->> 'quantity')::numeric;
    if v_quantidade < 1 or v_quantidade <> trunc(v_quantidade) then
      raise exception 'Informe a quantidade de cada cilindro (número inteiro, a partir de 1).' using errcode = '22023';
    end if;
    -- Limite técnico (cabe no comprovante), não comercial.
    if v_quantidade > 999999 then
      raise exception 'Quantidade de cilindros alta demais (máximo 999.999 por item).' using errcode = '22023';
    end if;

    v_item := (e ->> 'gas') || ':' || trim_scale(v_tamanho);
    if v_item = any (v_vistos) then
      raise exception 'O mesmo cilindro aparece mais de uma vez. Some as quantidades em um item só.' using errcode = '22023';
    end if;
    v_vistos := v_vistos || v_item;
  end loop;
end
$$;

-- p_etapa: 'retirada' ou 'devolução' (só para a mensagem).
create function public._validar_data(p timestamptz, p_etapa text)
returns void
language plpgsql stable set search_path = ''
as $$
begin
  if p is null then
    raise exception 'Informe a data e o horário da %.', p_etapa using errcode = '22023';
  end if;
  -- 10 min de tolerância: relógio do aparelho adiantado.
  if p > now() + interval '10 minutes' then
    raise exception 'A data da % não pode estar no futuro.', p_etapa using errcode = '22023';
  end if;
  if p < '2000-01-01 00:00:00+00'::timestamptz then
    raise exception 'Confira o ano da data da %.', p_etapa using errcode = '22023';
  end if;
end
$$;

create function public._validar_textos(p_cliente text, p_endereco text, p_observacao text)
returns void
language plpgsql immutable set search_path = ''
as $$
begin
  if trim(coalesce(p_cliente, '')) = '' then
    raise exception 'Informe o cliente.' using errcode = '22023';
  end if;
  if length(trim(p_cliente)) > 200 then
    raise exception 'O nome do cliente deve ter no máximo 200 caracteres.' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_endereco, ''))) > 300 then
    raise exception 'O endereço deve ter no máximo 300 caracteres.' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_observacao, ''))) > 2000 then
    raise exception 'A observação deve ter no máximo 2.000 caracteres.' using errcode = '22023';
  end if;
end
$$;

-- Assinatura nova: o arquivo existe e nunca foi usado, nem em operação alterada ou excluída.
create function public._validar_assinatura(p_path text)
returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_path is null then
    return;
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'assinaturas' and name = p_path) then
    raise exception 'A assinatura não foi enviada. Colete a assinatura novamente.' using errcode = '22023';
  end if;
  if exists (select 1 from public.etapas where assinatura_path = p_path)
     or exists (
       select 1 from public.operacoes_historico
        where dados @> jsonb_build_object('etapas', jsonb_build_array(jsonb_build_object('assinatura_path', p_path)))
     ) then
    raise exception 'Esta assinatura já foi usada em outro registro. Colete a assinatura novamente.' using errcode = '22023';
  end if;
end
$$;

-- Cilindros em forma comparável: soma por gás e tamanho, sem depender da ordem.
create function public._resumo_linhas(p jsonb)
returns text[]
language sql immutable set search_path = ''
as $$
  select array_agg(t.gas || ':' || trim_scale(t.tamanho) || 'x' || trim_scale(t.quantidade) order by t.gas, t.tamanho)
    from (
      select e ->> 'gas' as gas, (e ->> 'capacity')::numeric as tamanho, sum((e ->> 'quantity')::numeric) as quantidade
        from jsonb_array_elements(p) e
       group by 1, 2
    ) t
$$;

revoke execute on function
  public._validar_linhas(jsonb),
  public._validar_data(timestamptz, text),
  public._validar_textos(text, text, text),
  public._validar_assinatura(text),
  public._resumo_linhas(jsonb)
from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Etapa 1: registra a retirada e gera o número da operação (protocolo R)
-- -----------------------------------------------------------------------------
drop function public.criar_retirada(text, bigint, text, timestamptz, jsonb, text, text);
create function public.criar_retirada(
  p_cliente_nome    text,
  p_prontosoft_id   bigint,
  p_endereco        text,
  p_data            timestamptz,
  p_linhas          jsonb,
  p_observacao      text,
  p_assinatura_path text,
  p_chave           uuid default null
)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  u public.perfis := public._exigir_usuario();
  v_numero bigint;
  v_assinatura text := nullif(trim(coalesce(p_assinatura_path, '')), '');
begin
  if p_chave is not null then
    -- Envios simultâneos da mesma retirada esperam aqui, para não gastar um número à toa.
    perform pg_advisory_xact_lock(hashtextextended(p_chave::text, 0));
    select numero into v_numero from public.operacoes where chave = p_chave and criado_por = u.id;
    if found then
      return v_numero; -- já registrada: a resposta anterior é que se perdeu
    end if;
  end if;

  perform public._validar_textos(p_cliente_nome, p_endereco, p_observacao);
  perform public._validar_data(p_data, 'retirada');
  perform public._validar_linhas(p_linhas);
  perform public._validar_assinatura(v_assinatura);

  begin
    insert into public.operacoes (cliente_nome, prontosoft_id, endereco, criado_por, chave)
    values (trim(p_cliente_nome), p_prontosoft_id, trim(coalesce(p_endereco, '')), u.id, p_chave)
    returning numero into v_numero;
  exception when unique_violation then
    select numero into v_numero from public.operacoes where chave = p_chave and criado_por = u.id;
    if found then
      return v_numero;
    end if;
    raise exception 'Não foi possível registrar. Abra uma nova retirada e tente novamente.' using errcode = '22023';
  end;

  insert into public.etapas (operacao_numero, tipo, data, linhas, observacao,
                             assinatura_path, assinado_em, registrado_por, registrado_por_nome)
  values (v_numero, 'R', p_data, p_linhas, trim(coalesce(p_observacao, '')),
          v_assinatura, case when v_assinatura is not null then now() end, u.id, u.nome);

  return v_numero;
end
$$;

-- -----------------------------------------------------------------------------
-- Corrige a retirada enquanto a devolução não foi registrada. O número não muda.
-- p_versao: versão que estava na tela. Se já mudou, recusa (CG409) em vez de sobrescrever.
-- -----------------------------------------------------------------------------
drop function public.editar_retirada(bigint, text, bigint, text, timestamptz, jsonb, text, text);
create function public.editar_retirada(
  p_numero          bigint,
  p_cliente_nome    text,
  p_prontosoft_id   bigint,
  p_endereco        text,
  p_data            timestamptz,
  p_linhas          jsonb,
  p_observacao      text,
  p_assinatura_path text,
  p_versao          integer default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  u public.perfis := public._exigir_usuario();
  o public.operacoes;
  r public.etapas;
  v_assinatura text := nullif(trim(coalesce(p_assinatura_path, '')), '');
  v_assinado_em timestamptz;
  v_invalidada_em timestamptz;
begin
  select * into o from public.operacoes where numero = p_numero for update;
  if not found then
    raise exception 'Operação não encontrada.' using errcode = 'P0002';
  end if;
  if o.status <> 'aguardando' then
    raise exception 'A devolução já foi registrada; a retirada não pode mais ser alterada.' using errcode = '22023';
  end if;
  if p_versao is not null and p_versao <> o.versao then
    raise exception 'Esta retirada foi alterada depois que você a abriu.' using errcode = 'CG409';
  end if;
  perform public._validar_textos(p_cliente_nome, p_endereco, p_observacao);
  perform public._validar_data(p_data, 'retirada');
  perform public._validar_linhas(p_linhas);

  select * into r from public.etapas where operacao_numero = p_numero and tipo = 'R';

  if v_assinatura is null then
    -- Sem assinatura: continua marcada como invalidada só se já não havia uma.
    v_invalidada_em := case when r.assinatura_path is null then r.assinatura_invalidada_em end;
  elsif v_assinatura = r.assinatura_path then
    if trim(p_cliente_nome) is distinct from o.cliente_nome
       or date_trunc('minute', p_data) is distinct from date_trunc('minute', r.data)
       or public._resumo_linhas(p_linhas) is distinct from public._resumo_linhas(r.linhas) then
      -- O cliente assinou outros dados: a assinatura fica no histórico e deixa de valer aqui.
      v_assinatura := null;
      v_invalidada_em := now();
    else
      v_assinado_em := r.assinado_em;
    end if;
  elsif exists (
    select 1 from public.operacoes_historico
     where operacao_numero = p_numero
       and dados @> jsonb_build_object('etapas', jsonb_build_array(jsonb_build_object('assinatura_path', v_assinatura)))
  ) then
    -- Assinatura antiga desta mesma operação (ex.: reenvio de uma edição que já a invalidou): não volta a valer.
    v_assinatura := null;
    v_invalidada_em := coalesce(r.assinatura_invalidada_em, now());
  else
    perform public._validar_assinatura(v_assinatura);
    v_assinado_em := now();
  end if;

  perform public._guardar_historico(p_numero, 'edicao', u);

  update public.operacoes
     set cliente_nome = trim(p_cliente_nome),
         prontosoft_id = p_prontosoft_id,
         endereco = trim(coalesce(p_endereco, '')),
         versao = versao + 1
   where numero = p_numero;

  update public.etapas
     set data = p_data,
         linhas = p_linhas,
         observacao = trim(coalesce(p_observacao, '')),
         assinatura_path = v_assinatura,
         assinado_em = v_assinado_em,
         assinatura_invalidada_em = v_invalidada_em,
         atualizado_em = now()
   where operacao_numero = p_numero and tipo = 'R';
end
$$;

-- -----------------------------------------------------------------------------
-- Etapa 2: registra a devolução dos cheios (protocolo D) e conclui a operação
-- -----------------------------------------------------------------------------
drop function public.registrar_entrega(bigint, timestamptz, jsonb, text, text);
create function public.registrar_entrega(
  p_numero          bigint,
  p_data            timestamptz,
  p_linhas          jsonb,
  p_observacao      text,
  p_assinatura_path text,
  p_versao          integer default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  u public.perfis := public._exigir_usuario();
  o public.operacoes;
  v_retirada timestamptz;
  v_assinatura text := nullif(trim(coalesce(p_assinatura_path, '')), '');
begin
  select * into o from public.operacoes where numero = p_numero for update;
  if not found then
    raise exception 'Operação não encontrada.' using errcode = 'P0002';
  end if;
  if o.status <> 'aguardando' then
    raise exception 'A devolução desta operação já foi registrada.' using errcode = '22023';
  end if;
  if p_versao is not null and p_versao <> o.versao then
    raise exception 'Esta retirada foi alterada depois que você a abriu.' using errcode = 'CG409';
  end if;
  perform public._validar_textos(o.cliente_nome, null, p_observacao);
  perform public._validar_data(p_data, 'devolução');
  select data into v_retirada from public.etapas where operacao_numero = p_numero and tipo = 'R';
  -- Por minuto: é a precisão do campo na tela.
  if date_trunc('minute', p_data) < date_trunc('minute', v_retirada) then
    raise exception 'A devolução não pode ser anterior à retirada.' using errcode = '22023';
  end if;
  perform public._validar_linhas(p_linhas);
  perform public._validar_assinatura(v_assinatura);

  insert into public.etapas (operacao_numero, tipo, data, linhas, observacao,
                             assinatura_path, assinado_em, registrado_por, registrado_por_nome)
  values (p_numero, 'D', p_data, p_linhas, trim(coalesce(p_observacao, '')),
          v_assinatura, case when v_assinatura is not null then now() end, u.id, u.nome);

  update public.operacoes set status = 'concluida', versao = versao + 1 where numero = p_numero;
end
$$;

-- -----------------------------------------------------------------------------
-- Exclui uma operação que ainda aguarda devolução (só admin/suporte). O número não volta.
-- Devolve sempre uma lista vazia: os arquivos de assinatura ficam guardados com o histórico
-- (a versão anterior do app apagava os arquivos desta lista).
-- -----------------------------------------------------------------------------
create or replace function public.excluir_operacao(p_numero bigint)
returns text[]
language plpgsql security definer set search_path = ''
as $$
declare
  u public.perfis := public._exigir_usuario();
  v_status text;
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

  perform public._guardar_historico(p_numero, 'exclusao', u);
  delete from public.operacoes where numero = p_numero;
  return '{}'::text[];
end
$$;

revoke execute on function
  public.criar_retirada(text, bigint, text, timestamptz, jsonb, text, text, uuid),
  public.editar_retirada(bigint, text, bigint, text, timestamptz, jsonb, text, text, integer),
  public.registrar_entrega(bigint, timestamptz, jsonb, text, text, integer),
  public.excluir_operacao(bigint)
from public, anon, authenticated;
grant execute on function
  public.criar_retirada(text, bigint, text, timestamptz, jsonb, text, text, uuid),
  public.editar_retirada(bigint, text, bigint, text, timestamptz, jsonb, text, text, integer),
  public.registrar_entrega(bigint, timestamptz, jsonb, text, text, integer),
  public.excluir_operacao(bigint)
to authenticated;
