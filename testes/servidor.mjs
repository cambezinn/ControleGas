// Supabase de mentira para os testes: as migrações reais rodam em um Postgres embutido (PGlite),
// com papéis e RLS, e um servidor HTTP responde o pedaço da API que o app usa.
// Só dados fictícios: nada aqui fala com o projeto de produção.
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'

const PASTA_MIGRACOES = fileURLToPath(new URL('../supabase/migrations/', import.meta.url))
// Precisa de pg_cron, pg_net e Vault, que não existem no PGlite.
const SEM_SUPORTE = /sync_clientes_cron/

export const USUARIOS = {
  operador: '00000000-0000-4000-8000-000000000001',
  admin: '00000000-0000-4000-8000-000000000002',
  suporte: '00000000-0000-4000-8000-000000000003',
}
const NOMES = { operador: 'Carlos', admin: 'Chefe', suporte: 'Suporte' }
export const SENHA = 'senha-teste'
/** App compilado para os testes: fora do projeto, que pode estar em uma pasta sincronizada. */
export const PASTA_APP = path.join(os.tmpdir(), 'controlegas-testes', 'app')
/** Endereço do Supabase usado ao compilar o app para os testes (app/compilar.mjs). */
export const ENDERECO_NO_APP = 'http://supabase.teste'

/** O mínimo do Supabase de que as migrações dependem. */
const BASE = `
  create role anon; create role authenticated; create role service_role;
  create schema auth; create schema storage; create schema extensions;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('teste.uid', true), '')::uuid $$;
  create function auth.jwt() returns jsonb language sql stable
    as $$ select coalesce(nullif(current_setting('teste.jwt', true), ''), '{}')::jsonb $$;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (bucket_id text, name text, primary key (bucket_id, name));
  alter table storage.objects enable row level security;
  grant usage on schema auth, storage, public to anon, authenticated;
  grant all on storage.objects to authenticated;
  grant execute on function auth.uid() to anon, authenticated;
`

/**
 * Abre um banco novo, em memória, com as migrações aplicadas e um usuário de cada papel.
 * ate: aplica só as migrações anteriores a este arquivo (para testar a passagem de uma versão à outra).
 */
export async function abrirBanco({ ate = null } = {}) {
  const db = new PGlite()
  await db.exec(BASE)
  const aplicar = (arquivo) => db.exec(fs.readFileSync(path.join(PASTA_MIGRACOES, arquivo), 'utf8'))
  for (const arquivo of fs.readdirSync(PASTA_MIGRACOES).sort()) {
    if (ate && arquivo >= ate) break
    if (!SEM_SUPORTE.test(arquivo)) await aplicar(arquivo)
  }
  for (const [login, id] of Object.entries(USUARIOS)) {
    await db.query('insert into auth.users values ($1)', [id])
    await db.query('insert into public.perfis (id, nome, login, papel, oculto) values ($1, $2, $3, $4, $5)', [
      id, NOMES[login], login, login, login === 'suporte',
    ])
  }

  /** Executa fn em uma transação como o usuário (ou anon, se uid for nulo), com o RLS valendo. */
  const como = (uid, fn, jwt = {}) =>
    db.transaction(async (t) => {
      await t.query("select set_config('teste.uid', $1, true), set_config('teste.jwt', $2, true)", [uid ?? '', JSON.stringify(jwt)])
      await t.exec(`set local role ${uid ? 'authenticated' : 'anon'}`)
      return fn(t)
    })

  /** Chama uma função do banco com parâmetros nomeados, como o supabase.rpc(). */
  const rpc = (uid, nome, params = {}, jwt = {}) =>
    como(uid, async (t) => {
      const chaves = Object.keys(params)
      const args = chaves.map((k, i) => `${k} => $${i + 1}`).join(', ')
      return (await t.query(`select public.${nome}(${args}) as v`, chaves.map((k) => params[k]))).rows[0].v
    }, jwt)

  return { db, aplicar, como, rpc }
}

// ---------------------------------------------------------------------------
// Servidor HTTP
// ---------------------------------------------------------------------------
const TIPOS = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg',
}

/** Erro que vira resposta no formato da API. */
class ErroHttp extends Error {
  constructor(status, corpo) {
    super(corpo.message ?? corpo.msg)
    this.status = status
    this.corpo = corpo
  }
}

