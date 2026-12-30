# Supabase (backend do ControleGas)

```
supabase/
├── migrations/          # SQL versionado: tabelas, regras (RPC), RLS e Storage
├── functions/
│   ├── _shared/         # utilidades comuns às funções
│   └── admin-usuarios/  # criar/editar/inativar usuários (usa a chave de serviço)
│   └── sync-clientes/   # copia os clientes da ProntoSoft (cron às 6h e botão "Atualizar clientes")
└── config.jsonc         # configuração da CLI
```

## Comandos (na raiz do repositório)

```bash
npx supabase login                                   # uma vez, no seu terminal
npx supabase db push --remote                        # aplica migrações novas
npx supabase functions deploy admin-usuarios --use-api
npx supabase functions deploy sync-clientes --use-api
npx supabase db advisors --remote                    # revisão de segurança/desempenho
```

Publicação, backup e acompanhamento da sincronização: [`docs/publicacao.md`](../docs/publicacao.md).
Aplique as migrações **antes** de publicar uma versão nova do app.

Nunca edite uma migração já aplicada: crie outra em `migrations/` com data mais nova.
Segredos (chave de serviço, chave da ProntoSoft) ficam só no painel/`supabase secrets`, nunca no git.
