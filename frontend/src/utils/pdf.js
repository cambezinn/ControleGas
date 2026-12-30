import { formatDate, formatDateTime } from './format'
import { protocolR, protocolD, lineCapacity, totalQty, useOperationsStore } from '@/stores/operations'
import { totalsByGas } from '@/utils/gases'
import { useUiStore } from '@/stores/ui'
// Versão com cantos arredondados e transparentes (o PDF não tem CSS para arredondar).
import logoUrl from '@/assets/img/logo-arredondado.png'

const COMPANY = 'Dioxigases'

const NAVY = [10, 31, 68]
const INK = [20, 26, 40]
const MUTED = [90, 104, 131]
const LINE = [195, 205, 223]
const SOFT = [242, 245, 250]

// Textos de cada comprovante. R = retirada dos vazios, D = devolução dos cheios.
const KINDS = {
  R: {
    title: 'Comprovante de Retirada',
    dateLabel: 'Data e horário da retirada',
    listTitle: 'Cilindros recolhidos (vazios)',
    statement:
      'Declaro que os cilindros relacionados acima, vazios, foram recolhidos neste estabelecimento ' +
      `pela ${COMPANY} na data e horário informados.`,
  },
  D: {
    title: 'Comprovante de Devolução',
    dateLabel: 'Data e horário da devolução',
    listTitle: 'Cilindros devolvidos (cheios)',
    statement:
      'Declaro que recebi os cilindros relacionados acima, cheios, em perfeitas condições de uso e lacrados, ' +
      'na data e horário informados.',
  },
}

/**
 * Gera o comprovante da operação e abre a janela de compartilhamento (ShareDialog, no
 * layout): compartilhar por WhatsApp/e-mail etc., abrir/imprimir ou baixar.
 * O PDF é montado sempre a partir dos dados salvos: abrir de novo não gera protocolo
 * nem documento novo, só uma nova via do mesmo comprovante.
 *
 * @param {object} op   operação
 * @param {'R'|'D'} kind
 */
export async function abrirComprovante(op, kind) {
  const ui = useUiStore()
  const protocol = kind === 'R' ? protocolR(op.number) : protocolD(op.number)
  const pedido = Symbol('comprovante')
  const info = { pedido, protocol, title: KINDS[kind].title, clientName: op.clientName }
  ui.showPdf({ ...info, loading: true })

  try {
    const [{ jsPDF }, logo] = await Promise.all([
      import('jspdf'),
      carregarLogo(),
      // Sem conseguir baixar a assinatura, não gera: o comprovante sairia como se não tivesse sido assinado.
      useOperationsStore().garantirAssinaturas(op),
    ])
    const doc = montarPdf(new jsPDF({ unit: 'mm', format: 'a4' }), op, kind, logo)
    const blob = doc.output('blob')
    if (ui.pdf?.pedido !== pedido) return // fechou (ou abriu outro) enquanto este era gerado
    ui.showPdf({ ...info, loading: false, blob, fileName: `comprovante-${protocol}.pdf` })
  } catch (e) {
    if (ui.pdf?.pedido === pedido) ui.closePdf()
    throw e
  }
}

// A fonte padrão do PDF (Helvetica) cobre letras, números, acentos e os símbolos comuns
// (Windows-1252). O que estiver fora disso (emoji, setas etc.) é trocado para não
// sair como caracteres estranhos no comprovante.
const CP1252_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'
const SUBSTITUTOS = { '→': '->', '←': '<-', '≥': '>=', '≤': '<=', '≠': '!=', '✓': 'OK', '✔': 'OK' }

function pdfText(text) {
  return Array.from(String(text ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, '  '))
    .map((ch) => {
      const c = ch.codePointAt(0)
      if (ch === '\n' || (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || CP1252_EXTRA.includes(ch)) return ch
      return SUBSTITUTOS[ch] ?? ''
    })
    .join('')
}

async function carregarLogo() {
  try {
    const blob = await fetch(logoUrl).then((r) => r.blob())
    return await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.onerror = reject
      reader.readAsDataURL(blob)
    })
  } catch {
    return null // sem logo, o PDF sai só com o texto
  }
}

