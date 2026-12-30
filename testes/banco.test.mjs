// Regras do banco, testadas com as migrações reais (veja servidor.mjs). Rode com: npm run banco
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { abrirBanco, USUARIOS } from './servidor.mjs'

const NOVA = '20261230120000_integridade_operacoes.sql'
const { operador, admin, suporte } = USUARIOS
const linha = (gas, capacity, quantity) => ({ gas, capacity, quantity, unit: 'kg', label: 'x', gasName: 'x' })
const L = [linha('co2', 2.5, 2), linha('o2', 10, 1)]
const ha = (min) => new Date(Date.now() - min * 60_000).toISOString()

let b
const um = async (sql, v) => (await b.db.query(sql, v)).rows[0]
const op = (n) => um('select * from operacoes where numero = $1', [n])
const etapa = (n, tipo = 'R') => um('select * from etapas where operacao_numero = $1 and tipo = $2', [n, tipo])
const historico = async (n) => (await b.db.query('select * from operacoes_historico where operacao_numero = $1 order by id', [n])).rows
const total = async () => Number((await um('select count(*) n from operacoes')).n)
const erro = (codigo, texto) => (e) => {
  assert.equal(e.code, codigo, e.message)
  assert.match(e.message, texto)
  return true
}
const invalido = (texto) => erro('22023', texto)

async function assinatura() {
  const nome = `${randomUUID()}.png`
  await b.como(operador, (t) => t.query("insert into storage.objects values ('assinaturas', $1)", [nome]))
  return nome
}
const DATA = ha(120)
const dados = (m = {}) => ({
  p_cliente_nome: 'Bar Fictício', p_prontosoft_id: null, p_endereco: 'Rua A', p_data: DATA,
  p_linhas: L, p_observacao: '', p_assinatura_path: '', ...m,
})
const criar = async (m, uid = operador) => Number(await b.rpc(uid, 'criar_retirada', dados(m)))
const editar = (n, m, uid = operador) => b.rpc(uid, 'editar_retirada', { p_numero: n, ...dados(m) })
const entregar = (n, m = {}, uid = operador) =>
  b.rpc(uid, 'registrar_entrega', { p_numero: n, p_data: ha(60), p_linhas: L, p_observacao: '', p_assinatura_path: '', ...m })

before(async () => {
  b = await abrirBanco()
})
after(() => b.db.close())

test('dados gravados antes da migração são preservados e continuam editáveis', async () => {
  const antigo = await abrirBanco({ ate: NOVA })
  try {
    // Data futura e quantidade enorme: a versão antiga aceitava.
    await antigo.rpc(operador, 'criar_retirada', dados({ p_cliente_nome: 'José Antigo', p_assinatura_path: 'antiga.png' }))
    await antigo.rpc(operador, 'criar_retirada', dados({ p_data: '2099-01-01T00:00:00Z', p_linhas: [linha('co2', 999, 1e9)] }))
    await antigo.rpc(operador, 'registrar_entrega', { p_numero: 2, p_data: '2020-01-01', p_linhas: L, p_observacao: '', p_assinatura_path: '' })
    const foto = async () => ({
      o: (await antigo.db.query('select numero, cliente_nome, endereco, status, criado_por, criado_em from operacoes order by 1')).rows,
      e: (await antigo.db.query('select operacao_numero, tipo, data, linhas, observacao, assinatura_path, assinado_em, emitido_em from etapas order by 1, 2')).rows,
    })
    const antes = await foto()
    await antigo.aplicar(NOVA)
    assert.deepEqual(await foto(), antes)
    const { rows } = await antigo.db.query('select versao, chave, cliente_busca from operacoes order by numero')
    assert.deepEqual(rows[0], { versao: 1, chave: null, cliente_busca: 'jose antigo' })
    // A assinatura antiga continua valendo quando só o endereço muda.
    await antigo.rpc(operador, 'editar_retirada', { p_numero: 1, ...dados({ p_cliente_nome: 'José Antigo', p_endereco: 'Outra', p_assinatura_path: 'antiga.png' }) })
    const r = (await antigo.db.query("select assinatura_path from etapas where operacao_numero = 1 and tipo = 'R'")).rows[0]
    assert.equal(r.assinatura_path, 'antiga.png')
    assert.equal(Number(await antigo.rpc(operador, 'criar_retirada', dados())), 3)
  } finally {
    await antigo.db.close()
  }
})

