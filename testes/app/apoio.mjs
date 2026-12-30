// Ações comuns dos testes de navegador (Chrome instalado no computador, sem janela).
import { after } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { iniciarServidor, PASTA_APP, SENHA } from '../servidor.mjs'

export const CO2 = [{ gas: 'co2', capacity: 10, unit: 'kg', quantity: 1, label: 'CO2 10 kg', gasName: 'CO2' }]
export const CELULAR = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }

/** Servidor + navegador para um arquivo de teste. Fecha tudo no fim e falha se houve erro de JavaScript. */
export async function preparar(opcoes = {}) {
  const s = await iniciarServidor({ dist: PASTA_APP, ...opcoes })
  const navegador = await chromium.launch({ channel: 'chrome', headless: true })
  const erros = []
  after(async () => {
    await navegador.close()
    await s.fechar()
    assert.deepEqual(erros, [], 'erros de JavaScript na página')
  })

  const abrir = async (opt = {}) => {
    const contexto = await navegador.newContext({ viewport: { width: 1200, height: 900 }, ...opt })
    const p = await contexto.newPage()
    p.setDefaultTimeout(8000)
    p.on('pageerror', (e) => erros.push(e.message))
    return p
  }
  const ir = (p, rota) => p.goto(`${s.url}/#${rota}`)
  const preencherLogin = async (p, login, senha = SENHA) => {
    await p.fill('#login', login)
    await p.fill('#password', senha)
    await p.click('button[type=submit]')
  }
  /** Página nova, em um aparelho novo, já com o usuário dentro do app. */
  const entrar = async (login = 'operador', opt) => {
    const p = await abrir(opt)
    await p.goto(s.url)
    await preencherLogin(p, login)
    await p.waitForURL('**/#/operacoes')
    return p
  }
  /** Cria uma retirada direto no banco e devolve o número. */
  const retirada = (uid, cliente, linhas = CO2) =>
    s.rpc(uid, 'criar_retirada', {
      p_cliente_nome: cliente, p_prontosoft_id: null, p_endereco: '', p_data: new Date().toISOString(),
      p_linhas: JSON.stringify(linhas), p_observacao: '', p_assinatura_path: '',
    }).then(Number)
  const sql = async (texto, valores) => (await s.db.query(texto, valores)).rows
  return { s, abrir, entrar, ir, preencherLogin, retirada, sql }
}

export const visivel = (p, texto) => p.getByText(texto).first().waitFor()
export const salvar = (p) => p.click('form button[type=submit]')
export const botao = (p, nome) => p.getByRole('button', { name: nome, exact: true })

export async function cilindro(p, tamanho = '10') {
  await p.locator('.size-btn', { hasText: new RegExp(`^\\s*${tamanho}\\s*$`) }).click()
  await p.click('.add')
}

export async function abrirAssinatura(p) {
  await p.locator('.sig-empty, .sig-actions .btn-outline').first().click()
  await p.locator('.sig-canvas').waitFor()
  await p.waitForTimeout(150) // o quadro se ajusta ao tamanho da tela
}

export async function riscar(p) {
  const r = await p.locator('.sig-canvas').boundingBox()
  const ponto = (x, y) => [r.x + r.width * x, r.y + r.height * y]
  await p.mouse.move(...ponto(0.2, 0.4))
  await p.mouse.down()
  await p.mouse.move(...ponto(0.4 + Math.random() * 0.1, 0.7), { steps: 6 })
  await p.mouse.move(...ponto(0.7, 0.4), { steps: 6 })
  await p.mouse.up()
}

export async function assinar(p) {
  await abrirAssinatura(p)
  await riscar(p)
  await p.locator('.sig-bar .btn-success').click()
  await p.locator('.sig-preview img').waitFor()
}

/** Espera o comprovante abrir, fecha e devolve o título. */
export async function comprovante(p) {
  await p.locator('.viewer .pdf-page').first().waitFor()
  const titulo = await p.locator('.bar-text p').innerText()
  await p.click('.close-btn')
  await p.locator('.viewer').waitFor({ state: 'detached' })
  return titulo
}

/** O servidor executa a função, mas a resposta se perde na 1ª vez. */
export async function perderResposta(p, funcao) {
  let n = 0
  await p.route(`**/rpc/${funcao}`, async (r) => {
    if (n++) return r.continue()
    await r.fetch()
    await r.abort('connectionreset')
  })
}

export const semRolagemLateral = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
