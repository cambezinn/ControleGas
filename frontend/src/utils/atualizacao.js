/*
 * As telas são baixadas só quando abertas. Depois de uma nova publicação, os arquivos da versão
 * anterior deixam de existir e quem estava com o app aberto não consegue abrir a próxima tela.
 * A saída é recarregar a página, que traz a versão nova.
 */
const MARCA = 'controlegas:recarregado-em'
const AVISO = 'controlegas:aviso'
const INTERVALO_MS = 60_000 // não recarrega de novo antes disso (evita recarregar sem parar)

export const ehFalhaDeArquivo = (e) =>
  /dynamically imported module|importing a module script|module script failed|unable to preload|mime type/i.test(
    String(e?.message ?? e),
  )

/**
 * Recarrega o app na versão nova, abrindo `destino` (caminho da rota).
 * Devolve a mensagem para mostrar quando não dá para recarregar.
 */
export async function recarregarVersaoNova(destino) {
  // Sem internet a falha é a mesma; recarregar deixaria a pessoa sem o app.
  const online = await fetch(import.meta.env.BASE_URL, { cache: 'no-store' }).then((r) => r.ok, () => false)
  if (!online) return 'Sem conexão. Verifique a internet e tente novamente.'
  try {
    if (Date.now() - Number(sessionStorage.getItem(MARCA)) < INTERVALO_MS) {
      return 'A tela não carregou. Aguarde um minuto e recarregue a página.'
    }
    sessionStorage.setItem(MARCA, String(Date.now()))
    sessionStorage.setItem(AVISO, 'O aplicativo foi atualizado para a versão mais recente.')
  } catch {
    // Sem onde anotar, não há como evitar recarregar sem parar.
    return 'Há uma nova versão do aplicativo. Recarregue a página.'
  }
  history.replaceState(history.state, '', `#${destino}`)
  location.reload()
  return ''
}

/** Aviso deixado antes de recarregar (mostrado uma vez). */
export function avisoDeAtualizacao() {
  try {
    const aviso = sessionStorage.getItem(AVISO)
    sessionStorage.removeItem(AVISO)
    return aviso
  } catch {
    return null
  }
}
