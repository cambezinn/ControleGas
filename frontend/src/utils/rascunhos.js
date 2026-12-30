/*
 * Preenchimento ainda não salvo, guardado só nesta aba (sessionStorage), por usuário e tela.
 * Ver utils/formulario.js.
 */
const PREFIXO = 'controlegas:rascunho:'
const chave = (usuario, tela) => `${PREFIXO}${usuario}:${tela}`

export function lerRascunho(usuario, tela) {
  try {
    return JSON.parse(sessionStorage.getItem(chave(usuario, tela)))
  } catch {
    return null
  }
}

export function guardarRascunho(usuario, tela, texto) {
  try {
    sessionStorage.setItem(chave(usuario, tela), texto)
  } catch {
    /* sem espaço ou aba privada: segue só em memória */
  }
}

export function apagarRascunho(usuario, tela) {
  try {
    sessionStorage.removeItem(chave(usuario, tela))
  } catch {
    /* ignora */
  }
}

/** Apaga os rascunhos de todos os usuários, menos os de `exceto`. */
export function apagarRascunhos(exceto = null) {
  try {
    Object.keys(sessionStorage)
      .filter((k) => k.startsWith(PREFIXO) && !(exceto && k.startsWith(chave(exceto, ''))))
      .forEach((k) => sessionStorage.removeItem(k))
  } catch {
    /* ignora */
  }
}
