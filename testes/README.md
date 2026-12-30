# Testes

Rodam só no computador, com dados fictícios: as migrações reais em um Postgres embutido e o app no Chrome instalado, sem janela. Nada fala com a produção.

```bash
cd testes
npm install
(cd ../frontend && npm ci)
npm run banco   # regras do banco, backup e restauração
npm run app     # compila o app e testa no navegador (cerca de 1 min 30 s)
```

O agendamento da sincronização (`pg_cron`) e as funções do servidor não são cobertos.
