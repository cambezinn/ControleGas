// Backup e restauração no banco, sem navegador: permissões, conteúdo, recusas e ida e volta completa.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { strToU8, zipSync } from '../frontend/node_modules/fflate/esm/index.mjs'
import { lerBackup, sqlDeConferencia, sqlDeRestauracao } from '../frontend/scripts/preparar-restauracao.mjs'
import { abrirBanco, USUARIOS } from './servidor.mjs'
import { comparavel, esvaziar } from './restauracao.mjs'

const { operador, admin, suporte } = USUARIOS
const L = (quantity, gas = 'co2', capacity = 2.5) => JSON.stringify([{ gas, capacity, quantity, unit: 'kg', label: 'Cilindro', gasName: 'X' }])
const a = await abrirBanco()
const png = async (nome) => (await a.db.query("insert into storage.objects values ('assinaturas', $1)", [nome]), nome)
const retirada = (cliente, extra = {}) =>
  a.rpc(operador, 'criar_retirada', {
    p_cliente_nome: cliente, p_prontosoft_id: 7, p_endereco: 'Rua A', p_data: '2026-12-20T10:00:30Z', p_linhas: L(2), p_observacao: '', p_assinatura_path: '', ...extra,
  })

// Textos feitos para quebrar SQL mal montado.
const DIFICIL = `'; drop table public.operacoes; -- $$ $b$ "aspas" \\ barra\nlinha 2 – José 🧯`
await retirada(DIFICIL, { p_observacao: DIFICIL, p_assinatura_path: await png('r1.png'), p_chave: '00000000-0000-4000-8000-0000000000aa' })
await a.rpc(operador, 'editar_retirada', {
  p_numero: 1, p_cliente_nome: DIFICIL, p_prontosoft_id: null, p_endereco: '', p_data: '2026-12-20T10:00:30Z', p_linhas: L(5), p_observacao: DIFICIL, p_assinatura_path: await png('r1b.png'), p_versao: 1,
})
await a.rpc(admin, 'registrar_entrega', { p_numero: 1, p_data: '2026-12-21T10:00:00Z', p_linhas: L(5), p_observacao: 'ok', p_assinatura_path: await png('d1.png') })
await retirada('Aguardando')
await a.rpc(suporte, 'editar_retirada', {
  p_numero: 2, p_cliente_nome: 'Aguardando', p_prontosoft_id: null, p_endereco: 'B', p_data: '2026-12-20T10:00:30Z', p_linhas: L(1, 'o2', 7), p_observacao: '', p_assinatura_path: '',
})
await retirada('Excluída', { p_assinatura_path: await png('x3.png') })
await a.rpc(admin, 'excluir_operacao', { p_numero: 3 })
// Uma reaberta e ainda não finalizada: a devolução anterior só existe na reabertura e no histórico.
await retirada('Reaberta')
await a.rpc(operador, 'registrar_entrega', { p_numero: 4, p_data: '2026-12-21T10:00:00Z', p_linhas: L(2), p_observacao: '', p_assinatura_path: await png('d4.png') })
await a.rpc(admin, 'reabrir_operacao', { p_numero: 4, p_motivo: DIFICIL, p_versao: 2 }, { amr: [{ method: 'password', timestamp: Date.now() / 1000 }] })
await a.db.query('select public.clientes_substituir($1)', [JSON.stringify([[7, "Bar D'Água", 'Bar', 'Campinas', 'SP'], [9, 'Outro', '', '', '']])])

const empacotar = (dados, mudar = () => {}) => {
  const arquivos = { 'dados.json': strToU8(JSON.stringify(dados)) }
  for (const { nome, existe } of dados.assinaturas) if (existe) arquivos[`assinaturas/${nome}`] = strToU8(`png ${nome}`)
  const manifesto = {
    formato: 'controlegas-backup', versao_formato: 1, gerado_em: dados.gerado_em, assinaturas_ausentes: [],
    totais: { operacoes: dados.operacoes.length, etapas: dados.etapas.length, historico: dados.historico.length, clientes: dados.clientes.length, contas: dados.contas.length, assinaturas: dados.assinaturas.length },
    arquivos: Object.fromEntries(Object.entries(arquivos).map(([n, b]) => [n, { sha256: createHash('sha256').update(b).digest('hex') }])),
  }
  mudar(arquivos, manifesto)
  return zipSync({ ...arquivos, 'manifesto.json': strToU8(JSON.stringify(manifesto)) })
}
const exportar = (b, uid) => b.rpc(uid, 'exportar_backup')

test('só administradores geram; a função não grava nada', async () => {
  await assert.rejects(exportar(a, operador), /Só administradores/)
  await assert.rejects(exportar(a, null), /permission denied/)
  assert.equal((await a.db.query("select provolatile from pg_proc where proname = 'exportar_backup'")).rows[0].provolatile, 's')
})

