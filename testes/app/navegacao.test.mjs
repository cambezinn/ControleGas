// Botão voltar, saída sem salvar, recarregar a página e versão nova publicada.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { abrirAssinatura, assinar, botao, cilindro, comprovante, preparar, riscar, salvar, visivel, CELULAR } from './apoio.mjs'

const { s, entrar, ir, sql } = await preparar()
const rota = (p) => p.evaluate(() => location.hash)
const novaPreenchida = async (p, nome) => {
  await p.getByRole('link', { name: 'Nova retirada' }).first().click()
  await p.fill('#client', nome)
  await cilindro(p)
}

test('celular: voltar durante a assinatura fecha só a assinatura', async () => {
  const p = await entrar('operador', CELULAR)
  await novaPreenchida(p, 'Voltar')
  await abrirAssinatura(p)
  await riscar(p)
  await p.goBack()
  await p.locator('.sig-canvas').waitFor({ state: 'detached' })
  assert.equal(await rota(p), '#/operacoes/nova')
  assert.equal(await p.inputValue('#client'), 'Voltar')
  assert.equal(await p.locator('.added li').count(), 1)
})

test('voltar com alterações pergunta; continuar mantém e sair descarta', async () => {
  const p = await entrar()
  await novaPreenchida(p, 'Rascunho')
  await p.goBack()
  await visivel(p, 'Sair sem salvar?')
  await botao(p, 'Continuar preenchendo').click()
  assert.equal(await rota(p), '#/operacoes/nova')
  assert.equal(await p.inputValue('#client'), 'Rascunho')
  await p.goBack()
  await visivel(p, 'Sair sem salvar?')
  await p.goBack() // voltar de novo só fecha a pergunta
  await p.locator('.dialog').waitFor({ state: 'detached' })
  assert.equal(await p.inputValue('#client'), 'Rascunho')
  await p.goBack()
  await botao(p, 'Sair sem salvar').click()
  await p.waitForURL('**/#/operacoes')
  await p.getByRole('link', { name: 'Nova retirada' }).first().click()
  assert.equal(await p.inputValue('#client'), '')
  await p.goBack() // nada preenchido: sai direto
  await p.waitForURL('**/#/operacoes')
})

test('voltar com o comprovante aberto fecha só o comprovante; formulário salvo não volta', async () => {
  const p = await entrar()
  await novaPreenchida(p, 'Com PDF')
  await salvar(p)
  await p.locator('.viewer .pdf-page').first().waitFor()
  const aqui = await rota(p)
  await p.goBack()
  await p.locator('.viewer').waitFor({ state: 'detached' })
  assert.equal(await rota(p), aqui)
  await p.goBack()
  await p.waitForURL('**/#/operacoes')
  await p.getByRole('link', { name: 'Nova retirada' }).first().click()
  assert.equal(await p.inputValue('#client'), '')
})

test('recarregar sem querer recupera tudo, inclusive a assinatura; dá para descartar', async () => {
  const p = await entrar()
  await novaPreenchida(p, 'Recarregou')
  await assinar(p)
  await p.reload()
  await visivel(p, 'Recuperamos o que você estava preenchendo.')
  assert.equal(await p.inputValue('#client'), 'Recarregou')
  assert.equal(await p.locator('.added li').count(), 1)
  assert.ok(await p.locator('.sig-preview').isVisible())
  await botao(p, 'Descartar').click()
  assert.equal(await p.inputValue('#client'), '')
  await p.reload()
  await p.locator('#client').waitFor()
  assert.equal(await p.getByText('Recuperamos').count(), 0)
})

test('recarregar depois de uma resposta perdida não duplica a retirada', async () => {
  const p = await entrar()
  await novaPreenchida(p, 'Perdida e recarregada')
  await p.route('**/rpc/criar_retirada', async (r) => {
    await r.fetch()
    await r.abort('connectionreset')
  })
  await salvar(p)
  await p.locator('.erro-salvar').waitFor()
  await p.unroute('**/rpc/criar_retirada')
  await p.reload()
  await visivel(p, 'Recuperamos')
  await salvar(p)
  await comprovante(p)
  assert.equal((await sql("select 1 from operacoes where cliente_nome = 'Perdida e recarregada'")).length, 1)
})

test('sair da conta com alterações também pergunta', async () => {
  const p = await entrar()
  await novaPreenchida(p, 'Vai sair')
  await botao(p, 'Sair').click()
  await botao(p, 'Continuar preenchendo').click()
  assert.equal(await p.inputValue('#client'), 'Vai sair')
  await botao(p, 'Sair').click()
  await botao(p, 'Sair sem salvar').click()
  await p.locator('#login').waitFor()
})

// Publicação nova: os arquivos das telas da versão antiga deixam de existir.
const semArquivo = (p, nome) => p.route(new RegExp(`/assets/${nome}`), (r) => r.fulfill({ status: 404, body: '' }))

test('versão nova: recarrega sozinho, abre a tela pedida e avisa', async () => {
  const p = await entrar()
  await semArquivo(p, 'PickupFormView.*js')
  p.on('request', (r) => r.isNavigationRequest() && p.unrouteAll()) // depois de recarregar, a versão nova existe
  await p.getByRole('link', { name: 'Nova retirada' }).first().click()
  await visivel(p, 'O aplicativo foi atualizado')
  await p.locator('#client').waitFor()
})

test('arquivo que nunca aparece: não recarrega sem parar', async () => {
  const p = await entrar()
  let cargas = 0
  p.on('load', () => cargas++)
  await semArquivo(p, 'PickupFormView.*js')
  await p.getByRole('link', { name: 'Nova retirada' }).first().click()
  await visivel(p, 'Aguarde um minuto e recarregue a página')
  await p.waitForTimeout(1500)
  assert.equal(cargas, 1)
})

test('sem internet ao abrir uma tela: avisa e continua no app', async () => {
  const p = await entrar()
  await p.context().setOffline(true)
  await p.getByRole('link', { name: 'Nova retirada' }).first().click()
  await visivel(p, 'Sem conexão. Verifique a internet')
  assert.ok(await p.locator('.nav').isVisible())
})

test('versão nova ao gerar o comprovante: a retirada fica salva e o aviso é claro', async () => {
  const p = await entrar()
  await novaPreenchida(p, 'PDF antigo')
  await semArquivo(p, '(jspdf|pdf).*js')
  await salvar(p)
  await visivel(p, 'registrada, mas o PDF não abriu')
  assert.equal((await sql("select 1 from operacoes where cliente_nome = 'PDF antigo'")).length, 1)
  assert.ok(s.url)
})
