-- Alinha as validações do banco com as do app (src/components/LinesEditor.vue, src/stores/auth.js).

-- Cilindros: gás conhecido, tamanho > 0 e quantidade inteira a partir de 1.
create or replace function public._validar_linhas(p jsonb)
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
       or coalesce(e ->> 'gas', '') not in ('co2', 'o2', 'n2')
       or jsonb_typeof(e -> 'capacity') <> 'number'
       or (e ->> 'capacity')::numeric <= 0
  ) then
    raise exception 'Gás ou tamanho de cilindro inválido.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p) e
    where jsonb_typeof(e -> 'quantity') <> 'number'
       or (e ->> 'quantity')::numeric < 1
       or (e ->> 'quantity')::numeric <> trunc((e ->> 'quantity')::numeric)
  ) then
    raise exception 'Informe a quantidade de cada cilindro (número inteiro, a partir de 1).' using errcode = '22023';
  end if;
end
$$;
revoke execute on function public._validar_linhas(jsonb) from public, anon, authenticated;

-- Login: de 2 a 40 caracteres (mesma regra da tela e da Edge Function).
alter table public.perfis drop constraint perfis_login_check;
alter table public.perfis add constraint perfis_login_check check (login ~ '^[a-z0-9._-]{2,40}$');