describe('validações', () => {
  test('gases e tamanhos do banco são os mesmos de gases.js', async () => {
    const fonte = fs.readFileSync(new URL('../frontend/src/utils/gases.js', import.meta.url), 'utf8')
    const doApp = Object.fromEntries(
      [...fonte.matchAll(/id: '(\w+)'[\s\S]*?sizes: \[([^\]]+)\]/g)].map(([, id, s]) => [id, s.split(',').map(Number)]),
    )
    assert.deepEqual(Object.keys(doApp), ['co2', 'o2', 'n2'])
    const def = (await um("select pg_get_functiondef('public._validar_linhas(jsonb)'::regprocedure) d")).d
    const doBanco = Object.fromEntries([...def.matchAll(/when '(\w+)' then array\[([^\]]+)\]/g)].map(([, id, s]) => [id, s.split(',').map(Number)]))
    assert.deepEqual(doBanco, doApp)
    const todas = Object.entries(doApp).flatMap(([gas, t]) => t.map((c) => linha(gas, c, 1)))
    assert.equal((await etapa(await criar({ p_linhas: todas }))).linhas.length, todas.length)
  })

  const recusas = {
    'sem cilindros': [{ p_linhas: [] }, /ao menos um cilindro/],
    'lista nula': [{ p_linhas: null }, /ao menos um cilindro/],
    'gás desconhecido': [{ p_linhas: [linha('ar', 2, 1)] }, /Gás ou tamanho/],
    'gás ausente': [{ p_linhas: [{ capacity: 2, quantity: 1 }] }, /Gás ou tamanho/],
    'tamanho de outro gás': [{ p_linhas: [linha('o2', 45, 1)] }, /Gás ou tamanho/],
    'tamanho em texto': [{ p_linhas: [linha('co2', '2', 1)] }, /Gás ou tamanho/],
    'item que não é objeto': [{ p_linhas: [5] }, /Gás ou tamanho/],
    'quantidade zero': [{ p_linhas: [linha('co2', 2, 0)] }, /número inteiro/],
    'quantidade negativa': [{ p_linhas: [linha('co2', 2, -1)] }, /número inteiro/],
    'quantidade quebrada': [{ p_linhas: [linha('co2', 2, 1.5)] }, /número inteiro/],
    'quantidade ausente': [{ p_linhas: [{ gas: 'co2', capacity: 2 }] }, /número inteiro/],
    'quantidade acima do limite': [{ p_linhas: [linha('co2', 2, 1_000_000)] }, /999\.999/],
    'cilindro repetido': [{ p_linhas: [linha('co2', 2, 1), linha('co2', 2.0, 3)] }, /mais de uma vez/],
    'data vazia': [{ p_data: null }, /Informe a data e o horário da retirada/],
    'data futura': [{ p_data: ha(-30) }, /futuro/],
    'ano digitado errado': [{ p_data: '0026-12-29T10:00:00Z' }, /ano/],
    'cliente em branco': [{ p_cliente_nome: '   ' }, /Informe o cliente/],
    'cliente longo': [{ p_cliente_nome: 'a'.repeat(201) }, /200/],
    'endereço longo': [{ p_endereco: 'a'.repeat(301) }, /300/],
    'observação longa': [{ p_observacao: 'a'.repeat(2001) }, /2\.000/],
    'assinatura que não foi enviada': [{ p_assinatura_path: 'nao-existe.png' }, /não foi enviada/],
  }
  for (const [nome, [m, texto]] of Object.entries(recusas)) {
    test(`recusa ${nome}, ao criar e ao editar`, async () => {
      const n = await criar()
      const antes = await total()
      await assert.rejects(criar(m), invalido(texto))
      await assert.rejects(editar(n, m), invalido(texto))
      assert.equal(await total(), antes)
      assert.equal((await op(n)).versao, 1)
      assert.equal((await historico(n)).length, 0)
    })
  }

  test('aceita os limites exatos e relógio até 10 min adiantado', async () => {
    await criar({
      p_cliente_nome: 'a'.repeat(200), p_endereco: 'a'.repeat(300), p_observacao: 'a'.repeat(2000),
      p_linhas: [linha('co2', 2, 999_999)], p_data: ha(-9),
    })
  })

  test('assinatura de outra operação é recusada, mesmo depois de excluída', async () => {
    const s = await assinatura()
    const n = await criar({ p_assinatura_path: s })
    await assert.rejects(criar({ p_assinatura_path: s }), invalido(/já foi usada/))
    await assert.rejects(entregar(n, { p_assinatura_path: s }), invalido(/já foi usada/))
    await b.rpc(admin, 'excluir_operacao', { p_numero: n })
    await assert.rejects(criar({ p_assinatura_path: s }), invalido(/já foi usada/))
  })
})

