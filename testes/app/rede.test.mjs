// Internet ruim, envio repetido e duas pessoas na mesma operação.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assinar, botao, cilindro, comprovante, perderResposta, preparar, salvar, visivel, CO2 } from './apoio.mjs'
import { USUARIOS } from '../servidor.mjs'

const { s, entrar, ir, sql, retirada } = await preparar()
const p = await entrar()
const operacoes = (nome) => sql('select * from operacoes where cliente_nome = $1', [nome])
const nova = async (pagina, nome) => {
  await ir(pagina, '/operacoes/nova')
  await pagina.fill('#client', nome)
  await cilindro(pagina)
}
const editarPorFora = (numero, versao, mudanca = {}) =>
  s.rpc(USUARIOS.admin, 'editar_retirada', {
    p_numero: numero, p_cliente_nome: 'Cliente', p_prontosoft_id: null, p_endereco: 'Endereço do outro',
    p_data: new Date().toISOString(), p_linhas: JSON.stringify(CO2), p_observacao: '', p_assinatura_path: '', p_versao: versao, ...mudanca,
  })

test('sem internet ao salvar: avisa, mantém tudo e grava uma vez quando volta', async () => {
  await nova(p, 'Sem sinal')
  await assinar(p)
  await p.fill('#notes', 'minha obs')
  await p.context().setOffline(true)
  await salvar(p)
  await p.locator('.erro-salvar').waitFor()
  assert.equal(await p.inputValue('#notes'), 'minha obs')
  assert.ok(await p.locator('.sig-preview').isVisible())
  assert.equal((await operacoes('Sem sinal')).length, 0)
  await p.context().setOffline(false)
  await salvar(p)
  await comprovante(p)
  assert.equal((await operacoes('Sem sinal')).length, 1)
})

test('gravou mas a resposta se perdeu: tentar de novo não duplica e aplica a mudança', async () => {
  await nova(p, 'Resposta perdida')
  await assinar(p)
  await perderResposta(p, 'criar_retirada')
  await salvar(p)
  await p.locator('.erro-salvar').waitFor()
  assert.equal((await operacoes('Resposta perdida')).length, 1)
  const envios = s.chamadas.filter((c) => c === 'upload').length
  await p.fill('#address', 'mudou antes de tentar de novo')
  await salvar(p)
  await comprovante(p)
  const o = await operacoes('Resposta perdida')
  assert.equal(o.length, 1)
  assert.equal(o[0].endereco, 'mudou antes de tentar de novo')
  assert.equal(s.chamadas.filter((c) => c === 'upload').length, envios, 'assinatura não é reenviada')
})

test('edição e devolução com resposta perdida concluem na 2ª tentativa', async () => {
  const n = await retirada(USUARIOS.operador, 'Cliente')
  await ir(p, `/operacoes/${n}/retirada`)
  await p.fill('#address', 'Rua editada')
  await perderResposta(p, 'editar_retirada')
  await salvar(p)
  await p.locator('.erro-salvar').waitFor()
  await salvar(p)
  await p.waitForURL(`**/#/operacoes/${n}`)
  assert.equal((await sql('select versao from operacoes where numero = $1', [n]))[0].versao, 2, 'uma edição só')

  await ir(p, `/operacoes/${n}/entrega`)
  await perderResposta(p, 'registrar_entrega')
  for (const primeira of [true, false]) {
    await salvar(p)
    await botao(p, 'Finalizar').click()
    if (primeira) await p.locator('.alert-error').waitFor()
  }
  await comprovante(p)
  assert.equal((await sql("select 1 from etapas where tipo = 'D' and operacao_numero = $1", [n])).length, 1)
})

test('duplo clique registra uma vez', async () => {
  await nova(p, 'Duplo')
  await p.evaluate(() => {
    const b = document.querySelector('form button[type=submit]')
    b.click()
    b.click()
  })
  await comprovante(p)
  assert.equal((await operacoes('Duplo')).length, 1)
})

test('dois aparelhos registrando juntos recebem números diferentes', async () => {
  const p2 = await entrar('admin')
  await Promise.all([nova(p, 'Aparelho A'), nova(p2, 'Aparelho B')])
  await Promise.all([salvar(p), salvar(p2)])
  const [a, b] = await Promise.all([comprovante(p), comprovante(p2)])
  assert.notEqual(a.match(/R-\d+/)[0], b.match(/R-\d+/)[0])
})

