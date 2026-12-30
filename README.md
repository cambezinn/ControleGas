# Controle de Gás

Aplicativo web para controle de retirada e entrega de cilindros de gás: registra os cilindros vazios recolhidos no cliente, a devolução dos cilindros cheios e emite os comprovantes de cada etapa.

## Tecnologias

- **Frontend:** Vue.js 3, Vite, Pinia, Vue Router, jsPDF e pdf.js.
- **Backend:** Supabase (Postgres, Auth, Storage e Edge Functions).
- **Integração:** ProntoSoft, para sugerir os clientes já cadastrados.

## Funcionalidades

- Registro de retiradas e entregas de cilindros.
- Protocolos sequenciais (`R-0001` retirada / `D-0001` devolução).
- Comprovantes em PDF para compartilhar, imprimir ou baixar.
- Assinatura do cliente na tela (dedo ou mouse).
- Seleção rápida dos cilindros em grade: CO2 (kg), Oxigênio (m³) e Nitrogênio (m³).
- Sugestão de clientes da ProntoSoft no campo Cliente.
- Login por usuário, com papéis (suporte, administrador, operador).
- Layout responsivo para computador e celular.

## Estrutura

```
ControleGas/
├── frontend/   # app Vue
├── supabase/   # migrações SQL e Edge Functions
└── docs/       # plano de migração para o Supabase
```

## Rodando localmente

```bash
cd frontend
cp .env.example .env.local   # preencha as variáveis
npm install
npm run dev                  # https://localhost:5173
```

## Status

🚧 Migrando para o Supabase. Login, usuários e clientes já usam o Supabase; as operações vêm na próxima etapa ([plano](docs/plano-supabase.md)).
