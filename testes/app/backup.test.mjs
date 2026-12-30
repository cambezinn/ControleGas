// Backup pela tela: gerar, baixar, preparar com o script real, restaurar em outro servidor e comparar os comprovantes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assinar, botao, cilindro, comprovante, preparar, salvar, visivel, CO2 } from './apoio.mjs'
import { iniciarServidor, PASTA_APP, SENHA, USUARIOS } from '../servidor.mjs'
import { comparavel, esvaziar } from '../restauracao.mjs'
import { lerBackup } from '../../frontend/scripts/preparar-restauracao.mjs'

const { s, abrir, entrar, ir, preencherLogin, sql } = await preparar()
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'controlegas-backup-'))
const p = await entrar('admin')

for (const nome of ['Bar do José', 'Padaria Central']) {
  await ir(p, '/operacoes/nova')
  await p.fill('#client', nome)
  await cilindro(p)
  await assinar(p)
  await salvar(p)
  await comprovante(p)
}
await ir(p, '/operacoes/1/entrega')
await assinar(p)
await salvar(p)
await botao(p, 'Finalizar').click()
await comprovante(p)

const editarPorFora = (versao, quantity) =>
  s.rpc(USUARIOS.operador, 'editar_retirada', {
    p_numero: 2, p_cliente_nome: 'Padaria Central', p_prontosoft_id: null, p_endereco: '', p_data: new Date().toISOString(),
    p_linhas: JSON.stringify([{ ...CO2[0], quantity }]), p_observacao: '', p_assinatura_path: '', p_versao: versao,
  })
async function baixarZip(nome) {
  const [d] = await Promise.all([p.waitForEvent('download'), botao(p, 'Baixar arquivo').click()])
  const destino = path.join(pasta, nome)
  await d.saveAs(destino)
  return { destino, sugerido: d.suggestedFilename() }
}
/** O arquivo PDF do comprovante, sem a data de criação e o identificador, que mudam a cada via gerada. */
async function pdf(pagina, base, numero, tipo) {
  await pagina.goto(`${base}/#/operacoes/${numero}`)
  await pagina.getByRole('button', { name: `Comprovante ${tipo}` }).click()
  await pagina.locator('.viewer .pdf-page').first().waitFor()
  const [d] = await Promise.all([pagina.waitForEvent('download'), pagina.locator('.viewer').getByRole('button', { name: 'Baixar' }).click()])
  const conteudo = fs.readFileSync(await d.path(), 'latin1')
  await pagina.click('.close-btn')
  assert.match(conteudo, /^%PDF-/)
  return conteudo.replace(/\/CreationDate \([^)]*\)/, '').replace(/\/ID \[[^\]]*\]/, '')
}

test('operador não vê a área de backup', async () => {
  const o = await entrar('operador')
  await ir(o, '/configuracoes')
  await visivel(o, 'Minha conta')
  assert.equal(await botao(o, 'Gerar backup').count(), 0)
})

test('assinatura que não baixa: avisa, não oferece arquivo e tentar de novo funciona', async () => {
  await ir(p, '/configuracoes')
  await p.route('**/storage/v1/object/**', (r) => r.abort())
  await botao(p, 'Gerar backup').click()
  await visivel(p, 'O backup não foi gerado.')
  await visivel(p, 'Não foi possível baixar todas as assinaturas')
  assert.equal(await botao(p, 'Baixar arquivo').count(), 0)
  await p.unroute('**/storage/v1/object/**')
  await botao(p, 'Gerar backup').click()
  await visivel(p, 'Backup pronto.')
})

test('sem internet no começo: avisa', async () => {
  await p.route('**/rpc/exportar_backup', (r) => r.abort())
  await botao(p, 'Gerar outro').click()
  await visivel(p, 'O backup não foi gerado.')
  await p.unroute('**/rpc/exportar_backup')
})

