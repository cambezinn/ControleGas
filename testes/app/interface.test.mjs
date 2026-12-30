// Detalhes de tela que já falharam: lista no tablet, texto longo, cilindro pendente, comprovante e teclado.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { abrirAssinatura, assinar, botao, cilindro, comprovante, preparar, salvar, semRolagemLateral, visivel, CO2 } from './apoio.mjs'
import { USUARIOS } from '../servidor.mjs'

const { s, entrar, ir, retirada, sql } = await preparar()
const LINK = `https://maps.exemplo.com/${'a1b2c3d4'.repeat(20)}`
const longa = await retirada(USUARIOS.admin, 'N'.repeat(150))
await s.db.query('update etapas set observacao = $1 where operacao_numero = $2', [LINK, longa])
const comum = await retirada(USUARIOS.operador, 'Distribuidora Central')

test('lista mostra o cliente e a situação em qualquer largura', async () => {
  const p = await entrar()
  for (const width of [320, 768, 820, 960, 1024, 1199, 1200, 1366]) {
    await p.setViewportSize({ width, height: 900 })
    const linha = p.locator('.row.item', { hasText: 'Distribuidora Central' })
    const [cliente, status, cartao] = await Promise.all(['.client', '.status'].map((c) => linha.locator(c).boundingBox()).concat(p.locator('.card.list').boundingBox()))
    assert.ok(cliente.width >= 140, `cliente com ${cliente.width}px em ${width}`)
    assert.ok(status.x + status.width <= cartao.x + cartao.width, `situação cortada em ${width}`)
  }
})

test('texto longo sem espaços não alarga a página nem o diálogo', async () => {
  const p = await entrar('admin')
  for (const width of [320, 390, 1366]) {
    await p.setViewportSize({ width, height: 800 })
    for (const rota of [`/operacoes/${longa}`, `/operacoes/${longa}/entrega`, `/operacoes/${longa}/retirada`]) {
      await ir(p, rota)
      await p.locator('.page h1').first().waitFor()
      await p.locator('.stage-actions, form').first().waitFor()
      assert.ok(await semRolagemLateral(p), `${rota} em ${width}px`)
    }
    await ir(p, `/operacoes/${longa}`)
    await p.locator('.stage-actions .btn-danger-outline').click()
    const r = await p.locator('.dialog .btn-danger-outline').boundingBox()
    assert.ok(r.x >= 0 && r.x + r.width <= width)
    await p.keyboard.press('Escape')
  }
})

test('cilindro escolhido e não adicionado: avisa em vez de registrar sem ele; Enter adiciona', async () => {
  const p = await entrar()
  await ir(p, '/operacoes/nova')
  await p.fill('#client', 'Pendente')
  await cilindro(p)
  assert.equal(await p.getByText('Adicione ao menos um cilindro.').count(), 0)
  await p.locator('.size-btn', { hasText: /^\s*20\s*$/ }).click()
  await salvar(p)
  await visivel(p, 'Há um tamanho escolhido que não foi adicionado')
  assert.equal((await sql("select 1 from operacoes where cliente_nome = 'Pendente'")).length, 0)
  for (const ruim of ['2.7', '0', '-5', '']) {
    await p.fill('.step-value', ruim)
    await p.click('.add')
    await visivel(p, 'Informe um número inteiro')
    assert.equal(await p.locator('.added li').count(), 1)
  }
  await p.fill('.step-value', '3')
  await p.locator('.step-value').press('Enter')
  assert.equal(await p.locator('.added li').count(), 2)
  await salvar(p)
  await comprovante(p)
  const [{ linhas }] = await sql("select linhas from etapas join operacoes on numero = operacao_numero where cliente_nome = 'Pendente'")
  assert.deepEqual(linhas.map((l) => l.quantity), [1, 3])
})

test('comprovante sai com o que está gravado agora, não com a tela antiga', async () => {
  const p = await entrar()
  await ir(p, `/operacoes/${comum}`)
  await visivel(p, 'Distribuidora Central')
  await s.rpc(USUARIOS.admin, 'editar_retirada', {
    p_numero: comum, p_cliente_nome: 'Distribuidora Central Nova', p_prontosoft_id: null, p_endereco: '', p_data: new Date().toISOString(),
    p_linhas: JSON.stringify(CO2), p_observacao: '', p_assinatura_path: '', p_versao: 1,
  })
  await p.getByRole('button', { name: 'Comprovante R' }).click()
  await p.locator('.viewer .pdf-page').first().waitFor()
  assert.match(await p.locator('.bar-text').innerText(), /Central Nova/)
  await p.click('.close-btn')
  await visivel(p, 'Distribuidora Central Nova')
})

test('teclado: Tab não sai da janela, Esc fecha e o foco volta', async () => {
  const p = await entrar('admin')
  await ir(p, '/operacoes/nova')
  await p.fill('#client', 'Teclado')
  await botao(p, 'Sair').click()
  await visivel(p, 'Sair sem salvar?')
  assert.equal(await p.evaluate(() => document.activeElement.innerText), 'Continuar preenchendo')
  for (let i = 0; i < 6; i++) {
    await p.keyboard.press('Tab')
    assert.ok(await p.evaluate(() => !document.getElementById('app').contains(document.activeElement)))
  }
  await p.keyboard.press('Escape')
  await p.locator('.dialog').waitFor({ state: 'detached' })
  assert.equal(await p.evaluate(() => document.activeElement.innerText.trim()), 'Sair')
  await abrirAssinatura(p)
  await p.keyboard.press('Escape')
  await p.locator('.sig-canvas').waitFor({ state: 'detached' })
  await assinar(p)
  assert.equal(await p.evaluate(() => document.getElementById('app').inert || document.documentElement.classList.contains('no-scroll')), false)
})
