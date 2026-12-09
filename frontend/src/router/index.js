import { createRouter, createWebHashHistory } from 'vue-router'
import { useAuthStore } from '@/stores/auth'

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
          meta: { title: 'Registrar entrega' },
        },
        {
          path: 'itens',
          name: 'itens',
          component: () => import('@/views/ItemsView.vue'),
          meta: { title: 'Itens' },
        },
        {
          path: 'configuracoes',
          name: 'configuracoes',
          component: () => import('@/views/UsersView.vue'),
          meta: { title: 'Configurações' },
        },
        { path: 'usuarios', redirect: { name: 'configuracoes' } },
        // Endereços da versão anterior (entregas) continuam funcionando.
        { path: 'entregas', redirect: { name: 'operacoes' } },
        { path: 'entregas/nova', redirect: { name: 'retirada-nova' } },
        { path: 'entregas/:numero(\\d+)', redirect: (to) => ({ name: 'operacao', params: to.params }) },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: { name: 'operacoes' } },
  ],
  scrollBehavior: () => ({ top: 0 }),
})

router.beforeEach((to) => {
  const auth = useAuthStore()
  if (to.meta.public) {
    return auth.isAuthenticated && to.name === 'login' ? { name: 'operacoes' } : true
  }
  if (!auth.isAuthenticated) return { name: 'login' }
  return true
})

router.afterEach((to) => {
  document.title = to.meta.title ? `${to.meta.title} · Dioxigases Entregas` : 'Dioxigases Entregas'
})

export default router