describe('envio repetido', () => {
  test('mesma chave devolve o mesmo número, sem gravar nem pular protocolo', async () => {
    const p_chave = randomUUID()
    const n = await criar({ p_chave })
    const t = await total()
    assert.equal(await criar({ p_chave, p_cliente_nome: 'Outro nome' }), n)
    assert.equal(await total(), t)
    assert.equal((await op(n)).cliente_nome, 'Bar Fictício')
    assert.equal(await criar({ p_chave: randomUUID() }), n + 1)
  })

  test('chave de outro usuário não revela nem altera a operação dele', async () => {
    const p_chave = randomUUID()
    await criar({ p_chave })
    const t = await total()
    await assert.rejects(criar({ p_chave }, admin), invalido(/nova retirada/))
    assert.equal(await total(), t)
  })

  test('sem chave (app antigo) cada chamada é uma retirada', async () => {
    assert.notEqual(await criar(), await criar())
  })
})

describe('edição', () => {
  test('conflito de versão recusa com CG409 e não altera nada', async () => {
    const n = await criar()
    await editar(n, { p_endereco: 'Do A', p_versao: 1 })
    await assert.rejects(editar(n, { p_endereco: 'Do B', p_versao: 1 }), erro('CG409', /^Esta retirada foi alterada depois que você a abriu\.$/))
    assert.deepEqual([(await op(n)).endereco, (await op(n)).versao, (await historico(n)).length], ['Do A', 2, 1])
    await editar(n, { p_endereco: 'Do B', p_versao: 2 })
    assert.equal((await op(n)).endereco, 'Do B')
  })

  test('formato antigo, sem versão, continua funcionando', async () => {
    const n = await criar()
    await editar(n, { p_endereco: 'Nova' })
    assert.deepEqual([(await op(n)).endereco, (await op(n)).versao], ['Nova', 2])
  })

  test('mudar só endereço, observação ou a ordem dos itens mantém a assinatura', async () => {
    const s = await assinatura()
    const n = await criar({ p_assinatura_path: s })
    const antes = await etapa(n)
    await editar(n, { p_endereco: 'Outra', p_observacao: 'obs', p_linhas: [...L].reverse(), p_assinatura_path: s })
    const e = await etapa(n)
    assert.equal(e.assinatura_path, s)
    assert.deepEqual(e.assinado_em, antes.assinado_em)
    assert.equal(e.assinatura_invalidada_em, null)
    assert.ok(e.atualizado_em)
  })

  const mudancas = {
    quantidade: { p_linhas: [linha('co2', 2.5, 3), linha('o2', 10, 1)] },
    itens: { p_linhas: [linha('co2', 2.5, 2)] },
    cliente: { p_cliente_nome: 'Outro cliente' },
    data: { p_data: ha(200) },
  }
  for (const [nome, m] of Object.entries(mudancas)) {
    test(`mudar ${nome} derruba a assinatura e guarda o que foi assinado`, async () => {
      const s = await assinatura()
      const n = await criar({ p_assinatura_path: s })
      const antes = await etapa(n)
      await editar(n, { ...m, p_assinatura_path: s })
      const e = await etapa(n)
      assert.deepEqual([e.assinatura_path, e.assinado_em], [null, null])
      assert.ok(e.assinatura_invalidada_em)
      const [h] = await historico(n)
      assert.equal(h.dados.etapas[0].assinatura_path, s)
      assert.equal(+new Date(h.dados.etapas[0].assinado_em), +antes.assinado_em)
      assert.deepEqual(h.dados.etapas[0].linhas, antes.linhas)
      assert.equal((await b.db.query('select 1 from storage.objects where name = $1', [s])).rows.length, 1)
    })
  }

  test('assinatura invalidada: permanece o aviso, não volta a valer, e uma nova resolve', async () => {
    const s = await assinatura()
    const n = await criar({ p_assinatura_path: s })
    const mudou = mudancas.quantidade
    await editar(n, { ...mudou, p_assinatura_path: s })
    const marca = (await etapa(n)).assinatura_invalidada_em
    await editar(n, { ...mudou, p_endereco: 'X' })
    assert.deepEqual((await etapa(n)).assinatura_invalidada_em, marca)
    // Reenvio da mesma edição pelo app antigo: a assinatura velha não pode validar os itens novos.
    await editar(n, { ...mudou, p_assinatura_path: s })
    assert.equal((await etapa(n)).assinatura_path, null)
    assert.deepEqual((await etapa(n)).assinatura_invalidada_em, marca)
    const nova = await assinatura()
    await editar(n, { ...mudou, p_assinatura_path: nova })
    const e = await etapa(n)
    assert.equal(e.assinatura_path, nova)
    assert.ok(e.assinado_em)
    assert.equal(e.assinatura_invalidada_em, null)
  })

  test('itens mudados junto com assinatura nova: vale a nova', async () => {
    const n = await criar({ p_assinatura_path: await assinatura() })
    const nova = await assinatura()
    await editar(n, { ...mudancas.itens, p_assinatura_path: nova })
    assert.equal((await etapa(n)).assinatura_path, nova)
  })

  test('remover a assinatura de propósito não marca como invalidada', async () => {
    const n = await criar({ p_assinatura_path: await assinatura() })
    await editar(n, {})
    const e = await etapa(n)
    assert.deepEqual([e.assinatura_path, e.assinado_em, e.assinatura_invalidada_em], [null, null, null])
  })

  test('operação inexistente', () => assert.rejects(editar(999_999, {}), erro('P0002', /não encontrada/)))
})

