/*
 * Intermediário entre o app e a ProntoSoft.
 *
 * - Guarda a chave da ProntoSoft em segredo (PRONTOSOFT_KEY): ela nunca vai para o app,
 *   porque também permite criar, alterar e excluir clientes.
 * - Uma vez por dia, às 6h (cron), baixa os clientes ativos e guarda uma lista enxuta no KV.
 *   Fora isso, só quando pedido pelo botão "Atualizar clientes" do app (GET /clientes?atualizar).
 * - Expõe uma única rota de leitura: GET /clientes, protegida por APP_TOKEN.
 *
 * Resposta de GET /clientes:
 *   { atualizadoEm, total, colunas: ['id','razao','fantasia','cidade','uf'], clientes: [[...], ...] }
 * As linhas vão como listas (não objetos) para a resposta ficar menor no celular.
 */

const API = 'https://api.prontosoft.com.br/v2'
const KV_KEY = 'clientes:v1'
const POR_PAGINA = 200 // máximo aceito pela ProntoSoft
// O plano grátis permite 50 chamadas externas por execução. Hoje são ~29 páginas.
const MAX_PAGINAS = 45
// "?atualizar" não força nova sincronização se a lista tiver menos que isso.
const INTERVALO_MINIMO_MS = 5 * 60 * 1000

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env)
    const url = new URL(request.url)

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    if (url.pathname !== '/clientes') return json({ erro: 'Rota não encontrada.' }, 404, cors)
    if (request.method !== 'GET') return json({ erro: 'Método não permitido.' }, 405, cors)
    if (!autorizado(request, env)) return json({ erro: 'Não autorizado.' }, 401, cors)

    let { value, metadata } = await env.CLIENTES.getWithMetadata(KV_KEY)
    const idade = metadata?.atualizadoEm ? Date.now() - Date.parse(metadata.atualizadoEm) : Infinity

    // Sem lista ainda (primeiro uso) ou pedido manual de atualização: sincroniza agora.
    if (!value || (url.searchParams.has('atualizar') && idade > INTERVALO_MINIMO_MS)) {
      try {
        ;({ value, metadata } = await sincronizar(env))
      } catch (e) {
        console.error('Falha ao sincronizar:', e)
        if (!value) return json({ erro: 'Não foi possível buscar os clientes na ProntoSoft.' }, 502, cors)
        // Se já havia lista, segue com ela.
      }
    }

    // O app manda a versão que já tem; se for a mesma, não precisa baixar de novo.
    const etag = `"${metadata.atualizadoEm}"`
    const headers = { ...cors, ETag: etag, 'Cache-Control': 'no-cache' }
    if (request.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers })
    return new Response(value, { headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } })
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(sincronizar(env))
  },
}

/** Baixa todos os clientes ativos da ProntoSoft e grava a lista enxuta no KV. */
async function sincronizar(env) {
  if (!env.PRONTOSOFT_KEY) throw new Error('PRONTOSOFT_KEY não configurada.')
  const clientes = []
  let aposId = 0

  for (let pagina = 1; ; pagina++) {
    if (pagina > MAX_PAGINAS) throw new Error(`Mais de ${MAX_PAGINAS} páginas de clientes: aumente o limite.`)
    const res = await fetch(`${API}/clientes?limite=${POR_PAGINA}&apos_id=${aposId}`, {
      headers: { 'X-Codigo-Integracao': env.PRONTOSOFT_KEY, Accept: 'application/json' },
    })
    const body = await res.json().catch(() => null)
    if (!res.ok || !body?.sucesso) {
      throw new Error(`ProntoSoft respondeu ${res.status}: ${body?.mensagem ?? 'sem mensagem'} (${body?.request_id ?? '-'})`)
    }

    for (const c of body.dados.itens) {
      if (c.status !== '1') continue // 2 = inativo
      const razao = limpar(c.razao)
      let fantasia = limpar(c.fantasia)
      if (fantasia.toLowerCase() === razao.toLowerCase()) fantasia = ''
      clientes.push([Number(c.id), razao, fantasia, limpar(c.cidade), limpar(c.estado).toUpperCase()])
    }

    const pg = body.dados.paginacao
    if (!pg.tem_mais) break
    aposId = pg.proximo_cursor
  }

  const atualizadoEm = new Date().toISOString()
  const value = JSON.stringify({
    atualizadoEm,
    total: clientes.length,
    colunas: ['id', 'razao', 'fantasia', 'cidade', 'uf'],
    clientes,
  })
  const metadata = { atualizadoEm, total: clientes.length }
  await env.CLIENTES.put(KV_KEY, value, { metadata })
  console.log(`Sincronizados ${clientes.length} clientes.`)
  return { value, metadata }
}

const limpar = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()

/** Confere o token do app (Authorization: Bearer ...) sem vazar o tempo da comparação. */
function autorizado(request, env) {
  const esperado = env.APP_TOKEN
  if (!esperado) return false
  const recebido = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (recebido.length !== esperado.length) return false
  let diff = 0
  for (let i = 0; i < esperado.length; i++) diff |= recebido.charCodeAt(i) ^ esperado.charCodeAt(i)
  return diff === 0
}

/** Libera o app chamar pelo navegador. ALLOWED_ORIGINS: lista separada por vírgula, ou "*". */
function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') ?? ''
  const permitidas = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const liberada = permitidas.includes('*') ? '*' : permitidas.includes(origin) ? origin : ''
  if (!liberada) return {}
  return {
    'Access-Control-Allow-Origin': liberada,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, If-None-Match',
    'Access-Control-Expose-Headers': 'ETag',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' },
  })
}
