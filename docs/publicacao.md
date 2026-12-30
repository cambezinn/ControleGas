# Publicação e operação

Guia para colocar o app no ar, atualizar, fazer backup e resolver problemas.
Troque `<REF-DO-PROJETO>`, `<PASTA-DE-BACKUP>` e `<NOME-NO-PAGES>` pelos valores reais **só na hora de usar**: este repositório é público.

## 1. Antes de publicar: a ordem importa

1. **Backup** (seção 5). O botão "Gerar backup" só existe depois desta versão. Se o banco ainda não tem operações, não há o que perder (os clientes voltam pela sincronização) e dá para seguir. Se já tem, use antes a cópia técnica da seção 5.
2. **Migração do banco**, na raiz do projeto. Confira a lista antes de aplicar:
   ```bash
   npx supabase db push --remote --dry-run   # só mostra o que falta aplicar
   npx supabase db push --remote             # aplica
   ```
   As migrações desta versão são `20261230120000_integridade_operacoes.sql`, `20261230130000_backup.sql` e `20261230140000_reabrir_operacao.sql`.
3. **Só depois, o app** (seção 2).

O app anterior continua funcionando com o banco novo. O contrário não vale: **o app novo não grava retiradas nem devoluções com o banco antigo**.

## 2. Publicar no Cloudflare Pages

| Configuração | Valor |
|---|---|
| Pasta raiz (Root directory) | `frontend` |
| Comando de build | `npm run build` |
| Pasta de saída (Build output) | `dist` |
| Branch de produção | `main` |
| Node | arquivo `frontend/.nvmrc`; se o log do build mostrar outra versão, crie `NODE_VERSION` com o mesmo valor |
| Variáveis | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` |

- As variáveis entram no app **durante o build**: se mudar uma, publique de novo. Use só a chave *publishable*. A chave secreta do Supabase e a `PRONTOSOFT_KEY` nunca vão para a Cloudflare.
- Os endereços usam `#`, então não é preciso `_redirects`.

**Opção A: pelo GitHub (recomendada).** Conecte o repositório no painel; cada envio para a `main` publica sozinho. O dono do repositório precisa autorizar a Cloudflare. O Pages instala as dependências antes do build. Para exigir exatamente as versões do `package-lock.json`, defina `SKIP_DEPENDENCY_INSTALL=1` e use o comando `npm ci && npm run build`.

**Opção B: direto do computador.** O build usa os valores do seu `frontend/.env.local`:
```bash
cd frontend
npm ci
npm run build
npx wrangler pages deploy dist --project-name <NOME-NO-PAGES>
```
Um projeto criado assim **não pode ser ligado ao GitHub depois**; seria preciso criar outro.

