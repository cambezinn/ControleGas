-- Backup manual (Configurações → Backup): devolve tudo o que é preciso para recuperar o sistema.
--
-- Só lê. "stable" faz todas as consultas de dentro enxergarem o mesmo instante: uma movimentação
-- gravada durante a exportação entra inteira ou não entra. As assinaturas são baixadas depois pelo
-- app; isso é seguro porque um arquivo do bucket nunca muda e ninguém pode apagá-lo pelo app.
--
-- Mudou uma tabela? Atualize também frontend/scripts/preparar-restauracao.mjs e, se o arquivo
-- antigo deixar de servir, aumente a versão do formato (frontend/src/stores/backup.js).
create function public.exportar_backup()
returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '60s'
as $$
declare
  u public.perfis := public._exigir_usuario();
begin
  if u.papel not in ('admin', 'suporte') then
    raise exception 'Só administradores podem gerar backup.' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'gerado_em', now(),
    -- Sem senhas: elas ficam no Supabase Auth. Mesma visibilidade da tela de usuários.
    'contas', (select coalesce(jsonb_agg(to_jsonb(p) order by p.login), '[]'::jsonb)
                 from public.perfis p
                where not p.oculto or p.id = u.id or u.papel = 'suporte'),
    'operacoes', (select coalesce(jsonb_agg(to_jsonb(o) - 'cliente_busca' order by o.numero), '[]'::jsonb) from public.operacoes o),
    'etapas', (select coalesce(jsonb_agg(to_jsonb(e) order by e.operacao_numero, e.tipo desc), '[]'::jsonb) from public.etapas e),
    'historico', (select coalesce(jsonb_agg(to_jsonb(h) order by h.id), '[]'::jsonb) from public.operacoes_historico h),
    'clientes', (select coalesce(jsonb_agg(to_jsonb(c) order by c.id), '[]'::jsonb) from public.clientes c),
    'clientes_atualizados_em', (select s.atualizado_em from public.clientes_sync s),
    -- Últimos números usados, mesmo os de operações excluídas: não podem ser usados de novo.
    'ultimo_numero', pg_catalog.pg_sequence_last_value(pg_catalog.pg_get_serial_sequence('public.operacoes', 'numero')::regclass),
    'ultimo_historico', pg_catalog.pg_sequence_last_value(pg_catalog.pg_get_serial_sequence('public.operacoes_historico', 'id')::regclass),
    -- Assinaturas em uso e as antigas, citadas no histórico. existe = false: o arquivo já não estava no Storage.
    'assinaturas', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'nome', a.nome,
               'existe', exists (select 1 from storage.objects f where f.bucket_id = 'assinaturas' and f.name = a.nome)
             ) order by a.nome), '[]'::jsonb)
        from (
          select e.assinatura_path as nome from public.etapas e where e.assinatura_path is not null
          union
          select x ->> 'assinatura_path'
            from public.operacoes_historico h, jsonb_array_elements(h.dados -> 'etapas') x
           where x ->> 'assinatura_path' is not null
        ) a
    )
  );
end
$$;
revoke execute on function public.exportar_backup() from public, anon, authenticated;
grant execute on function public.exportar_backup() to authenticated;