describe('devolução', () => {
  test('conclui, sobe a versão e trava o que vem depois', async () => {
    const n = await criar()
    await entregar(n, { p_versao: 1, p_assinatura_path: await assinatura() })
    const o = await op(n)
    assert.deepEqual([o.status, o.versao], ['concluida', 2])
    assert.ok((await etapa(n, 'D')).assinado_em)
    await assert.rejects(entregar(n), invalido(/já foi registrada/))
    await assert.rejects(editar(n, {}), invalido(/não pode mais ser alterada/))
    await assert.rejects(b.rpc(admin, 'excluir_operacao', { p_numero: n }), invalido(/concluídas não podem/))
  })

  test('formato antigo, sem versão', async () => {
    const n = await criar()
    await entregar(n)
    assert.equal((await op(n)).status, 'concluida')
  })

  test('retirada alterada depois de aberta: CG409 e nada gravado', async () => {
    const n = await criar()
    await editar(n, { p_endereco: 'X' })
    await assert.rejects(entregar(n, { p_versao: 1 }), erro('CG409', /foi alterada depois/))
    assert.equal(await etapa(n, 'D'), undefined)
  })

  test('data: antes da retirada não, no mesmo minuto sim, futura não', async () => {
    const n = await criar({ p_data: '2026-12-20T10:00:50Z' })
    await assert.rejects(entregar(n, { p_data: '2026-12-20T09:59:59Z' }), invalido(/anterior à retirada/))
    await assert.rejects(entregar(n, { p_data: ha(-30) }), invalido(/devolução não pode estar no futuro/))
    await assert.rejects(entregar(n, { p_linhas: [linha('co2', 999, 1)] }), invalido(/Gás ou tamanho/))
    await assert.rejects(entregar(n, { p_observacao: 'a'.repeat(2001) }), invalido(/2\.000/))
    await entregar(n, { p_data: '2026-12-20T10:00:00Z' })
  })
})

