// Login, abertura sem internet, sessão expirada, usuário inativado, saída, usuários e clientes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { botao, cilindro, preparar, visivel } from './apoio.mjs'
import { USUARIOS } from '../servidor.mjs'

const novos = []
const { s, abrir, entrar, ir, preencherLogin, retirada, sql } = await preparar({
  funcoes: {
    'admin-usuarios': async ({ corpo, banco }) => {
      novos.push(corpo)
      if (corpo.acao !== 'ativar') return { status: 400, dados: { erro: 'Ação não simulada.' } }
      const { rows } = await banco.db.query('update perfis set ativo = $1 where id = $2 returning *', [corpo.ativo, corpo.id])
      return { dados: { usuario: rows[0] } }
    },
    'sync-clientes': async () => ({ dados: { sincronizado: false } }),
  },
})
await retirada(USUARIOS.operador, 'Cliente')

const expirarSessao = (p) =>
  p.evaluate(() => {
    const k = Object.keys(localStorage).find((x) => x.endsWith('-auth-token'))
    const v = JSON.parse(localStorage.getItem(k))
    localStorage.setItem(k, JSON.stringify({ ...v, expires_at: 1, refresh_token: 'vencido' }))
  })

test('senha errada, login vazio e sem internet: mensagens próprias', async () => {
  const p = await abrir()
  await p.goto(s.url)
  await preencherLogin(p, 'operador', 'errada')
  await visivel(p, 'Usuário ou senha inválidos.')
  await p.context().setOffline(true)
  await preencherLogin(p, 'operador')
  await visivel(p, 'Sem conexão com o servidor.')
})

test('link direto sem login: depois de entrar abre a página do link', async () => {
  const p = await abrir()
  await ir(p, '/operacoes/1')
  await preencherLogin(p, 'operador')
  await p.waitForURL('**/#/operacoes/1')
})

test('servidor fora ao abrir: avisa, mantém a conta e tentar novamente funciona', async () => {
  const p = await entrar()
  await p.route('**/rest/v1/**', (r) => r.abort())
  await p.reload()
  await visivel(p, 'Sem conexão com o servidor')
  assert.equal(await p.locator('#login').count(), 0)
  await p.unroute('**/rest/v1/**')
  await botao(p, 'Tentar novamente').click()
  await p.locator('.row.item').first().waitFor()
})

test('sessão expirada: explica, guarda o preenchimento e volta para a mesma tela', async () => {
  const p = await entrar()
  await ir(p, '/operacoes/nova')
  await p.fill('#client', 'Antes de expirar')
  await cilindro(p)
  await p.waitForTimeout(500) // o rascunho é guardado logo depois de digitar
  await expirarSessao(p)
  await p.reload()
  await visivel(p, 'Sua sessão expirou')
  await preencherLogin(p, 'operador')
  await p.waitForURL('**/#/operacoes/nova')
  await visivel(p, 'Recuperamos o que você estava preenchendo.')
  assert.equal(await p.inputValue('#client'), 'Antes de expirar')
})

test('rascunho de uma pessoa não aparece para outra', async () => {
  const p = await entrar()
  await ir(p, '/operacoes/nova')
  await p.fill('#client', 'Só do operador')
  await p.waitForTimeout(500)
  await expirarSessao(p)
  await p.reload()
  await visivel(p, 'Sua sessão expirou')
  await preencherLogin(p, 'admin')
  await p.waitForURL('**/#/operacoes/nova')
  assert.equal(await p.inputValue('#client'), '')
  assert.ok(!(await p.evaluate(() => JSON.stringify(sessionStorage))).includes('Só do operador'))
})

test('sair não deixa nada da pessoa no aparelho', async () => {
  const p = await entrar()
  await p.evaluate(() => localStorage.setItem('controlegas:v1:clientes-prontosoft', '{"v":1}'))
  await botao(p, 'Sair').click()
  await p.locator('#login').waitFor()
  await p.waitForTimeout(300)
  const guardado = await p.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)])
  assert.deepEqual(guardado.filter((k) => /clientes|auth-token|rascunho/.test(k)), [])
  await ir(p, '/operacoes/1')
  await p.locator('#login').waitFor()
  assert.equal(await p.locator('.row.item').count(), 0)
})

test('usuário inativado com o app aberto: vai para o login com explicação', async () => {
  const p = await entrar()
  await p.locator('.row.item').first().waitFor()
  await sql('update perfis set ativo = false where id = $1', [USUARIOS.operador])
  try {
    await p.getByRole('tab', { name: /Concluídas/ }).click()
    await visivel(p, 'Seu acesso foi encerrado. Procure o administrador.')
    await preencherLogin(p, 'operador')
    await visivel(p, 'Este usuário está inativo')
  } finally {
    await sql('update perfis set ativo = true where id = $1', [USUARIOS.operador])
  }
})

test('admin inativa e reativa; operador não vê a administração', async () => {
  const a = await entrar('admin')
  await ir(a, '/configuracoes')
  const linha = a.locator('.user', { hasText: '@operador' })
  await linha.getByRole('button', { name: 'Inativar' }).click()
  await a.locator('.dialog').getByRole('button', { name: 'Inativar' }).click()
  await linha.getByRole('button', { name: 'Reativar' }).click()
  await linha.getByRole('button', { name: 'Inativar' }).waitFor()
  assert.equal(novos.length, 2)
  assert.equal((await sql('select ativo from perfis where id = $1', [USUARIOS.operador]))[0].ativo, true)
  const o = await entrar()
  await ir(o, '/configuracoes')
  await visivel(o, 'Minha conta')
  assert.equal(await o.getByText('Novo usuário').count(), 0)
})
