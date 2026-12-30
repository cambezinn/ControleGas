// Lista (páginas, busca, filtros) e tamanho da assinatura.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { abrirAssinatura, assinar, cilindro, comprovante, preparar, riscar, salvar, CO2 } from './apoio.mjs'
import { USUARIOS } from '../servidor.mjs'

const { s, entrar, ir, retirada } = await preparar()
for (let i = 1; i <= 120; i++) {
  await retirada(USUARIOS.admin, i === 7 ? 'Desconto 50% "Bar", (Centro)' : i === 8 ? 'José da Conceição' : i % 10 ? `Cliente ${i}` : `Padaria ${i}`)
  if (i <= 30) {
    await s.rpc(USUARIOS.admin, 'registrar_entrega', {
      p_numero: i, p_data: new Date().toISOString(), p_linhas: JSON.stringify(CO2), p_observacao: '', p_assinatura_path: '',
    })
  }
}
const linhas = (p, n) => p.waitForFunction((k) => document.querySelectorAll('.row.item').length === k, n)

test('lista: páginas, contagens, busca e filtro', async () => {
  const p = await entrar()
  await linhas(p, 50)
  assert.deepEqual(await p.locator('.count').allInnerTexts(), ['120', '90', '30'])
  const mais = p.getByRole('button', { name: 'Carregar mais' })
  await mais.click()
  await linhas(p, 100)
  await mais.click()
  await linhas(p, 120)
  assert.equal(new Set(await p.locator('.num').allInnerTexts()).size, 120)
  const busca = p.locator('input[type=search]')
  for (const [texto, n] of [
    ['padaria', 12], ['R-0045', 1], ['jose da conceicao', 1], ['JOSÉ', 1], ['50%', 1], ['"Bar", (C', 1], ['_', 0],
  ]) {
    await busca.fill(texto)
    await linhas(p, n).catch(() => assert.fail(`busca "${texto}" devia achar ${n}`))
  }
  await busca.fill('padaria')
  await p.getByRole('tab', { name: /Concluídas/ }).click()
  await linhas(p, 3)
  await busca.fill('')
  await linhas(p, 30)
})

for (const [nome, opt] of [
  ['celular 3x', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }],
  ['tablet', { viewport: { width: 768, height: 1024 }, deviceScaleFactor: 2 }],
  ['1920', { viewport: { width: 1920, height: 1080 } }],
  ['2560', { viewport: { width: 2560, height: 1440 } }],
]) {
  test(`assinatura em ${nome}: tamanho padrão e bem abaixo do limite`, async () => {
    const p = await entrar('operador', opt)
    await ir(p, '/operacoes/nova')
    await p.fill('#client', `Assinatura ${nome}`)
    await cilindro(p)
    await abrirAssinatura(p)
    for (let i = 0; i < 12; i++) await riscar(p)
    await p.locator('.sig-bar .btn-success').click()
    await p.locator('.sig-preview img').waitFor()
    await salvar(p)
    await comprovante(p)
    const png = [...s.arquivos.values()].at(-1)
    assert.ok(png.readUInt32BE(16) <= 900 && png.readUInt32BE(20) <= 360, `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`)
    assert.ok(png.length < 150_000, `${Math.round(png.length / 1024)} KB`)
  })
}
