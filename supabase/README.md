# Supabase (backend do ControleGas)

Projeto: `ProjetoGas` (região São Paulo). Plano completo em [`docs/plano-supabase.md`](../docs/plano-supabase.md).

```
supabase/
├── migrations/          # SQL versionado: tabelas, regras (RPC), RLS e Storage
├── functions/
│   ├── _shared/         # utilidades comuns às funções
│   └── admin-usuarios/  # criar/editar/inativar usuários (usa a chave de serviço)
└── config.jsonc         # configuração da CLI
```

## Comandos (na raiz do repositório)

```bash
npx supabase login                                   # uma vez, no seu terminal
npx supabase db push --remote                        # aplica migrações novas
npx supabase functions deploy admin-usuarios --use-api
npx supabase db advisors --remote                    # revisão de segurança/desempenho
```

Nunca edite uma migração já aplicada: crie outra em `migrations/` com data mais nova.
Segredos (chave de serviço, chave da ProntoSoft) ficam só no painel/`supabase secrets`, nunca no git.