Referências: [build](https://developers.cloudflare.com/pages/configuration/build-configuration/), [pasta raiz](https://developers.cloudflare.com/pages/configuration/monorepos/), [Node e dependências](https://developers.cloudflare.com/pages/configuration/build-image/), [envio direto](https://developers.cloudflare.com/pages/get-started/direct-upload/).

## 3. Conferir depois de publicar

Faça em um Android e um iPhone reais, no 4G e no Wi-Fi, antes de liberar para a equipe:

- [ ] Entrar, sair e errar a senha de propósito.
- [ ] Registrar uma retirada com assinatura; abrir, compartilhar e baixar o comprovante.
- [ ] Ver a mesma operação em outro aparelho e registrar a devolução por ele.
- [ ] Usar o voltar do celular com a assinatura aberta e com o PDF aberto.
- [ ] Ligar o modo avião ao salvar: deve avisar e manter o que foi digitado.
- [ ] Buscar um cliente com e sem acento.
- [ ] Atualizar a lista de clientes em Configurações.
- [ ] Gerar um backup em Configurações, baixar e conferir com `npm run preparar-restauracao` (seção 5).
- [ ] No dia seguinte, conferir se a atualização das 6h rodou (seção 6).

Os testes gastam números de protocolo e ficam no banco de verdade. Combine antes quem limpa.

## 4. Atualizar e voltar atrás

**Atualizar:** se houver migração nova, repita a seção 1; depois publique o app.

**Voltar o app:** no Pages, abra *Deployments*, escolha uma publicação de produção anterior e use *Rollback*. A troca é imediata ([documentação](https://developers.cloudflare.com/pages/configuration/rollbacks/)). Publicações de teste (*preview*) não servem para isso, e na primeira publicação ainda não há para onde voltar. Os dados do banco não mudam.

**Banco: não existe volta automática.** Se uma migração der problema:
1. Se ela **falhou ao aplicar**, não publique o app e guarde a mensagem de erro.
2. Se **aplicou e apareceu um defeito**, volte o app e corrija com uma migração nova. Nunca edite nem apague uma já aplicada.
3. **Restaurar backup é o último recurso**: perde tudo o que foi registrado depois dele.

## 5. Backup e recuperação

O sistema fica no plano gratuito do Supabase, que [não faz backup automático](https://supabase.com/kb/faqs/platform/free-plan-backups) e [pausa o projeto após 1 semana sem uso](https://supabase.com/pricing). **O único backup é o que alguém gerar e guardar.** O que for registrado depois do último backup se perde em um desastre. Sugestão: gerar no fim de cada dia com movimento e sempre antes de uma migração.

### Gerar

1. Entre como administrador, de preferência em um computador, e abra **Configurações → Backup**.
2. Toque em **Gerar backup** e mantenha o app aberto até aparecer "Backup pronto".
3. Toque em **Baixar arquivo**. O nome traz data, hora e versão do formato: `backup-controlegas-2026-12-30-18h05-v1.zip`.
4. Guarde em local protegido, fora do repositório e fora do Supabase. O arquivo tem dados de clientes e assinaturas.

Se algo falhar, nenhum arquivo é oferecido: gere de novo. Nada no sistema é alterado.

### O que entra e o que fica de fora

| Entra | Fica de fora | Como volta |
|---|---|---|
| Retiradas e devoluções, itens, quantidades, protocolos e numeração | Senhas | Cada conta recebe uma senha nova |
| Histórico de alterações e exclusões | Comprovantes em PDF | O app gera de novo, iguais, a partir dos dados |
| Assinaturas em uso e as antigas citadas no histórico | Assinaturas enviadas para um registro que não foi salvo | Não voltam (não pertencem a nenhuma operação) |
| Clientes e data da última sincronização | Tabelas, regras de acesso e funções | Estão no repositório |
| Contas: nome, login, papel e situação | Chaves, segredos e agendamento | Recriar (passos abaixo) |

- O backup é um retrato de um instante: o que for registrado durante a geração entra só no próximo.
- Os comprovantes saem iguais com a mesma versão do app. Se o modelo do PDF mudar, os antigos passam a sair no modelo novo, como já acontece hoje.
- Contas que não aparecem na tela de usuários de quem gerou não entram na lista. Os registros feitos por elas voltam com o nome, sem o vínculo.
- Os registros de acesso do Supabase (logs) não entram.

### Recuperar

Sempre em um projeto Supabase **novo**. O SQL se recusa a rodar em um banco que já tenha operações.

1. **Conferir e preparar** (não se conecta a nada):
   ```bash
   cd frontend
   npm ci
   npm run preparar-restauracao -- <ARQUIVO.zip> <PASTA-NOVA>
   ```
   Se o arquivo estiver incompleto ou alterado, o comando avisa e para. Se estiver íntegro, a pasta recebe `restaurar.sql`, `conferir.sql`, `contas.txt` e `assinaturas/`.
2. **Criar o projeto novo** e aplicar a estrutura, na raiz do repositório. `<REF-NOVO>` é o do projeto novo; confira duas vezes.
   ```bash
   npx supabase link --project-ref <REF-NOVO>
   npx supabase db push --remote
   npx supabase functions deploy admin-usuarios --use-api
   npx supabase functions deploy sync-clientes --use-api
   npx supabase secrets set PRONTOSOFT_KEY=<CHAVE>
   ```
3. **Criar as contas** de `contas.txt` no painel: *Authentication → Users → Add user*, com senhas novas e *Auto Confirm User* marcado. Desligue também o cadastro público (*Authentication → Sign In / Providers*).
4. **Restaurar os dados**, da raiz do repositório:
   ```bash
   npx supabase db query --remote --file <PASTA-NOVA>/restaurar.sql
   ```
   Também dá para colar o conteúdo no *SQL Editor*, se o arquivo for pequeno, ou usar `psql -f` com a conexão do painel, se for grande. Se faltar uma conta, ele diz qual e não grava nada.
5. **Enviar as assinaturas**: no painel, *Storage → assinaturas*, arraste os arquivos de dentro da pasta `assinaturas` (não a pasta).
6. **Conferir**: rode `conferir.sql` no *SQL Editor*. Todas as linhas devem mostrar `OK`.
7. **Refazer o agendamento** das 6h, que ainda aponta para o projeto antigo. No *SQL Editor*:
   ```sql
   select cron.schedule('sync-clientes', '0 9 * * *', $$
     select net.http_post(
       url     := 'https://<REF-NOVO>.supabase.co/functions/v1/sync-clientes',
       headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token',
                    (select decrypted_secret from vault.decrypted_secrets where name = 'sync_clientes_cron_token')),
       body    := '{}'::jsonb,
       timeout_milliseconds := 120000)
   $$);
   ```
8. **Apontar o app** para o projeto novo: troque `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` no Pages e publique de novo.
9. Entre, abra algumas operações, confira os comprovantes e registre uma retirada: o número deve continuar a sequência.

Os passos 1, 4 e 6 são ensaiados pelos testes automáticos em um banco local. Faça um ensaio completo em um projeto de teste antes de precisar.

### Cópia técnica (alternativa)

Copia o banco inteiro, inclusive as senhas embaralhadas, mas precisa do Docker aberto e não inclui os arquivos de assinatura, que são copiados à parte:
```bash
npx supabase db dump --remote -f <PASTA-DE-BACKUP>/estrutura.sql
npx supabase db dump --remote --data-only --use-copy -f <PASTA-DE-BACKUP>/dados.sql
npx supabase storage cp -r ss:///assinaturas <PASTA-DE-BACKUP>/assinaturas --remote --experimental
```
Restauração: [passo a passo oficial](https://supabase.com/docs/guides/deployment/ci/backups).

## 6. Clientes da ProntoSoft

Todo dia às 6h de Brasília (09:00 UTC), ou pelo botão em Configurações, a função `sync-clientes` baixa os clientes ativos e troca a lista do banco. O sistema só lê a ProntoSoft.

| Situação | O que acontece |
|---|---|
| ProntoSoft fora do ar ou com erro | A lista anterior continua valendo e o erro fica registrado. Não há nova tentativa automática até o dia seguinte; use o botão. |
| Supabase fora do ar às 6h | A atualização daquele dia não roda. Use o botão depois. |
| Dois pedidos ao mesmo tempo | O segundo é ignorado enquanto o primeiro tiver menos de 2 min. |
| Interrompida no meio | A lista não muda. O bloqueio se desfaz em 2 min. |
| Erro em uma das páginas | Nada é gravado: a troca só ocorre com o download completo. |
| ProntoSoft devolve lista incompleta sem indicar erro | **É aceita.** Por isso, acompanhe o total. |

Ninguém é avisado automaticamente. Consultas para acompanhar (SQL Editor do Supabase, só leitura):

```sql
-- Última atualização, total de clientes e último erro.
-- "iniciado_em" preenchido há mais de 2 min = a última tentativa foi interrompida.
select atualizado_em, total, iniciado_em, ultimo_erro, ultimo_erro_em from public.clientes_sync;
```
```sql
-- O agendamento disparou? "succeeded" só quer dizer que o pedido foi enviado.
select start_time, status, return_message from cron.job_run_details order by start_time desc limit 10;
```
```sql
-- Resposta da função (guardada só por cerca de 6 horas). O esperado é status_code 200.
select created, status_code, timed_out, error_msg, content from net._http_response order by created desc limit 10;
```

## 7. Assinaturas sem uso

**Nada é apagado automaticamente.** Ao trocar uma assinatura ou excluir uma operação, a imagem antiga continua guardada, porque faz parte do histórico (`operacoes_historico`). Sobram sem uso só as enviadas para um registro que não chegou a ser salvo.

Esta consulta só lista essas sobras, com mais de 1 dia:

```sql
select f.name, f.created_at
  from storage.objects f
 where f.bucket_id = 'assinaturas'
   and f.created_at < now() - interval '1 day'
   and not exists (select 1 from public.etapas e where e.assinatura_path = f.name)
   and not exists (
     select 1 from public.operacoes_historico h
      where h.dados @> jsonb_build_object('etapas', jsonb_build_array(jsonb_build_object('assinatura_path', f.name)))
   )
 order by f.created_at;
```

Só apague depois de definir por quanto tempo guardar comprovantes e histórico, com backup feito, e pelo painel de Storage (apagar por SQL não remove o arquivo).

### Operações reabertas

Um administrador pode reabrir uma operação concluída em **Reabrir**, com a própria senha e um motivo. A devolução anterior fica no histórico. Para consultar quem reabriu, quando e por quê:

```sql
select operacao_numero, criado_em, alterado_por_nome, motivo
  from public.operacoes_historico where acao = 'reabertura' order by id desc;
```

## 8. Se algo sair do ar

| Serviço | Efeito | O que fazer |
|---|---|---|
| Supabase | Ninguém entra, consulta ou salva | Ver [status.supabase.com](https://status.supabase.com). No plano gratuito, ver no painel se o projeto foi pausado. Anotar em papel e registrar depois com a data certa. |
| ProntoSoft | Só a lista de clientes deixa de atualizar | Continuar: dá para digitar o nome do cliente. |
| Cloudflare | O endereço não abre | Ver [cloudflarestatus.com](https://www.cloudflarestatus.com). Os dados estão a salvo no Supabase. |

Acompanhamento sugerido: toda semana, conferir os clientes (seção 6), o último backup e o uso do Supabase no painel.

## 9. Pendências de segurança (revisão especializada)

Não estão resolvidas só porque o app funciona:

- [ ] Comparar `supabase/config.jsonc` com o painel **antes** de qualquer `supabase config push`, que troca as configurações do painel pelas do arquivo.
- [ ] Definir os cabeçalhos de segurança do site e testá-los com o PDF e a assinatura.
- [ ] Rever a política de senhas.
- [ ] Revisar permissões, chaves e quem acessa os painéis (verificação em duas etapas).
- [ ] Definir por quanto tempo guardar dados de clientes, assinaturas e histórico (LGPD).