/** Filtros do PostgREST que o app usa em operacoes → SQL. Lança erro no que não conhece. */
function filtrosDeOperacoes(params) {
  const valores = []
  const p = (v) => `$${valores.push(v)}`
  const OPERADORES = { eq: '=', lt: '<', ilike: 'ilike' }

  const condicao = (coluna, texto) => {
    const m = texto.match(/^(eq|lt|ilike)\.(.*)$/s)
    if (!m || !/^(etapas\.)?[a-z_]+$/.test(coluna)) throw new Error(`filtro não suportado: ${coluna}=${texto}`)
    const [, op, valor] = m
    if (coluna.startsWith('etapas.')) {
      return `exists (select 1 from public.etapas z where z.operacao_numero = o.numero and z.${coluna.slice(7)} ${OPERADORES[op]} ${p(valor)})`
    }
    return `o.${coluna} ${OPERADORES[op]} ${p(valor)}`
  }

  const partes = []
  for (const [chave, valor] of params) {
    if (['select', 'order', 'limit'].includes(chave)) continue
    if (chave !== 'or') {
      partes.push(condicao(chave, valor))
      continue
    }
    // or=(numero.eq.1,cliente_busca.ilike."%texto%") — o valor entre aspas pode ter vírgula e parêntese.
    const itens = [...valor.slice(1, -1).matchAll(/([a-z_]+)\.(eq|lt|ilike)\.(?:"((?:\\.|[^"\\])*)"|([^,]*))(?:,|$)/gs)]
    if (!itens.length || itens.map((i) => i[0]).join('') !== valor.slice(1, -1)) throw new Error(`or não suportado: ${valor}`)
    const ou = itens.map(([, col, op, aspas, simples]) => condicao(col, `${op}.${aspas?.replace(/\\(.)/gs, '$1') ?? simples}`))
    partes.push(`(${ou.join(' or ')})`)
  }
  return { where: partes.length ? ` where ${partes.join(' and ')}` : '', valores }
}

/**
 * Sobe o servidor. dist: pasta do app compilado (opcional). porta 0 = qualquer uma livre.
 * funcoes: Edge Functions simuladas, { nome: async ({ uid, corpo, banco }) => ({ status, dados }) }.
 */
