# Controle de Gás

Aplicativo web para controle de retirada e entrega de cilindros de gás: registra os cilindros vazios recolhidos no cliente, a devolução dos cilindros cheios e emite os comprovantes de cada etapa.

Protótipo desenvolvido para apresentação. Nesta versão não há backend: os dados ficam salvos no próprio navegador.

## Tecnologias

- **Frontend:** Vue.js 3, Vite, Pinia, Vue Router e jsPDF.

## Funcionalidades

- Registro de retiradas e entregas de cilindros.
- Protocolos sequenciais (`R-0001` retirada / `D-0001` devolução).
- Comprovantes em PDF para impressão.
- Assinatura do cliente na tela (dedo ou mouse).
- Seleção rápida dos cilindros em grade: CO2 (kg), Oxigênio (m³) e Nitrogênio (m³), com tamanhos pré-definidos.
- Controle de usuários.
- Layout responsivo para computador e celular.

## Estrutura

```
ControleGas/
└── frontend/
```

## Status

🚧 Protótipo em desenvolvimento.
