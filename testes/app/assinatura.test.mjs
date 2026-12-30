// A assinatura só vale para o que foi assinado, e nunca some em silêncio.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assinar, botao, cilindro, comprovante, perderResposta, preparar, salvar, visivel, CO2 } from './apoio.mjs'
import { USUARIOS } from '../servidor.mjs'

const { s, abrir, entrar, ir, sql, retirada } = await preparar()
const p = await entrar()
const etapa = async (n, tipo = 'R') => (await sql('select * from etapas where operacao_numero = $1 and tipo = $2', [n, tipo]))[0]
const numeroDe = async (nome) => (await sql('select numero from operacoes where cliente_nome = $1', [nome])).map((o) => Number(o.numero))
const nova = async (nome) => {
  await ir(p, '/operacoes/nova')
  await p.fill('#client', nome)
  await cilindro(p)
}
const porFora = (n, versao, linhas = CO2) =>
  s.rpc(USUARIOS.admin, 'editar_retirada', {
    p_numero: n, p_cliente_nome: 'Cliente', p_prontosoft_id: null, p_endereco: '', p_data: new Date().toISOString(),
    p_linhas: JSON.stringify(linhas), p_observacao: '', p_assinatura_path: '', p_versao: versao,
  })

test('retirada: assinou depois de uma resposta perdida e a assinatura é gravada', async () => {
  await nova('Assinou depois')
  await perderResposta(p, 'criar_retirada')
  await salvar(p)
  await p.locator('.erro-salvar').waitFor()
  await assinar(p)
  await salvar(p)
  await comprovante(p)
  const ns = await numeroDe('Assinou depois')
  assert.equal(ns.length, 1)
  assert.ok((await etapa(ns[0])).assinatura_path)
})

test('devolução: assinou depois de uma resposta perdida e o app não finge que gravou', async () => {
  const n = await retirada(USUARIOS.operador, 'Cliente')
  await ir(p, `/operacoes/${n}/entrega`)
  await perderResposta(p, 'registrar_entrega')
  await salvar(p)
  await botao(p, 'Finalizar').click()
  await p.locator('.alert-error').waitFor()
  await assinar(p)
  await salvar(p)
  await botao(p, 'Finalizar').click()
  await visivel(p, 'sem as últimas alterações desta tela')
  await ir(p, '/operacoes')
  await botao(p, 'Sair sem salvar').click()
})

test('edição só para assinar: mudança ou devolução feita por outra pessoa não vira "atualizada"', async () => {
  const n = await retirada(USUARIOS.operador, 'Cliente')
  await ir(p, `/operacoes/${n}/retirada`)
  await assinar(p)
  await porFora(n, 1)
  await salvar(p)
  await visivel(p, 'Esta retirada foi alterada depois')
  await botao(p, 'Ver versão salva').click()
  await botao(p, 'Manter a minha').click()
  await s.rpc(USUARIOS.admin, 'registrar_entrega', {
    p_numero: n, p_data: new Date().toISOString(), p_linhas: JSON.stringify(CO2), p_observacao: '', p_assinatura_path: '',
  })
  await salvar(p)
  await visivel(p, 'A devolução já foi registrada')
  await ir(p, '/operacoes')
  await botao(p, 'Sair sem salvar').click()
})

test('mudar os cilindros depois de assinar, antes de salvar, também pede nova assinatura', async () => {
  await nova('Mudou antes de salvar')
  await assinar(p)
  await cilindro(p, '20')
  await visivel(p, 'O cliente assinou antes desta alteração')
  await salvar(p)
  await botao(p, 'Salvar sem assinatura').click()
  await comprovante(p)
  const [n] = await numeroDe('Mudou antes de salvar')
  assert.equal((await etapa(n)).assinatura_path, null)
})

test('devolução: mudar os cilindros depois de assinar avisa e grava sem a assinatura', async () => {
  const n = await retirada(USUARIOS.operador, 'Cliente')
  await ir(p, `/operacoes/${n}/entrega`)
  await assinar(p)
  await cilindro(p, '20')
  await visivel(p, 'O cliente assinou antes desta alteração')
  await salvar(p)
  await botao(p, 'Finalizar').click()
  await comprovante(p)
  assert.equal((await etapa(n, 'D')).assinatura_path, null)
})

