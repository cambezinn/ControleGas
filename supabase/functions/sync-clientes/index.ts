// Copia os clientes ativos da ProntoSoft para a tabela public.clientes (sugestões do campo Cliente).
//
// POST, chamada de duas formas:
//   * pg_cron, todo dia às 6h de Brasília: cabeçalho "x-cron-token" (gerado e guardado no Vault do banco).
//   * botão "Atualizar clientes" do app: token do usuário logado. Não repete se a última tem menos de 5 min.
//
// A chave da ProntoSoft (segredo PRONTOSOFT_KEY) nunca vai para o app, porque também permite
// criar, alterar e excluir clientes. Aqui só se usa leitura.
import { CORS, ErroApp, clienteAdmin, json, usuarioQueChamou } from '../_shared/comum.ts'

const API = 'https://api.prontosoft.com.br/v2'
const POR_PAGINA = 200 // máximo aceito pela ProntoSoft
const MAX_PAGINAS = 200 // trava contra laço infinito (hoje são ~29 páginas)
const TEMPO_POR_PAGINA_MS = 20_000
// Conferido entre páginas: com a última (20 s), termina antes dos 2 min em que clientes_iniciar_sync
// considera a sincronização "em andamento" e em que o cron desiste de esperar.
const TEMPO_TOTAL_MS = 80_000

type Linha = [id: number, razao: string, fantasia: string, cidade: string, uf: string]

const limpar = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim()

/** Baixa todos os clientes ativos, página por página. */
async function baixarClientes(chave: string): Promise<Linha[]> {
  const limite = Date.now() + TEMPO_TOTAL_MS
  const clientes: Linha[] = []
  let aposId: number | string = 0

  for (let pagina = 1; ; pagina++) {
    if (pagina > MAX_PAGINAS) throw new Error(`Mais de ${MAX_PAGINAS} páginas de clientes: aumente o limite.`)
    if (Date.now() > limite) throw new Error('A ProntoSoft demorou demais para responder.')
    const res: Response = await fetch(`${API}/clientes?limite=${POR_PAGINA}&apos_id=${aposId}`, {
      headers: { 'X-Codigo-Integracao': chave, Accept: 'application/json' },
      signal: AbortSignal.timeout(TEMPO_POR_PAGINA_MS),
    })
    const body = await res.json().catch(() => null)
    if (!res.ok || !body?.sucesso) {
      throw new Error(`ProntoSoft respondeu ${res.status}: ${body?.mensagem ?? 'sem mensagem'} (${body?.request_id ?? '-'})`)
    }

    for (const c of body.dados.itens) {
      if (String(c.status) !== '1') continue // 2 = inativo
      const razao = limpar(c.razao)
      let fantasia = limpar(c.fantasia)
      if (fantasia.toLowerCase() === razao.toLowerCase()) fantasia = ''
      clientes.push([Number(c.id), razao, fantasia, limpar(c.cidade), limpar(c.estado).toUpperCase()])
    }

    const pg = body.dados.paginacao
    if (!pg.tem_mais) return clientes
    aposId = pg.proximo_cursor
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ erro: 'Método não permitido.' }, 405)

  try {
    const admin = clienteAdmin()

    const tokenCron = req.headers.get('x-cron-token')
    const manual = !tokenCron
    if (tokenCron) {
      const { data: ok, error } = await admin.rpc('clientes_token_cron_ok', { p_token: tokenCron })
      if (error) throw new Error(`Falha ao conferir o token do cron: ${error.message}`)
      if (!ok) throw new ErroApp('Não autorizado.', 401)
    } else {
      await usuarioQueChamou(req, admin)
    }

    const { data: iniciou, error: erroInicio } = await admin.rpc('clientes_iniciar_sync', { p_manual: manual })
    if (erroInicio) throw new Error(`Falha ao iniciar: ${erroInicio.message}`)
    // Já em andamento ou recente demais: o app segue com a lista que está no banco.
    if (!iniciou) return json({ sincronizado: false })

    try {
      const chave = Deno.env.get('PRONTOSOFT_KEY')
      if (!chave) throw new Error('PRONTOSOFT_KEY não configurada.')
      const clientes = await baixarClientes(chave)
      const { data: total, error } = await admin.rpc('clientes_substituir', { p_clientes: clientes })
      if (error) throw new Error(`Falha ao gravar: ${error.message}`)
      console.log(`Sincronizados ${total} clientes.`)
      return json({ sincronizado: true, total })
    } catch (e) {
      console.error('Falha ao sincronizar:', e)
      const { error } = await admin.rpc('clientes_sync_falhou', { p_erro: e instanceof Error ? e.message : String(e) })
      if (error) console.error('Falha ao registrar o erro:', error.message)
      throw new ErroApp('Não foi possível buscar os clientes na ProntoSoft.', 502)
    }
  } catch (e) {
    if (e instanceof ErroApp) return json({ erro: e.message }, e.status)
    console.error(e)
    return json({ erro: 'Erro interno. Tente novamente.' }, 500)
  }
})
