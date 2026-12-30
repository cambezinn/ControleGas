// Nenhuma tela pode rolar para o lado (emulação no Chrome, não aparelhos reais).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cilindro, preparar, semRolagemLateral, CO2 } from './apoio.mjs'
import { USUARIOS } from '../servidor.mjs'

const { s, entrar, ir, retirada } = await preparar()
await retirada(USUARIOS.admin, 'Distribuidora de Bebidas e Conveniência Nome Muito Comprido Ltda.')
await retirada(USUARIOS.admin, 'Cliente 2')
await s.rpc(USUARIOS.admin, 'registrar_entrega', {
  p_numero: 1, p_data: new Date().toISOString(), p_linhas: JSON.stringify(CO2), p_observacao: '', p_assinatura_path: '',
})

// Duas páginas ao mesmo tempo, cada uma com metade das larguras.
test('nenhuma tela rola para o lado, de 320 a 2560 px', () => Promise.all([[320, 390, 1024, 1920], [375, 768, 1366, 2560]].map(conferir)))

async function conferir(larguras) {
  const p = await entrar('admin')
  for (const width of larguras) {
    await p.setViewportSize({ width, height: 800 })
    for (const rota of ['/operacoes', '/operacoes/nova', '/operacoes/1', '/operacoes/2/entrega', '/configuracoes']) {
      await ir(p, rota)
      await p.locator('.page h1').first().waitFor()
      await p.waitForLoadState('networkidle')
      if (rota.endsWith('nova')) await cilindro(p)
      assert.ok(await semRolagemLateral(p), `${rota} em ${width}px`)
      if (rota.endsWith('nova')) {
        await ir(p, '/operacoes')
        await p.getByRole('button', { name: 'Sair sem salvar' }).click()
      }
    }
  }
}
