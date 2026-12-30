import { onScopeDispose, watch } from 'vue'

/*
 * Janelas por cima da tela (assinatura, comprovante, confirmações). O botão voltar do celular
 * fecha a que está no topo em vez de sair da página: quem decide é o roteador (router/index.js)
 * e a proteção dos formulários (utils/formulario.js).
 */
const abertas = []
let focoAnterior = null

/** Com uma janela aberta, o app atrás dela não rola nem recebe teclado. No fim, o foco volta para onde estava. */
function ajustarFundo() {
  const app = document.getElementById('app')
  const aberta = abertas.length > 0
  if (aberta === app.inert) return
  if (aberta) focoAnterior = document.activeElement
  app.inert = aberta
  document.documentElement.classList.toggle('no-scroll', aberta)
  if (!aberta) focoAnterior?.focus?.({ preventScroll: true })
}

/** Fecha a janela do topo. Devolve false se não havia nenhuma. */
export function fecharCamadaDoTopo() {
  const camada = abertas.pop()
  ajustarFundo()
  camada?.fechar()
  return Boolean(camada)
}

export function fecharCamadas() {
  while (fecharCamadaDoTopo());
}

/** Registra uma janela enquanto `aberta` (ref ou função) for verdadeira. */
export function useCamada(aberta, fechar) {
  const camada = { fechar }
  const tirar = () => {
    const i = abertas.indexOf(camada)
    if (i === -1) return
    abertas.splice(i, 1)
    ajustarFundo()
  }
  watch(
    aberta,
    (sim) => {
      tirar()
      if (!sim) return
      abertas.push(camada)
      ajustarFundo()
    },
    { immediate: true, flush: 'sync' },
  )
  onScopeDispose(tirar)
}
