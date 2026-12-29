-- A Edge Function admin-usuarios usa a chave de serviço para criar/alterar perfis.
-- Como o projeto não libera tabelas automaticamente, a permissão vai aqui, só no necessário.
grant select, insert, update on public.perfis to service_role;