describe('exclusão, histórico e permissões', () => {
  test('excluir guarda o retrato completo, preserva os arquivos e não devolve o número', async () => {
    const s = await assinatura()
    const n = await criar({ p_assinatura_path: s })
    assert.deepEqual(await b.rpc(admin, 'excluir_operacao', { p_numero: n }), [])
    assert.equal(await op(n), undefined)
    const [h] = await historico(n)
    assert.deepEqual([h.acao, h.alterado_por, h.alterado_por_nome], ['exclusao', admin, 'Chefe'])
    assert.equal(h.dados.operacao.cliente_nome, 'Bar Fictício')
    assert.equal(h.dados.operacao.versao, 1)
    assert.equal(h.dados.etapas[0].assinatura_path, s)
    assert.equal(await criar(), n + 1)
  })

  test('operador não exclui', async () => {
    const n = await criar()
    await assert.rejects(b.rpc(operador, 'excluir_operacao', { p_numero: n }), erro('42501', /administradores/))
    assert.ok(await op(n))
  })

  test('histórico: admin e suporte leem, operador não vê, ninguém escreve', async () => {
    const n = await criar()
    await editar(n, { p_endereco: 'X' })
    const le = async (uid) => (await b.como(uid, (t) => t.query('select 1 from operacoes_historico where operacao_numero = $1', [n]))).rows.length
    assert.deepEqual([await le(admin), await le(suporte), await le(operador)], [1, 1, 0])
    await assert.rejects(le(null), { code: '42501' })
    for (const sql of [
      "insert into operacoes_historico (operacao_numero, acao, dados) values (1, 'edicao', '{}')",
      "update operacoes_historico set dados = '{}' where true",
      'delete from operacoes_historico where true',
    ]) {
      await assert.rejects(b.como(admin, (t) => t.query(sql)), { code: '42501' })
    }
  })

  test('tabelas só mudam pelas funções; funções internas e anônimo são barrados', async () => {
    for (const sql of ['update operacoes set versao = 9 where true', 'delete from etapas where true', "update perfis set papel = 'admin' where true"]) {
      await assert.rejects(b.como(operador, (t) => t.query(sql)), { code: '42501' })
    }
    const { rows } = await b.db.query(`
      select proname, has_function_privilege('anon', oid, 'execute') as anon, has_function_privilege('authenticated', oid, 'execute') as logado
        from pg_proc where pronamespace = 'public'::regnamespace`)
    assert.deepEqual(rows.filter((r) => r.anon).map((r) => r.proname), [])
    assert.deepEqual(rows.filter((r) => r.logado).map((r) => r.proname).sort(), [
      'clientes_lista', 'clientes_versao', 'criar_retirada', 'editar_retirada', 'excluir_operacao', 'exportar_backup', 'meu_papel', 'reabrir_operacao', 'registrar_entrega',
    ])
    await assert.rejects(criar({}, null), { code: '42501' })
  })

  test('nem o admin apaga arquivo de assinatura', async () => {
    const s = await assinatura()
    await b.como(admin, (t) => t.query('delete from storage.objects where name = $1', [s]))
    assert.equal((await b.db.query('select 1 from storage.objects where name = $1', [s])).rows.length, 1)
  })

  test('usuário inativo não grava nem lê', async () => {
    await b.db.query('update perfis set ativo = false where id = $1', [operador])
    try {
      await assert.rejects(criar(), erro('42501', /sem acesso/))
      assert.equal((await b.como(operador, (t) => t.query('select 1 from operacoes'))).rows.length, 0)
    } finally {
      await b.db.query('update perfis set ativo = true where id = $1', [operador])
    }
  })
})

