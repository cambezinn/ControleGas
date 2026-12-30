// Reabrir uma operação concluída: senha, motivo, correção, assinatura e comprovante.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { assinar, botao, CELULAR, comprovante, perderResposta, preparar, salvar, semRolagemLateral, visivel, CO2 } from './apoio.mjs'
import { SENHA, USUARIOS } from '../servidor.mjs'

const { s, entrar, ir, retirada, sql } = await preparar()
const op = async (n) => (await sql('select * from operacoes where numero = $1', [n]))[0]
const devolucao = async (n) => (await sql("select * from etapas where operacao_numero = $1 and tipo = 'D'", [n]))[0]
const concluir = (n) =>
  s.rpc(USUARIOS.operador, 'registrar_entrega', {
    p_numero: n, p_data: new Date().toISOString(), p_linhas: JSON.stringify(CO2), p_observacao: '', p_assinatura_path: '',
  })
const p = await entrar('admin', { ...CELULAR })
const caixa = p.getByRole('dialog')
async function pedir(n, motivo, senha) {
  await ir(p, `/operacoes/${n}`)
  await botao(p, 'Reabrir').click()
  await p.fill('#reabrir-motivo', motivo)
  await p.fill('#reabrir-senha', senha)
  await caixa.getByRole('button', { name: 'Reabrir' }).click()
}
async function finalizar() {
  await salvar(p)
  await botao(p, 'Finalizar').click()
  return comprovante(p)
}

await retirada(USUARIOS.operador, 'Bar do José')
await ir(p, '/operacoes/1/entrega')
await assinar(p)
await finalizar()
const original = await devolucao(1)

test('operador não vê Reabrir', async () => {
  const o = await entrar('operador')
  await ir(o, '/operacoes/1')
  await botao(o, 'Comprovante D').waitFor()
  assert.equal(await botao(o, 'Reabrir').count(), 0)
})

test('sem motivo ou com a senha errada não reabre, e a sessão continua', async () => {
  await pedir(1, '', SENHA)
  await visivel(p, 'Informe o motivo.')
  await p.fill('#reabrir-motivo', 'Observação errada')
  await p.fill('#reabrir-senha', 'errada')
  await caixa.getByRole('button', { name: 'Reabrir' }).click()
  await visivel(p, 'Senha incorreta.')
  assert.ok(await semRolagemLateral(p))
  if (process.env.FOTOS) await p.screenshot({ path: `${process.env.FOTOS}/reabrir.png` })
  assert.equal((await op(1)).status, 'concluida')
  await botao(p, 'Cancelar').click()
  await p.reload()
  await botao(p, 'Reabrir').waitFor()
})

test('reabre, já vem preenchida, e mudar só a observação mantém a assinatura', async () => {
  const sessao = () => p.evaluate(() => Object.entries(localStorage).filter(([k]) => /auth/.test(k)).join())
  const antes = await sessao()
  await pedir(1, 'Observação errada', SENHA)
  await p.locator('.sig-preview img').waitFor()
  assert.equal(await sessao(), antes, 'a sessão do app não é trocada')
  await visivel(p, 'Reaberta por Chefe')
  if (process.env.FOTOS) await p.screenshot({ path: `${process.env.FOTOS}/corrigir.png`, fullPage: true })
  await p.fill('#notes', 'Observação certa')
  assert.equal(await p.getByText('O cliente assinou antes').count(), 0)
  assert.match(await finalizar(), /D-0001/)
  const d = await devolucao(1)
  assert.equal(d.observacao, 'Observação certa')
  assert.equal(d.assinatura_path, original.assinatura_path)
  assert.deepEqual(d.assinado_em, original.assinado_em)
  await visivel(p, 'Corrigida em')
})

test('o comprovante avisa que substitui o anterior', async () => {
  await botao(p, 'Comprovante D').click()
  await p.locator('.viewer .pdf-page').first().waitFor()
  const [d] = await Promise.all([p.waitForEvent('download'), p.locator('.viewer').getByRole('button', { name: 'Baixar' }).click()])
  assert.match(fs.readFileSync(await d.path(), 'latin1'), /Corrigido em .*Substitui o comprovante D-0001 anterior/)
  await p.locator('.viewer .state').waitFor({ state: 'detached' })
  if (process.env.FOTOS) await p.locator('.viewer .pdf-page').first().screenshot({ path: `${process.env.FOTOS}/pdf.png` })
  await p.click('.close-btn')
})

test('mudar a quantidade derruba a assinatura e avisa; reaberta não tem Excluir', async () => {
  await pedir(1, 'Quantidade errada', SENHA)
  await p.locator('.sig-preview img').waitFor()
  await ir(p, '/operacoes/1')
  await visivel(p, 'Quantidade errada')
  assert.equal(await botao(p, 'Excluir').count(), 0)
  await p.getByRole('link', { name: 'Corrigir devolução' }).click()
  await p.locator('.sig-preview img').waitFor()
  await p.getByRole('button', { name: /^Aumentar CO2/ }).first().click()
  await visivel(p, 'O cliente assinou antes')
  await finalizar()
  const d = await devolucao(1)
  assert.equal(d.linhas[0].quantity, 2)
  assert.equal(d.assinatura_path, null)
})

test('resposta perdida: tentar de novo reconhece que já reabriu', async () => {
  await concluir(await retirada(USUARIOS.operador, 'Sinal ruim'))
  await perderResposta(p, 'reabrir_operacao')
  await pedir(2, 'Teste de rede', SENHA)
  await visivel(p, 'Sem conexão')
  await caixa.getByRole('button', { name: 'Reabrir' }).click()
  await visivel(p, 'Corrigir devolução')
  assert.equal((await sql('select 1 from operacoes_historico where operacao_numero = 2')).length, 1)
})

test('alterada por outra pessoa antes de confirmar: avisa e atualiza', async () => {
  await concluir(await retirada(USUARIOS.operador, 'Disputada'))
  await ir(p, '/operacoes/3')
  await botao(p, 'Reabrir').click()
  await s.rpc(USUARIOS.suporte, 'reabrir_operacao', { p_numero: 3, p_motivo: 'Antes', p_versao: 2 }, { amr: [{ method: 'password', timestamp: Date.now() / 1000 }] })
  await concluir(3)
  await p.fill('#reabrir-motivo', 'Depois')
  await p.fill('#reabrir-senha', SENHA)
  await caixa.getByRole('button', { name: 'Reabrir' }).click()
  await visivel(p, 'foi alterada depois')
  assert.equal((await op(3)).status, 'concluida')
})