function montarPdf(doc, op, kind, logo) {
  const cfg = KINDS[kind]
  const stage = kind === 'R' ? op.pickup : op.delivery
  const protocol = kind === 'R' ? protocolR(op.number) : protocolD(op.number)

  const W = doc.internal.pageSize.getWidth()
  const H = doc.internal.pageSize.getHeight()
  const M = 18 // margem
  const contentW = W - M * 2
  const BOTTOM = H - 22 // limite antes do rodapé
  let y = 0

  doc.setProperties({ title: `${cfg.title} ${protocol} – ${COMPANY}`, author: COMPANY })

  // ---------- helpers ----------
  const font = (style, size, color = INK) => {
    doc.setFont('helvetica', style)
    doc.setFontSize(size)
    doc.setTextColor(...color)
  }
  const label = (text, x, yy) => {
    font('bold', 7.5, MUTED)
    doc.text(text.toUpperCase(), x, yy)
  }
  /** Escreve um valor com quebra de linha e devolve a altura usada. */
  const value = (text, x, yy, maxW, size = 11.5) => {
    font('normal', size)
    const lines = doc.splitTextToSize(pdfText(text), maxW)
    doc.text(lines, x, yy)
    return lines.length * size * 0.42
  }

  function cabecalho(compacto = false) {
    const h = compacto ? 22 : 34
    doc.setFillColor(...NAVY)
    doc.rect(0, 0, W, h, 'F')
    let tx = M
    if (logo) {
      const s = compacto ? 12 : 20
      doc.addImage(logo, 'PNG', M, (h - s) / 2, s, s, 'logo', 'FAST')
      tx = M + s + 5
    }
    font('bold', compacto ? 12 : 17, [255, 255, 255])
    doc.text(COMPANY, tx, compacto ? 12.5 : 15.5)
    font('normal', compacto ? 8.5 : 10.5, [255, 255, 255])
    doc.text(cfg.title, tx, compacto ? 17.5 : 22.5)
    // Protocolo em destaque à direita
    font('normal', 7.5, [200, 211, 232])
    if (!compacto) doc.text('PROTOCOLO', W - M, 12.5, { align: 'right' })
    font('bold', compacto ? 13 : 19, [255, 255, 255])
    doc.text(protocol, W - M, compacto ? 14 : 21, { align: 'right' })
    return h
  }

  function novaPagina() {
    doc.addPage()
    y = cabecalho(true) + 12
  }

  /** Garante espaço para `h` mm; se não couber, continua na próxima página. */
  const reservar = (h) => {
    if (y + h > BOTTOM) novaPagina()
  }

  // ---------- Cabeçalho ----------
  y = cabecalho() + 14

  // ---------- Dados da operação ----------
  label('Cliente', M, y)
  y += 6
  y += value(op.clientName, M, y, contentW, 13) + 5

  if (op.address) {
    label('Endereço', M, y)
    y += 5.5
    y += value(op.address, M, y, contentW, 10.5) + 5
  }

  const col = contentW / 3
  label(cfg.dateLabel, M, y)
  label('Protocolo', M + col, y)
  label(kind === 'R' ? 'Registrado por' : 'Referente à retirada', M + col * 2, y)
  y += 5.5
  value(formatDateTime(stage.at), M, y, col - 4)
  value(protocol, M + col, y, col - 4)
  if (kind === 'R') value(stage.by || '—', M + col * 2, y, col - 4)
  else value(`${protocolR(op.number)} de ${formatDate(op.pickup.at)}`, M + col * 2, y, col - 4)
  y += 11
  if (stage.correctedAt) {
    font('bold', 10)
    doc.text(`Corrigido em ${formatDateTime(stage.correctedAt)}. Substitui o comprovante ${protocol} anterior.`, M, y)
    y += 9
  }

  // ---------- Tabela de cilindros ----------
  font('bold', 11, NAVY)
  doc.text(cfg.listTitle, M, y)
  y += 4

  const cols = [
    { title: 'Qtd.', w: 18, align: 'center' },
    { title: 'Descrição', w: contentW - 18 - 52 - 32 },
    { title: 'Tipo de gás', w: 52 },
    { title: 'Capacidade', w: 32, align: 'right' },
  ]
  const cellX = (i) => M + cols.slice(0, i).reduce((s, c) => s + c.w, 0)
  const cellText = (text, i, yy) => {
    const c = cols[i]
    const pad = 3
    const x = c.align === 'center' ? cellX(i) + c.w / 2 : c.align === 'right' ? cellX(i) + c.w - pad : cellX(i) + pad
    doc.text(text, x, yy, { align: c.align || 'left' })
  }

  function cabecalhoTabela() {
    doc.setFillColor(...SOFT)
    doc.setDrawColor(...LINE)
    doc.setLineWidth(0.3)
    doc.rect(M, y, contentW, 8, 'FD')
    font('bold', 8, MUTED)
    cols.forEach((c, i) => cellText(c.title.toUpperCase(), i, y + 5.3))
    y += 8
  }

  cabecalhoTabela()
  const lines = stage.lines || []
  lines.forEach((l) => {
    font('normal', 10.5)
    const desc = doc.splitTextToSize(pdfText(l.label), cols[1].w - 6)
    const gas = doc.splitTextToSize(pdfText(l.gasName || '—'), cols[2].w - 6)
    const rowH = Math.max(desc.length, gas.length) * 4.6 + 4.2
    if (y + rowH > BOTTOM) {
      novaPagina()
      cabecalhoTabela()
    }
    const ty = y + 5.6
    font('bold', 11)
    cellText(String(l.quantity), 0, ty)
    font('normal', 10.5)
    doc.text(desc, cellX(1) + 3, ty)
    doc.text(gas, cellX(2) + 3, ty)
    cellText(pdfText(lineCapacity(l)), 3, ty)
    y += rowH
    doc.setDrawColor(...LINE)
    doc.line(M, y, M + contentW, y)
  })
  if (!lines.length) {
    font('normal', 10.5, MUTED)
    doc.text('Nenhum item registrado.', M + 3, y + 5.6)
    y += 9
    doc.line(M, y, M + contentW, y)
  }
  // Total de cilindros e, à direita, a soma por gás (tamanho × quantidade): "CO2 11 kg · Oxigênio 14 m³".
  reservar(9)
  font('bold', 10)
  cellText(String(totalQty(lines)), 0, y + 5.6)
  font('normal', 10, MUTED)
  const rotulo = `cilindro${totalQty(lines) === 1 ? '' : 's'} no total`
  doc.text(rotulo, cellX(1) + 3, y + 5.6)
  const porGas = pdfText(totalsByGas(lines).map((t) => t.text).join('  ·  '))
  if (porGas) {
    font('bold', 10, NAVY)
    const livre = contentW - (cellX(1) - M) - doc.getTextWidth(rotulo) - 14
    if (doc.getTextWidth(porGas) <= livre) {
      doc.text(porGas, M + contentW - 3, y + 5.6, { align: 'right' })
    } else {
      // Não cabe na mesma linha (muitos gases): vai para a linha de baixo.
      y += 6
      reservar(9)
      doc.text(porGas, M + contentW - 3, y + 5.6, { align: 'right' })
    }
  }
  y += 18

  // ---------- Observação ----------
  font('normal', 10.5)
  const obs = doc.splitTextToSize(pdfText(stage.notes || 'Nenhuma observação.'), contentW - 8)
  const obsH = obs.length * 4.6 + 12
  reservar(obsH + 4)
  label(kind === 'R' ? 'Observação' : 'Observação da devolução', M, y)
  y += 3
  doc.setFillColor(...SOFT)
  doc.setDrawColor(...LINE)
  doc.roundedRect(M, y, contentW, obsH - 3, 1.5, 1.5, 'FD')
  font('normal', 10.5, stage.notes ? INK : MUTED)
  doc.text(obs, M + 4, y + 6)
  y += obsH + 8

  // ---------- Declaração + assinatura ----------
  font('normal', 10, [40, 48, 66])
  const decl = doc.splitTextToSize(cfg.statement, contentW)
  // Entre a declaração e a linha vai a assinatura: 30 mm, ou menos (até 18) se for o que falta
  // para caber nesta página. Os 6 mm finais são as legendas embaixo da linha.
  const declH = decl.length * 4.4
  const LEGENDA = 6
  reservar(declH + 18 + LEGENDA)
  const espacoAss = Math.min(30, BOTTOM - y - declH - LEGENDA)
  doc.text(decl, M, y)
  y += declH + espacoAss

  const sigW = contentW * 0.62
  if (stage.signature) {
    // Assinatura coletada no aparelho: encaixa sobre a linha, mantendo a proporção.
    try {
      const props = doc.getImageProperties(stage.signature)
      const ratio = Math.min((sigW - 6) / props.width, (espacoAss - 6) / props.height)
      const iw = props.width * ratio
      const ih = props.height * ratio
      doc.addImage(stage.signature, 'PNG', M + 3, y - ih - 0.5, iw, ih, undefined, 'FAST')
    } catch (e) {
      console.warn('Assinatura inválida no PDF', e)
    }
    if (stage.signedAt) {
      font('normal', 11)
      doc.text(formatDate(stage.signedAt), M + sigW + 12, y - 2.5)
    }
  }
  doc.setDrawColor(40, 48, 66)
  doc.setLineWidth(0.4)
  doc.line(M, y, M + sigW, y)
  doc.line(M + sigW + 10, y, W - M, y)
  font('normal', 9, MUTED)
  doc.text('Assinatura do cliente', M, y + 5)
  doc.text('Data', M + sigW + 10, y + 5)

  // ---------- Rodapé em todas as páginas ----------
  const pages = doc.getNumberOfPages()
  const emitido = `Emitido em ${formatDateTime(stage.issuedAt || stage.at)}${
    stage.updatedAt ? ` · atualizado em ${formatDateTime(stage.updatedAt)}` : ''
  }`
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p)
    doc.setDrawColor(...LINE)
    doc.setLineWidth(0.3)
    doc.line(M, H - 16, W - M, H - 16)
    font('normal', 8, MUTED)
    doc.text(`${COMPANY} · ${cfg.title} ${protocol} · ${emitido}`, M, H - 11)
    doc.text(`Página ${p} de ${pages}`, W - M, H - 11, { align: 'right' })
  }

  return doc
}