test('conflito: mostra a versão salva, não sobrescreve e deixa manter a minha', async () => {
  const n = await retirada(USUARIOS.operador, 'Cliente')
  await ir(p, `/operacoes/${n}/retirada`)
  await p.fill('#address', 'Meu endereço')
  await editarPorFora(n, 1)
  await salvar(p)
  await visivel(p, 'Esta retirada foi alterada depois')
  const endereco = async () => (await sql('select endereco from operacoes where numero = $1', [n]))[0].endereco
  assert.equal(await endereco(), 'Endereço do outro')
  assert.equal(await p.inputValue('#address'), 'Meu endereço')
  await botao(p, 'Ver versão salva').click()
  await visivel(p, 'Endereço do outro')
  await botao(p, 'Manter a minha').click()
  await salvar(p)
  await p.waitForURL(`**/#/operacoes/${n}`)
  assert.equal(await endereco(), 'Meu endereço')
})

test('conflito: usar a versão salva traz os dados do outro', async () => {
  const n = await retirada(USUARIOS.operador, 'Cliente')
  await ir(p, `/operacoes/${n}/retirada`)
  await p.fill('#address', 'Meu endereço')
  await editarPorFora(n, 1)
  await salvar(p)
  await botao(p, 'Ver versão salva').click()
  await botao(p, 'Usar a versão salva').click()
  await p.waitForFunction(() => document.querySelector('#address').value === 'Endereço do outro')
  await ir(p, `/operacoes/${n}`)
  await p.waitForURL(`**/#/operacoes/${n}`) // nada a perder: não pergunta
})

test('retirada alterada enquanto a devolução era preenchida: avisa antes de concluir', async () => {
  const n = await retirada(USUARIOS.operador, 'Cliente')
  await ir(p, `/operacoes/${n}/entrega`)
  await p.fill('#notes', 'obs da devolução')
  await editarPorFora(n, 1, { p_linhas: JSON.stringify([{ ...CO2[0], quantity: 7 }]) })
  await salvar(p)
  await botao(p, 'Finalizar').click()
  await visivel(p, 'A retirada foi alterada depois')
  assert.equal((await sql('select status from operacoes where numero = $1', [n]))[0].status, 'aguardando')
  await botao(p, 'Ver retirada atual').click()
  assert.equal(await p.inputValue('#notes'), 'obs da devolução')
  await salvar(p)
  await botao(p, 'Finalizar').click()
  assert.match(await comprovante(p), /D-/)
})

test('devolução já registrada por outra pessoa: avisa e não duplica', async () => {
  const n = await retirada(USUARIOS.operador, 'Cliente')
  await ir(p, `/operacoes/${n}/entrega`)
  await p.fill('#notes', 'a minha')
  await s.rpc(USUARIOS.admin, 'registrar_entrega', {
    p_numero: n, p_data: new Date().toISOString(), p_linhas: JSON.stringify(CO2), p_observacao: '', p_assinatura_path: '',
  })
  await salvar(p)
  await botao(p, 'Finalizar').click()
  await visivel(p, 'já foi registrada')
  assert.equal((await sql("select 1 from etapas where tipo = 'D' and operacao_numero = $1", [n])).length, 1)
})

test('assinatura não baixa: não gera PDF como não assinado nem abre edição que a apagaria', async () => {
  const g = await entrar('admin')
  await nova(g, 'Com assinatura')
  await assinar(g)
  await salvar(g)
  await comprovante(g)
  const [{ numero }] = await operacoes('Com assinatura')
  const h = await entrar('admin')
  await h.route('**/storage/v1/object/**', (r) => r.abort())
  await ir(h, `/operacoes/${numero}`)
  await visivel(h, 'Não foi possível carregar a assinatura')
  await h.getByRole('button', { name: 'Comprovante R' }).click()
  await h.locator('.toast-error').waitFor()
  assert.equal(await h.locator('.viewer .pdf-page').count(), 0)
  await ir(h, `/operacoes/${numero}/retirada`)
  await visivel(h, 'Não foi possível abrir')
  await h.unroute('**/storage/v1/object/**')
  await botao(h, 'Tentar novamente').click()
  await h.locator('.sig-preview').waitFor()
})
