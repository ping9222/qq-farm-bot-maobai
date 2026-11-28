import { useStorage } from '@vueuse/core'
import axios from 'axios'
import NProgress from 'nprogress'
import { createRouter, createWebHistory } from 'vue-router'
import { menuRoutes, ranchMenuRoutes } from './menu'
import 'nprogress/nprogress.css'

NProgress.configure({ showSpinner: false })

const adminToken = useStorage('admin_token', '')
let validatedToken = ''
let validatingPromise: Promise<boolean> | null = null

async function ensureTokenValid() {
  const token = String(adminToken.value || '').trim()
  if (!token)
    return false

  if (validatedToken && validatedToken === token)
    return true

  if (validatingPromise)
    return validatingPromise

  validatingPromise = axios.get('/api/auth/validate', {
    headers: { 'x-admin-token': token },
    timeout: 6000,
  }).then((res) => {
    const ok = !!(res.data && res.data.ok)
    if (ok)
      validatedToken = token
    return ok
  }).catch(() => false).finally(() => {
    validatingPromise = null
  })

  return validatingPromise
}

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      component: () => import('@/layouts/DefaultLayout.vue'),
      children: [...menuRoutes, ...ranchMenuRoutes].map(route => ({
        path: route.path,
        name: route.name,
        component: route.component,
        meta: { adminOnly: route.adminOnly === true, gameSpace: route.gameSpace || 'farm', ranchSection: route.ranchSection },
      })),
    },
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/Login.vue'),
    },
    { path: '/dogs', redirect: '/dog' },
    { path: '/season-activity', redirect: '/activity' },
    { path: '/analytics', redirect: '/illustrated?tab=all' },
    {
      path: '/:pathMatch(.*)*',
      redirect: { name: 'dashboard' },
    },
  ],
})

router.beforeEach(async (to, _from) => {
  NProgress.start()

  if (to.name === 'login') {
    if (!adminToken.value) {
      validatedToken = ''
      return true
    }
    const valid = await ensureTokenValid()
    if (valid)
      return { name: 'dashboard' }
    adminToken.value = ''
    validatedToken = ''
    return true
  }

  if (!adminToken.value) {
    validatedToken = ''
    return { name: 'login' }
  }

  const valid = await ensureTokenValid()
  if (!valid) {
    adminToken.value = ''
    validatedToken = ''
    return { name: 'login' }
  }

  if (to.meta.adminOnly) {
    try {
      const response = await axios.get('/api/user/me', {
        headers: { 'x-admin-token': String(adminToken.value || '') },
        timeout: 6000,
      })
      if (response.data?.data?.role !== 'admin')
        return { name: 'dashboard' }
    }
    catch {
      return { name: 'dashboard' }
    }
  }

  return true
})

router.afterEach(() => {
  NProgress.done()
})

export default router
