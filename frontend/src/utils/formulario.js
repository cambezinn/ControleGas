import { computed, nextTick, onBeforeUnmount, onMounted, onScopeDispose, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { SESSAO_EXPIRADA, useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { fecharCamadaDoTopo, fecharCamadas } from '@/utils/camadas'
import { apagarRascunho, guardarRascunho, lerRascunho } from '@/utils/rascunhos'

/*
 * Proteção do que foi digitado:
 *   - sair da tela com alterações pede confirmação;
 *   - o preenchimento fica guardado na aba (sessionStorage) e volta se a página for recarregada
 *     ou se a sessão expirar. É apagado ao salvar, descartar ou sair da conta.
 */
let perguntarAgora = null // do formulário aberto, se houver
/** Há um formulário com alterações? Pergunta antes de continuar (ex.: botão Sair). */
export const podeDescartar = () => perguntarAgora?.() ?? Promise.resolve(true)

// "key" é só a chave das linhas na tela: não conta como alteração.
const texto = (v) => JSON.stringify(v, (k, x) => (k === 'key' ? undefined : x))

/**
 * form: reactive com os campos. extra: reactive com dados que acompanham o rascunho (ex.: versão).
 * salvando: ref; enquanto for verdadeiro, ninguém sai da tela (o resultado do envio ainda não é conhecido).
 * Chame iniciar() quando o formulário estiver com os valores de partida.
 */
export function useProtecaoFormulario(form, extra, salvando) {
  const router = useRouter()
  const auth = useAuthStore()
  const ui = useUiStore()
  const dono = [auth.user?.id, useRoute().path]
  const partida = ref(null) // null = ainda não iniciado, ou já concluído
  let concluido = false
  const recuperado = ref(false)
  const confirmandoSaida = ref(false)
  let responder = null
  let timer = null

  const sujo = computed(() => partida.value !== null && texto(form) !== partida.value)

  function apagar() {
    clearTimeout(timer)
    apagarRascunho(...dono)
  }

  function guardar() {
    clearTimeout(timer)
    if (partida.value === null) return
    if (!sujo.value) return apagar()
    guardarRascunho(...dono, texto({ form, extra }))
  }

  /** restaurar(dados): opcional, ajusta os campos lidos do rascunho antes de aplicar. */
  function iniciar(restaurar = (dados) => dados) {
    partida.value = texto(form)
    const salvo = lerRascunho(...dono)
    if (!salvo?.form || texto(salvo.form) === partida.value) return
    Object.assign(form, restaurar(salvo.form))
    Object.assign(extra, salvo.extra)
    recuperado.value = true
  }

  /** Os valores atuais passam a ser o ponto de partida (nada a perder). */
  function reiniciar() {
    apagar()
    recuperado.value = false
    partida.value = texto(form)
  }

  /** Salvou: não há mais nada a proteger. */
  function concluir() {
    concluido = true
    apagar()
    partida.value = null
  }

  watch([form, extra], () => {
    clearTimeout(timer)
    timer = setTimeout(guardar, 300)
  })

  const aoEsconder = () => document.visibilityState === 'hidden' && guardar()
  onMounted(() => {
    window.addEventListener('pagehide', guardar)
    document.addEventListener('visibilitychange', aoEsconder)
  })
  onBeforeUnmount(() => {
    clearTimeout(timer)
    window.removeEventListener('pagehide', guardar)
    document.removeEventListener('visibilitychange', aoEsconder)
    responder?.(false)
  })

  /** Pergunta se pode descartar. Resolve com true ou false. */
  function perguntar() {
    if (salvando.value && !concluido) {
      ui.notify('Salvando. Aguarde um momento.')
      return Promise.resolve(false)
    }
    if (!sujo.value) return Promise.resolve(true)
    responder?.(false)
    confirmandoSaida.value = true
    return new Promise((resolve) => (responder = resolve))
  }
  perguntarAgora = perguntar
  onScopeDispose(() => perguntarAgora === perguntar && (perguntarAgora = null))

  onBeforeRouteLeave((to) => {
    if (to.name === 'login') {
      // Sessão expirada: o rascunho espera a pessoa entrar de novo. Nas outras saídas, ele já foi apagado.
      if (auth.aviso === SESSAO_EXPIRADA) guardar()
      else concluir()
      return true
    }
    if (concluido) {
      fecharCamadas()
      return true
    }
    if (fecharCamadaDoTopo()) return false
    if (!sujo.value && !salvando.value) return true
    // Recusa já e sai depois da resposta: com a navegação parada, um segundo "voltar" sairia do app.
    perguntar().then((sair) => sair && router.replace(to.fullPath))
    return false
  })

  async function responderSaida(sair) {
    confirmandoSaida.value = false
    if (sair) concluir()
    await nextTick() // a janela da pergunta precisa sair antes de mudar de tela
    responder?.(sair)
    responder = null
  }

  return { sujo, recuperado, confirmandoSaida, responderSaida, iniciar, guardar, reiniciar, concluir }
}
