import { createRouter, createWebHashHistory } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { ehFalhaDeArquivo, recarregarVersaoNova } from '@/utils/atualizacao'
import { fecharCamadaDoTopo, fecharCamadas } from '@/utils/camadas'

import LoginView from '@/views/LoginView.vue'
import AppLayout from '@/layouts/AppLayout.vue'

// Hash history: funciona em qualquer hospedagem estática sem configuração extra.
const router = createRouter({
  history: createWebHashHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/login', name: 'login', component: LoginView, meta: { public: true } },
    {
      path: '/',
      component: AppLayout,
      children: [
        { path: '', redirect: { name: 'operacoes' } },
        {
          path: 'operacoes',
          name: 'operacoes',
          component: () => import('@/views/OperationsView.vue'),
          meta: { title: 'Operações' },
        },
        {
          path: 'operacoes/nova',
          name: 'retirada-nova',
          component: () => import('@/views/PickupFormView.vue'),
          meta: { title: 'Nova retirada' },
        },
        {
          path: 'operacoes/:numero(\\d+)',
          name: 'operacao',
          component: () => import('@/views/OperationDetailView.vue'),
          meta: { title: 'Operação' },
        },
        {
          path: 'operacoes/:numero(\\d+)/retirada',
          name: 'retirada-editar',
          component: () => import('@/views/PickupFormView.vue'),
          meta: { title: 'Editar retirada' },
        },
        {
          path: 'operacoes/:numero(\\d+)/entrega',
          name: 'entrega-registrar',
          component: () => import('@/views/DeliveryFormView.vue'),
          meta: { title: 'Registrar devolução' },
        },
        {
          path: 'configuracoes',
          name: 'configuracoes',
          component: () => import('@/views/UsersView.vue'),
          meta: { title: 'Configurações' },
        },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: { name: 'operacoes' } },
  ],
  scrollBehavior: (to, from) => (to.fullPath === from.fullPath ? false : { top: 0 }),
})

router.beforeEach(async (to) => {
  const auth = useAuthStore()
  await auth.init() // restaura a sessão salva antes de decidir (só espera na 1ª navegação)
  if (to.name === 'login') fecharCamadas()
  else if (fecharCamadaDoTopo()) return false // voltar com uma janela aberta: fecha só a janela
  if (to.meta.public) {
    return auth.isAuthenticated && to.name === 'login' ? { name: 'operacoes' } : true
  }
  if (!auth.isAuthenticated) return { name: 'login', query: { voltar: to.fullPath } }
  return true
})

// A tela não pôde ser baixada: versão nova publicada ou falta de internet.
router.onError(async (erro, to) => {
  console.error(erro)
  const mensagem = ehFalhaDeArquivo(erro) ? await recarregarVersaoNova(to.fullPath) : 'Não foi possível abrir a tela. Tente novamente.'
  if (!mensagem) return
  // Na abertura ainda não há tela nenhuma onde mostrar o aviso: App.vue mostra.
  if (router.currentRoute.value.matched.length) useUiStore().notify(mensagem, 'error')
  else useUiStore().falhaAbertura = mensagem
})

router.afterEach((to) => {
  document.title = to.meta.title ? `${to.meta.title} · Dioxigases Entregas` : 'Dioxigases Entregas'
})

export default router