test('conteúdo: tudo o que é preciso, com assinaturas antigas e excluídas, sem senhas', async () => {
  const d = await exportar(a, admin)
  assert.deepEqual([d.operacoes.length, d.etapas.length, d.historico.length, d.clientes.length], [3, 4, 4, 2])
  assert.deepEqual(d.assinaturas.map((x) => x.nome), ['d1.png', 'd4.png', 'r1.png', 'r1b.png', 'x3.png'])
  assert.equal(d.ultimo_numero, 4, 'conta a operação excluída')
  assert.deepEqual(d.contas.map((c) => c.login), ['admin', 'operador'], 'mesma visibilidade da tela de usuários')
  assert.equal((await exportar(a, suporte)).contas.length, 3)
  assert.doesNotMatch(JSON.stringify(d), /password|senha|token|secret/i)
  // Uma coluna nova precisa entrar também na restauração: este teste lembra disso.
  const sql = sqlDeRestauracao(lerBackup(empacotar(d)))
  for (const x of [d.operacoes[0], d.etapas[0], d.historico[0], d.clientes[0], d.contas[0]]) {
    for (const coluna of Object.keys(x)) assert.match(sql, new RegExp(`\\b${coluna}\\b`), `coluna ${coluna} fora da restauração`)
  }
})

test('ida e volta: banco novo fica igual e a numeração continua', async () => {
  const antes = await exportar(a, suporte)
  const backup = lerBackup(empacotar(antes))
  const b = await abrirBanco()
  const ids = await esvaziar(b.db, ['admin', 'operador', 'suporte'])
  await b.db.exec(sqlDeRestauracao(backup))
  for (const nome of backup.assinaturas.keys()) await b.db.query("insert into storage.objects values ('assinaturas', $1)", [nome])
  const conferencia = (await b.db.query(sqlDeConferencia(backup))).rows
  assert.deepEqual(conferencia.map((c) => c.situacao), Array(5).fill('OK'), JSON.stringify(conferencia))

  const depois = await exportar(b, ids.suporte)
  assert.deepEqual(comparavel(depois), comparavel(antes))
  assert.notEqual(depois.contas[0].id, antes.contas[0].id)
  assert.equal(await b.rpc(ids.operador, 'criar_retirada', {
    p_cliente_nome: 'Nova', p_prontosoft_id: null, p_endereco: '', p_data: '2026-12-22T10:00:00Z', p_linhas: L(1), p_observacao: '', p_assinatura_path: '',
  }).then(Number), 5, 'o número da excluída não volta')
  // Rodar de novo, agora com dados: recusa e não muda nada.
  await assert.rejects(b.db.exec(sqlDeRestauracao(backup)), /já tem operações/)
  await b.db.exec('rollback')
  assert.equal((await b.db.query('select count(*)::int as n from public.operacoes')).rows[0].n, 4)
})

test('backup de administrador: conta que ele não vê volta sem vínculo, com o nome', async () => {
  const b = await abrirBanco()
  const ids = await esvaziar(b.db, ['admin', 'operador'])
  await b.db.exec(sqlDeRestauracao(lerBackup(empacotar(await exportar(a, admin)))))
  const { rows } = await b.db.query('select alterado_por, alterado_por_nome from public.operacoes_historico order by id')
  assert.deepEqual(rows.map((r) => r.alterado_por), [ids.operador, null, ids.admin, ids.admin])
  assert.equal(rows[1].alterado_por_nome, 'Suporte')
})

test('backup gerado antes de existir a reabertura continua restaurando', async () => {
  const d = await exportar(a, admin)
  for (const x of d.operacoes) delete x.reabertura
  for (const x of d.etapas) delete x.corrigido_em
  for (const x of d.historico) delete x.motivo
  const b = await abrirBanco()
  await esvaziar(b.db, ['admin', 'operador'])
  await b.db.exec(sqlDeRestauracao(lerBackup(empacotar(d))))
  assert.equal((await b.db.query("select count(*)::int as n from public.operacoes_historico where motivo = ''")).rows[0].n, d.historico.length)
})

test('faltando uma conta, recusa, diz qual e não grava nada', async () => {
  const b = await abrirBanco()
  await esvaziar(b.db, ['admin'])
  await assert.rejects(b.db.exec(sqlDeRestauracao(lerBackup(empacotar(await exportar(a, admin))))), /Crie antes estas contas.*operador/)
  await b.db.exec('rollback')
  assert.equal((await b.db.query('select count(*)::int as n from public.operacoes')).rows[0].n, 0)
})

test('banco vazio também gera e restaura', async () => {
  const vazio = await abrirBanco()
  const backup = lerBackup(empacotar(await exportar(vazio, admin)))
  const b = await abrirBanco()
  await esvaziar(b.db, ['admin', 'operador'])
  await b.db.exec(sqlDeRestauracao(backup))
})

test('arquivo corrompido, incompleto, de outro formato ou com caminho perigoso é recusado', async () => {
  const d = await exportar(a, admin)
  assert.throws(() => lerBackup(strToU8('não é zip')), /corrompido/)
  assert.throws(() => lerBackup(empacotar(d, (f) => (f['assinaturas/r1.png'] = strToU8('outra')))), /r1\.png foi alterado/)
  assert.throws(() => lerBackup(empacotar(d, (f) => delete f['assinaturas/d1.png'])), /Falta assinaturas\/d1\.png/)
  assert.throws(() => lerBackup(empacotar(d, (f, m) => delete m.arquivos['assinaturas/d1.png'])), /Falta a assinatura d1\.png/)
  assert.throws(() => lerBackup(empacotar(d, (f, m) => (m.versao_formato = 99))), /não suportado/)
  assert.throws(() => lerBackup(empacotar(d, (f, m) => (m.formato = 'x'))), /não é um backup/)
  assert.throws(() => lerBackup(empacotar({ ...d, assinaturas: [{ nome: '../fora.png', existe: true }] })), /inválido/)
})