test('rascunho recuperado sobre versão nova: a assinatura antiga não volta a valer', async () => {
  await nova('Cliente')
  await assinar(p)
  await salvar(p)
  await comprovante(p)
  const n = Math.max(...(await numeroDe('Cliente')))
  await ir(p, `/operacoes/${n}/retirada`)
  await p.locator('.sig-preview').waitFor()
  await cilindro(p, '20')
  await porFora(n, 1, [{ ...CO2[0], quantity: 9 }])
  await p.waitForTimeout(500)
  await p.reload()
  await visivel(p, 'Esta retirada foi alterada depois')
  await botao(p, 'Ver versão salva').click()
  await botao(p, 'Manter a minha').click()
  await p.locator('.sig-empty').waitFor()
  await salvar(p)
  await p.waitForURL(`**/#/operacoes/${n}`)
  assert.equal((await etapa(n)).assinatura_path, null)
})

test('voltar durante o salvamento: espera terminar e o próximo registro não se perde', async () => {
  await ir(p, '/operacoes')
  await p.locator('.row.item').first().waitFor()
  await nova('Rede lenta')
  await p.route('**/rpc/criar_retirada', async (r) => {
    await new Promise((ok) => setTimeout(ok, 1200))
    await r.continue()
  })
  await salvar(p)
  await p.goBack()
  await visivel(p, 'Salvando. Aguarde um momento.')
  await comprovante(p)
  await p.unroute('**/rpc/criar_retirada')
  assert.match(await p.evaluate(() => location.hash), /^#\/operacoes\/\d+$/)
  await nova('Depois da lenta')
  await salvar(p)
  await comprovante(p)
  assert.equal((await numeroDe('Depois da lenta')).length, 1)
})

test('aba fechada no meio do envio: ao voltar, o que mudou depois é gravado', async () => {
  await nova('Aba fechada')
  let copia
  await p.route('**/rpc/criar_retirada', async (r) => {
    await r.fetch()
    copia = await p.evaluate(() => [{ ...localStorage }, { ...sessionStorage }])
    await r.abort('connectionreset')
  })
  await salvar(p)
  await p.locator('.erro-salvar').waitFor()
  await p.unroute('**/rpc/criar_retirada')
  const q = await abrir()
  await q.goto(s.url)
  await q.evaluate(([l, ss]) => {
    Object.assign(localStorage, l)
    Object.assign(sessionStorage, ss)
  }, copia)
  await q.reload()
  await q.waitForURL('**/#/operacoes')
  await ir(q, '/operacoes/nova')
  await visivel(q, 'Recuperamos')
  await q.fill('#address', 'Endereço novo')
  await salvar(q)
  await comprovante(q)
  const o = await sql("select endereco from operacoes where cliente_nome = 'Aba fechada'")
  assert.deepEqual(o, [{ endereco: 'Endereço novo' }])
})

test('entrar de novo com sinal ruim não apaga o rascunho', async () => {
  const q = await entrar()
  await ir(q, '/operacoes/nova')
  await q.fill('#client', 'Guardado')
  await q.waitForTimeout(500)
  await q.evaluate(() => {
    const k = Object.keys(localStorage).find((x) => x.endsWith('-auth-token'))
    localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)), expires_at: 1, refresh_token: 'vencido' }))
  })
  await q.reload()
  await visivel(q, 'Sua sessão expirou')
  await q.route('**/rest/v1/perfis*', (r) => r.abort())
  await q.fill('#login', 'operador')
  await q.fill('#password', 'senha-teste')
  await q.click('button[type=submit]')
  await visivel(q, 'Não foi possível carregar seu perfil')
  await q.unroute('**/rest/v1/perfis*')
  await q.click('button[type=submit]')
  await visivel(q, 'Recuperamos')
  assert.equal(await q.inputValue('#client'), 'Guardado')
})