test('movimentação alterada durante a exportação: dados e assinaturas continuam casados', async () => {
  const [{ assinatura_path: antiga }] = await sql('select assinatura_path from etapas where operacao_numero = 2')
  let mudou = false
  await p.route('**/storage/v1/object/**', async (r) => {
    if (!mudou) {
      mudou = true
      await editarPorFora(1, 7)
    }
    await r.continue()
  })
  await botao(p, 'Gerar backup').click()
  await visivel(p, 'Backup pronto.')
  await p.unroute('**/storage/v1/object/**')
  const { destino } = await baixarZip('durante.zip')
  const { dados, assinaturas } = lerBackup(fs.readFileSync(destino))
  const e = dados.etapas.find((x) => x.operacao_numero === 2)
  assert.ok(mudou)
  assert.equal(e.linhas[0].quantity, 1, 'retrato de antes da mudança')
  assert.equal(e.assinatura_path, antiga)
  assert.ok(assinaturas.has(antiga))
})

test('trocar de tela não interrompe; o arquivo restaura tudo em outro servidor, com os mesmos comprovantes', async () => {
  const antes = await s.rpc(USUARIOS.admin, 'exportar_backup')
  await botao(p, 'Gerar outro').click()
  await p.getByRole('link', { name: 'Operações' }).first().click()
  await p.locator('.row.item').first().waitFor()
  await ir(p, '/configuracoes')
  await visivel(p, 'Backup pronto.')
  assert.deepEqual(comparavel(await s.rpc(USUARIOS.admin, 'exportar_backup')), comparavel(antes), 'gerar não muda o banco')
  const { destino, sugerido } = await baixarZip('final.zip')
  assert.match(sugerido, /^backup-controlegas-\d{4}-\d\d-\d\d-\d\dh\d\d-v1\.zip$/)

  // O script como a pessoa vai usar.
  const saida = path.join(pasta, 'restaurar')
  const script = fileURLToPath(new URL('../../frontend/scripts/preparar-restauracao.mjs', import.meta.url))
  assert.match(execFileSync(process.execPath, [script, destino, saida], { encoding: 'utf8' }), /Backup íntegro/)
  assert.throws(() => execFileSync(process.execPath, [script, destino, saida], { stdio: 'pipe' }), /não está vazia/)

  const novo = await iniciarServidor({ dist: PASTA_APP })
  try {
    const ids = await esvaziar(novo.db, ['admin', 'operador'])
    await novo.db.exec(fs.readFileSync(path.join(saida, 'restaurar.sql'), 'utf8'))
    for (const nome of fs.readdirSync(path.join(saida, 'assinaturas'))) {
      novo.arquivos.set(nome, fs.readFileSync(path.join(saida, 'assinaturas', nome)))
      await novo.db.query("insert into storage.objects values ('assinaturas', $1)", [nome])
    }
    const { rows } = await novo.db.query(fs.readFileSync(path.join(saida, 'conferir.sql'), 'utf8'))
    assert.deepEqual(rows.map((r) => r.situacao), Array(5).fill('OK'), JSON.stringify(rows))
    assert.deepEqual(comparavel(await novo.rpc(ids.admin, 'exportar_backup')), comparavel(antes))
    for (const [nome, bytes] of s.arquivos) assert.ok(novo.arquivos.get(nome)?.equals(bytes), nome)

    const q = await abrir()
    await q.goto(novo.url)
    await preencherLogin(q, 'admin', SENHA)
    await q.waitForURL('**/#/operacoes')
    assert.ok((await pdf(p, s.url, 1, 'R')) !== (await pdf(p, s.url, 2, 'R')), 'a comparação enxerga diferenças')
    for (const [n, tipo] of [[1, 'R'], [1, 'D'], [2, 'R']]) {
      assert.ok((await pdf(q, novo.url, n, tipo)) === (await pdf(p, s.url, n, tipo)), `comprovante ${tipo}-${n} diferente`)
    }
    await q.close()
  } finally {
    await novo.fechar()
  }
})

test('arquivo de assinatura que já não existia no servidor: gera e avisa', async () => {
  await sql("delete from storage.objects where name = (select assinatura_path from etapas where tipo = 'D')")
  await ir(p, '/configuracoes')
  await botao(p, 'Gerar outro').click()
  await visivel(p, '1 assinatura já não existia')
})

test('sair da conta descarta o backup pronto', async () => {
  await botao(p, 'Sair').click()
  await preencherLogin(p, 'admin')
  await p.waitForURL('**/#/operacoes')
  await ir(p, '/configuracoes')
  await botao(p, 'Gerar backup').waitFor()
  fs.rmSync(pasta, { recursive: true })
})