describe('reabertura', () => {
  const senhaHa = (segundos) => ({ amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) - segundos }] })
  const reabrir = async (n, { uid = admin, jwt = senhaHa(5), motivo = 'Quantidade errada', versao } = {}) =>
    b.rpc(uid, 'reabrir_operacao', { p_numero: n, p_motivo: motivo, p_versao: versao ?? (await op(n)).versao }, jwt)
  const concluida = async (m = {}) => {
    const n = await criar()
    await entregar(n, { p_data: DATA_D, ...m })
    return n
  }
  const DATA_D = ha(60)

  test('só administrador, com a senha digitada há pouco e um motivo', async () => {
    const n = await concluida()
    const antes = await op(n)
    await assert.rejects(reabrir(n, { uid: operador }), erro('42501', /Só administradores/))
    for (const jwt of [{}, senhaHa(301), { amr: ['password'] }, { amr: 'password' }, { amr: [{ method: 'otp', timestamp: Date.now() / 1000 }] }]) {
      await assert.rejects(reabrir(n, { jwt }), erro('42501', /Digite sua senha/), JSON.stringify(jwt))
    }
    await assert.rejects(reabrir(n, { motivo: '  ' }), invalido(/motivo/))
    await assert.rejects(reabrir(n, { motivo: 'x'.repeat(501) }), invalido(/longo demais/))
    await assert.rejects(reabrir(n, { versao: 1 }), erro('CG409', /alterada/))
    assert.deepEqual(await op(n), antes)
    assert.equal((await historico(n)).length, 0)
    await assert.rejects(reabrir(await criar()), invalido(/Só operações concluídas/))
  })

  test('guarda a devolução anterior no histórico e volta a aguardar, com o mesmo número', async () => {
    const s = await assinatura()
    const n = await concluida({ p_assinatura_path: s })
    const d = await etapa(n, 'D')
    await reabrir(n)
    const o = await op(n)
    assert.equal(o.status, 'aguardando')
    assert.equal(await etapa(n, 'D'), undefined)
    const [h] = await historico(n)
    assert.deepEqual([h.acao, h.motivo, h.alterado_por_nome], ['reabertura', 'Quantidade errada', 'Chefe'])
    const guardada = h.dados.etapas.find((e) => e.tipo === 'D')
    assert.equal(guardada.assinatura_path, s)
    assert.deepEqual(guardada.linhas, d.linhas)
    await assert.rejects(b.rpc(admin, 'excluir_operacao', { p_numero: n }), invalido(/reabertas não podem/))
    await assert.rejects(reabrir(n), invalido(/Só operações concluídas/))

    // Só a observação mudou: a assinatura continua, com a data em que foi colhida.
    await entregar(n, { p_data: DATA_D, p_observacao: 'corrigida', p_assinatura_path: s })
    const nova = await etapa(n, 'D')
    assert.equal(nova.assinatura_path, s)
    assert.deepEqual(nova.assinado_em, d.assinado_em)
    assert.ok(nova.corrigido_em)
    assert.deepEqual([(await op(n)).status, (await op(n)).reabertura], ['concluida', null])
  })

  test('mudou cilindro, data ou cliente: a assinatura anterior não vale', async () => {
    for (const mudar of [{ p_linhas: [linha('co2', 2.5, 9)] }, { p_data: ha(30) }, 'cliente']) {
      const s = await assinatura()
      const n = await concluida({ p_assinatura_path: s })
      await reabrir(n)
      if (mudar === 'cliente') await editar(n, { p_cliente_nome: 'Outro Bar' })
      await entregar(n, { p_data: DATA_D, p_assinatura_path: s, ...(mudar === 'cliente' ? {} : mudar) })
      const e = await etapa(n, 'D')
      assert.deepEqual([e.assinatura_path, e.assinado_em], [null, null], JSON.stringify(mudar))
    }
  })

  test('assinatura nova é aceita; a de outra operação não', async () => {
    const alheia = await assinatura()
    await concluida({ p_assinatura_path: alheia })
    const n = await concluida({ p_assinatura_path: await assinatura() })
    await reabrir(n)
    await assert.rejects(entregar(n, { p_assinatura_path: alheia }), invalido(/já foi usada/))
    const nova = await assinatura()
    await entregar(n, { p_assinatura_path: nova })
    assert.equal((await etapa(n, 'D')).assinatura_path, nova)
    await reabrir(n, { motivo: 'De novo' })
    assert.equal((await historico(n)).length, 2, 'dá para reabrir mais de uma vez')
  })

  test('devolução comum não é marcada como corrigida', async () => {
    assert.equal((await etapa(await concluida(), 'D')).corrigido_em, null)
  })
})

test('busca sem acento', async () => {
  const n = await criar({ p_cliente_nome: 'JOSÉ da Conceição & Açaí Ñandú' })
  assert.equal((await op(n)).cliente_busca, 'jose da conceicao & acai nandu')
  await editar(n, { p_cliente_nome: 'Mário' })
  assert.equal((await op(n)).cliente_busca, 'mario')
})
