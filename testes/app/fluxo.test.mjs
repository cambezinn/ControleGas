// O caminho normal: retirada, assinatura, comprovante, edição, devolução, conclusão e exclusão.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assinar, botao, cilindro, comprovante, preparar, salvar, visivel } from './apoio.mjs'

const { s, entrar, ir, sql } = await preparar()
const etapa = async (n, tipo = 'R') => (await sql('select * from etapas where operacao_numero = $1 and tipo = $2', [n, tipo]))[0]
const p = await entrar()

test('retirada assinada: grava, abre o comprovante e aparece ao recarregar', async () => {
  await visivel(p, 'Nenhuma operação encontrada')
  await p.getByRole('link', { name: 'Nova retirada' }).first().click()
  await p.fill('#client', 'Bar do Zé')
  await cilindro(p)
  await assinar(p)
  await salvar(p)
  assert.match(await comprovante(p), /R-0001/)
  const e = await etapa(1)
  assert.ok(s.arquivos.has(e.assinatura_path) && e.assinado_em)
  assert.equal(e.registrado_por_nome, 'Carlos')
  await p.reload()
  assert.ok((await p.locator('img.signature').evaluate((i) => i.decode().then(() => i.naturalWidth))) > 0)
  assert.equal(await p.getByText('Excluir').count(), 0, 'operador não exclui')
})

test('formulário incompleto não é enviado', async () => {
  await ir(p, '/operacoes/nova')
  await salvar(p)
  await visivel(p, 'Informe o cliente.')
  assert.equal((await sql('select 1 from operacoes')).length, 1)
})

test('data futura é barrada na retirada', async () => {
  await p.fill('#client', 'Futuro')
  await cilindro(p)
  await p.fill('#at', '2099-01-01T10:00')
  await salvar(p)
  await visivel(p, 'não pode ser no futuro')
  assert.equal((await sql('select 1 from operacoes')).length, 1)
  await ir(p, '/operacoes/1')
  await botao(p, 'Sair sem salvar').click()
})

test('mudar só o endereço mantém a assinatura', async () => {
  const antes = await etapa(1)
  await p.getByRole('link', { name: 'Editar' }).click()
  await p.locator('.sig-preview').waitFor()
  await p.fill('#address', 'Rua Nova, 1')
  await salvar(p)
  await visivel(p, 'Rua Nova, 1')
  assert.equal((await etapa(1)).assinatura_path, antes.assinatura_path)
})

test('mudar os cilindros depois de assinado: avisa, a assinatura cai e fica no histórico', async () => {
  const antes = await etapa(1)
  await p.getByRole('link', { name: 'Editar' }).click()
  await p.locator('.sig-preview').waitFor()
  await cilindro(p, '20')
  await visivel(p, 'O cliente assinou antes desta alteração')
  await salvar(p)
  await visivel(p, 'Salvar sem assinatura?')
  await p.locator('.dialog').getByRole('button', { name: 'Cancelar' }).click()
  assert.equal((await etapa(1)).linhas.length, 1, 'cancelar não salva')
  await salvar(p)
  await botao(p, 'Salvar sem assinatura').click()
  await visivel(p, 'a assinatura anterior deixou de valer')
  const depois = await etapa(1)
  assert.equal(depois.assinatura_path, null)
  assert.ok(depois.assinatura_invalidada_em)
  assert.ok(s.arquivos.has(antes.assinatura_path), 'o arquivo antigo continua guardado')
  const [h] = await sql('select dados from operacoes_historico order by id desc limit 1')
  assert.equal(h.dados.etapas[0].assinatura_path, antes.assinatura_path)
})

test('assinar de novo volta a valer', async () => {
  await p.getByRole('link', { name: 'Editar' }).click()
  await p.locator('.sig-empty').waitFor()
  await assinar(p)
  await salvar(p)
  await p.locator('img.signature').waitFor()
  const e = await etapa(1)
  assert.ok(e.assinatura_path && !e.assinatura_invalidada_em)
})

test('devolução: vem com os itens da retirada, barra data anterior e conclui', async () => {
  await p.getByRole('link', { name: 'Registrar devolução' }).click()
  await p.locator('#at').waitFor()
  assert.equal(await p.locator('.added li').count(), 2)
  const agora = await p.inputValue('#at')
  await p.fill('#at', '2020-01-01T10:00')
  await salvar(p)
  await visivel(p, 'não pode ser anterior')
  await p.fill('#at', agora)
  await assinar(p)
  await salvar(p)
  await botao(p, 'Finalizar').click()
  assert.match(await comprovante(p), /D-0001/)
  assert.equal((await sql('select status from operacoes where numero = 1'))[0].status, 'concluida')
})

test('operação concluída não abre para edição nem para outra devolução; inexistente avisa', async () => {
  await ir(p, '/operacoes/1/retirada')
  await visivel(p, 'Retirada já concluída')
  await ir(p, '/operacoes/1/entrega')
  await p.locator('#at').waitFor({ state: 'detached' })
  for (const n of ['99', '99999999999999999999']) {
    await ir(p, `/operacoes/${n}`)
    await visivel(p, 'Operação não encontrada')
  }
})

test('admin exclui; histórico e assinatura ficam; o número não volta', async () => {
  const a = await entrar('admin')
  const criar = async (nome) => {
    await ir(a, '/operacoes/nova')
    await a.fill('#client', nome)
    await cilindro(a)
    await assinar(a)
    await salvar(a)
    return comprovante(a)
  }
  assert.match(await criar('Para excluir'), /R-0002/)
  const arquivos = s.arquivos.size
  await a.locator('.stage-actions .btn-danger-outline').click()
  await a.locator('.dialog .btn-danger-outline').click()
  await a.waitForURL('**/#/operacoes')
  assert.equal((await sql('select 1 from operacoes where numero = 2')).length, 0)
  assert.equal(s.arquivos.size, arquivos)
  assert.equal((await sql("select 1 from operacoes_historico where operacao_numero = 2 and acao = 'exclusao'")).length, 1)
  assert.match(await criar('Depois'), /R-0003/)
})
