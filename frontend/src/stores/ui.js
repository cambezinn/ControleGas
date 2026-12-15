import { defineStore, acceptHMRUpdate } from 'pinia'

let timer = null

// Aviso rápido (toast) exibido pelo layout principal.
export const useUiStore = defineStore('ui', {
  state: () => ({
    toast: null, // { message, type }
    // Comprovante na janela de compartilhar: { protocol, title, clientName, loading, blob?, fileName? }
    pdf: null,
  }),
  actions: {
    showPdf(pdf) {
      this.pdf = pdf
    },
    closePdf() {
      this.pdf = null
    },
    notify(message, type = 'success') {
      this.toast = { message, type, at: Date.now() }
      clearTimeout(timer)
      timer = setTimeout(() => (this.toast = null), 3200)
    },
    dismiss() {
      clearTimeout(timer)
      this.toast = null
    },
  },
})

// Atualiza a store sem recarregar a página durante o desenvolvimento.
if (import.meta.hot) import.meta.hot.accept(acceptHMRUpdate(useUiStore, import.meta.hot))