export async function iniciarServidor({ dist = null, porta = 0, funcoes = {} } = {}) {
  const banco = await abrirBanco()
  const { db, como, rpc } = banco
  const arquivos = new Map() // assinaturas "no Storage": nome → PNG
  const chamadas = [] // nomes das RPCs e 'upload', na ordem, para os testes conferirem

  const base64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const usuario = (id) => ({
    id, aud: 'authenticated', role: 'authenticated', email: 'teste@controlegas.invalid',
    app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString(),
  })
  // senhaEm: quando a senha foi digitada (segundos). Renovar a sessão mantém a hora original.
  const sessao = (id, senhaEm) => {
    const exp = Math.floor(Date.now() / 1000) + 3600
    const token = `${base64({ alg: 'HS256', typ: 'JWT' })}.${base64({ sub: id, exp, role: 'authenticated', amr: [{ method: 'password', timestamp: senhaEm }] })}.teste`
    return { access_token: token, refresh_token: `r-${senhaEm}-${id}`, token_type: 'bearer', expires_in: 3600, expires_at: exp, user: usuario(id) }
  }
  const tokenDe = (req) => {
    try {
      return JSON.parse(Buffer.from(req.headers.authorization.split('.')[1], 'base64url'))
    } catch {
      return {}
    }
  }

  async function autenticar(corpo, tipo) {
    let id
    let senhaEm = Math.floor(Date.now() / 1000)
    if (tipo === 'refresh_token') [, senhaEm, id] = corpo.refresh_token?.match(/^r-(\d+)-(.+)$/) ?? []
    else {
      const login = corpo.email?.split('@')[0]
      id = corpo.password === SENHA ? (await db.query('select id from public.perfis where login = $1', [login])).rows[0]?.id : null
    }
    if (!id) throw new ErroHttp(400, { code: 'invalid_credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' })
    const { rows } = await db.query('select ativo from public.perfis where id = $1', [id])
    if (!rows[0]?.ativo) throw new ErroHttp(400, { code: 'user_banned', error_code: 'user_banned', msg: 'User is banned' })
    return sessao(id, Number(senhaEm))
  }

  /** Devolve { status, dados, cabecalhos } ou null se não é uma rota da API. */
  async function api(req, url, corpoBruto) {
    const rota = url.pathname
    const jwt = tokenDe(req)
    const uid = jwt.sub ?? null
    const corpo = () => JSON.parse(corpoBruto.toString() || '{}')

    if (rota === '/auth/v1/token') return { dados: await autenticar(corpo(), url.searchParams.get('grant_type')) }
    if (rota === '/auth/v1/logout') return { status: 204 }
    if (rota === '/auth/v1/user') return { dados: usuario(uid) }

    if (rota.startsWith('/rest/v1/rpc/')) {
      const nome = rota.split('/').pop()
      if (!/^[a-z_]+$/.test(nome)) throw new Error(`rpc inválida: ${nome}`)
      chamadas.push(nome)
      const v = await rpc(uid, nome, corpo(), jwt)
      return v == null || v === '' ? { status: 204 } : { dados: v }
    }
    if (rota === '/rest/v1/perfis') {
      const id = url.searchParams.get('id')?.replace(/^eq\./, '')
      const sql = `select id, nome, login, papel, ativo, oculto from public.perfis${id ? ' where id = $1' : ''} order by nome`
      return { dados: (await como(uid, (t) => t.query(sql, id ? [id] : []))).rows }
    }
    if (rota === '/rest/v1/operacoes') {
      const { where, valores } = filtrosDeOperacoes(url.searchParams)
      if (req.method === 'HEAD') {
        const { rows } = await como(uid, (t) => t.query(`select count(*)::int as n from public.operacoes o${where}`, valores))
        return { cabecalhos: { 'content-range': `*/${rows[0].n}` } }
      }
      const limite = Number(url.searchParams.get('limit')) || 1000
      const { rows } = await como(uid, (t) =>
        t.query(
          `select o.*, (select coalesce(jsonb_agg(to_jsonb(e)), '[]') from public.etapas e where e.operacao_numero = o.numero) as etapas
             from public.operacoes o${where} order by o.numero desc limit ${limite}`,
          valores,
        ),
      )
      return { dados: rows }
    }
    if (rota.startsWith('/storage/v1/object/')) return armazenamento(req, rota, uid, corpoBruto)
    if (rota.startsWith('/functions/v1/')) {
      const fn = funcoes[rota.split('/').pop()]
      if (!fn) throw new ErroHttp(404, { message: 'função não simulada' })
      return fn({ uid, corpo: corpo(), banco })
    }
    if (/^\/(rest|auth|storage)\//.test(rota)) throw new Error(`rota não simulada: ${req.method} ${rota}`)
    return null
  }

  async function armazenamento(req, rota, uid, corpoBruto) {
    const nome = rota.split('/assinaturas/')[1]
    if (req.method === 'POST') {
      const inicio = corpoBruto.indexOf(Buffer.from('\x89PNG', 'latin1'))
      if (inicio === -1) throw new ErroHttp(415, { statusCode: '415', error: 'invalid_mime_type', message: 'mime type not supported' })
      const png = corpoBruto.subarray(inicio, corpoBruto.indexOf(Buffer.from('IEND'), inicio) + 8)
      if (png.length > 524288) throw new ErroHttp(413, { statusCode: '413', error: 'Payload too large', message: 'The object exceeded the maximum allowed size' })
      if (arquivos.has(nome)) throw new ErroHttp(400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' })
      await como(uid, (t) => t.query("insert into storage.objects values ('assinaturas', $1)", [nome]))
      arquivos.set(nome, png)
      chamadas.push('upload')
      return { dados: { Key: `assinaturas/${nome}`, path: nome, Id: '1' } }
    }
    if (req.method === 'DELETE') {
      const nomes = JSON.parse(corpoBruto.toString()).prefixes
      const { rows } = await como(uid, (t) => t.query('delete from storage.objects where name = any($1) returning name', [nomes]))
      rows.forEach((r) => arquivos.delete(r.name))
      return { dados: rows }
    }
    if (!uid || !arquivos.has(nome)) throw new ErroHttp(400, { statusCode: '404', error: 'not_found', message: 'Object not found' })
    return { dados: arquivos.get(nome), cabecalhos: { 'content-type': 'image/png' } }
  }

  function estatico(url) {
    if (!dist) return { status: 404 }
    const arquivo = path.join(dist, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname))
    if (!fs.existsSync(arquivo)) return { status: 404 }
    let dados = fs.readFileSync(arquivo)
    // O app é compilado uma vez só; cada servidor de teste põe o próprio endereço no lugar.
    if (arquivo.endsWith('.js') && dados.includes(ENDERECO_NO_APP)) {
      dados = Buffer.from(dados.toString().replaceAll(ENDERECO_NO_APP, `http://localhost:${servidor.address().port}`))
    }
    return { dados, cabecalhos: { 'content-type': TIPOS[path.extname(arquivo)] ?? 'application/octet-stream' } }
  }

  const servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local')
    const partes = []
    for await (const parte of req) partes.push(parte)
    let r
    try {
      r = (await api(req, url, Buffer.concat(partes))) ?? estatico(url)
    } catch (e) {
      if (e instanceof ErroHttp) r = { status: e.status, dados: e.corpo }
      else if (e.code) {
        // Erro do Postgres, como o PostgREST devolve.
        r = { status: e.code === '42501' ? 403 : 400, dados: { code: e.code, message: e.message, details: null, hint: null } }
      } else {
        console.error('servidor de teste:', e)
        r = { status: 500, dados: { message: String(e) } }
      }
    }
    res.writeHead(r.status ?? 200, { 'content-type': 'application/json', ...r.cabecalhos })
    if (req.method === 'HEAD' || r.dados === undefined) res.end()
    else res.end(Buffer.isBuffer(r.dados) ? r.dados : JSON.stringify(r.dados, (_, v) => (typeof v === 'bigint' ? Number(v) : v)))
  })
  await new Promise((ok) => servidor.listen(porta, ok))

  return {
    ...banco, arquivos, chamadas,
    url: `http://localhost:${servidor.address().port}`,
    fechar: async () => {
      servidor.closeAllConnections()
      await new Promise((ok) => servidor.close(ok))
      await db.close()
    },
  }
}
