-- Reabrir uma operação concluída para corrigir a devolução: só administrador, com a própria senha e um motivo.
--
-- A devolução anterior vai para o histórico, com assinatura e motivo, e a operação volta a aguardar
-- devolução com o mesmo número. Nenhum registro existente é alterado por esta migração.

alter table public.operacoes
  -- Enquanto a correção não é finalizada: { em, por, motivo, cliente_nome, devolucao: {...} }.
  add column reabertura jsonb;
alter table public.etapas
  add column corrigido_em timestamptz; -- devolução refeita depois de reaberta: o comprovante avisa que substitui o anterior
alter table public.operacoes_historico
  add column motivo text not null default '',
  drop constraint operacoes_historico_acao_check,
  add constraint operacoes_historico_acao_check check (acao in ('edicao', 'exclusao', 'reabertura'));

-- Uso interno: guarda o retrato atual da operação (agora com o motivo, quando houver).
drop function public._guardar_historico(bigint, text, public.perfis);
create function public._guardar_historico(p_numero bigint, p_acao text, p_usuario public.perfis, p_motivo text default '')
returns void
language sql security definer set search_path = ''
as $$
  insert into public.operacoes_historico (operacao_numero, acao, dados, alterado_por, alterado_por_nome, motivo)
  select o.numero, p_acao,
         jsonb_build_object(
           'operacao', to_jsonb(o),
           'etapas', (select coalesce(jsonb_agg(to_jsonb(e) order by e.tipo desc), '[]'::jsonb)
                        from public.etapas e where e.operacao_numero = o.numero)
         ),
         p_usuario.id, p_usuario.nome, p_motivo
    from public.operacoes o
   where o.numero = p_numero
$$;
revoke execute on function public._guardar_historico(bigint, text, public.perfis, text) from public, anon, authenticated;

-- A senha foi digitada agora há pouco? O Supabase Auth registra a hora no token (amr) e só ele consegue
-- assinar um: renovar a sessão mantém a hora antiga, então uma tela esquecida aberta não basta.
create function public._senha_recente()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
      from jsonb_array_elements(case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end) m
     where m ->> 'method' = 'password'
       and to_timestamp((m ->> 'timestamp')::double precision) > now() - interval '5 minutes'
  )
$$;
revoke execute on function public._senha_recente() from public, anon, authenticated;

create function public.reabrir_operacao(p_numero bigint, p_motivo text, p_versao integer)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  u public.perfis := public._exigir_usuario();
  o public.operacoes;
  v_motivo text := trim(coalesce(p_motivo, ''));
begin
  if u.papel not in ('admin', 'suporte') then
    raise exception 'Só administradores podem reabrir operações.' using errcode = '42501';
  end if;
  if not public._senha_recente() then
    raise exception 'Digite sua senha novamente para reabrir a operação.' using errcode = '42501';
  end if;
  if v_motivo = '' then
    raise exception 'Informe o motivo da reabertura.' using errcode = '22023';
  end if;
  if length(v_motivo) > 500 then
    raise exception 'O motivo é longo demais (máximo 500 caracteres).' using errcode = '22023';
  end if;

  select * into o from public.operacoes where numero = p_numero for update;
  if not found then
    raise exception 'Operação não encontrada.' using errcode = 'P0002';
  end if;
  if o.status <> 'concluida' then
    raise exception 'Só operações concluídas podem ser reabertas.' using errcode = '22023';
  end if;
  if p_versao is distinct from o.versao then
    raise exception 'Esta operação foi alterada depois que você a abriu.' using errcode = 'CG409';
  end if;

  perform public._guardar_historico(p_numero, 'reabertura', u, v_motivo);

  update public.operacoes
     set status = 'aguardando',
         versao = versao + 1,
         reabertura = jsonb_build_object(
           'em', now(), 'por', u.nome, 'motivo', v_motivo, 'cliente_nome', o.cliente_nome,
           'devolucao', (select to_jsonb(e) - 'registrado_por' from public.etapas e where e.operacao_numero = p_numero and e.tipo = 'D'))
   where numero = p_numero;
  delete from public.etapas where operacao_numero = p_numero and tipo = 'D';
end
$$;
revoke execute on function public.reabrir_operacao(bigint, text, integer) from public, anon, authenticated;
grant execute on function public.reabrir_operacao(bigint, text, integer) to authenticated;

-- Igual à anterior, mais a correção de uma devolução reaberta.
create or replace function public.registrar_entrega(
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
  v_assinado_em timestamptz;
  v_anterior jsonb;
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

  v_anterior := o.reabertura -> 'devolucao';
  if v_assinatura is not null and v_assinatura = v_anterior ->> 'assinatura_path' then
    -- A assinatura de antes da reabertura só vale para o que o cliente assinou.
    if o.cliente_nome = o.reabertura ->> 'cliente_nome'
       and date_trunc('minute', p_data) = date_trunc('minute', (v_anterior ->> 'data')::timestamptz)
       and public._resumo_linhas(p_linhas) = public._resumo_linhas(v_anterior -> 'linhas') then
      v_assinado_em := (v_anterior ->> 'assinado_em')::timestamptz;
    else
      v_assinatura := null;
    end if;
  elsif v_assinatura is not null then
    perform public._validar_assinatura(v_assinatura);
    v_assinado_em := now();
  end if;

  insert into public.etapas (operacao_numero, tipo, data, linhas, observacao,
                             assinatura_path, assinado_em, registrado_por, registrado_por_nome, corrigido_em)
  values (p_numero, 'D', p_data, p_linhas, trim(coalesce(p_observacao, '')),
          v_assinatura, v_assinado_em, u.id, u.nome, case when o.reabertura is not null then now() end);

  update public.operacoes set status = 'concluida', versao = versao + 1, reabertura = null where numero = p_numero;
end
$$;

-- Igual à anterior, mas uma operação reaberta não pode ser excluída: já foi concluída uma vez.
create or replace function public.excluir_operacao(p_numero bigint)
returns text[]
language plpgsql security definer set search_path = ''
as $$
declare
  u public.perfis := public._exigir_usuario();
  o public.operacoes;
begin
  if u.papel not in ('admin', 'suporte') then
    raise exception 'Só administradores podem excluir operações.' using errcode = '42501';
  end if;
  select * into o from public.operacoes where numero = p_numero for update;
  if not found then
    raise exception 'Operação não encontrada.' using errcode = 'P0002';
  end if;
  if o.status <> 'aguardando' then
    raise exception 'Operações concluídas não podem ser excluídas.' using errcode = '22023';
  end if;
  if o.reabertura is not null then
    raise exception 'Operações reabertas não podem ser excluídas. Finalize a devolução corrigida.' using errcode = '22023';
  end if;

  perform public._guardar_historico(p_numero, 'exclusao', u);
  delete from public.operacoes where numero = p_numero;
  return '{}'::text[];
end
$$;
