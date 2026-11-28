'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')
const pinia = require('pinia')
const ts = require('typescript')
const vue = require('vue')

function harness() {
  pinia.setActivePinia(pinia.createPinia())
  const account = { currentAccountId: 'account-1' }
  const requests = []
  const events = new Map()
  const subscriptions = []
  const socket = {
    connected: false,
    auth: {},
    on(name, fn) { events.set(name, fn) },
    off(name) { events.delete(name) },
    emit(name, payload) {
      if (name === 'subscribe')
        subscriptions.push(payload)
    },
    connect() {
      this.connected = true
      events.get('connect')?.()
    },
    disconnect() {
      this.connected = false
      events.get('disconnect')?.()
    },
    receive(name, payload) { events.get(name)?.(payload) },
  }
  const imports = {
    vue,
    pinia,
    '@vueuse/core': { useStorage: () => vue.ref('test-token') },
    'socket.io-client': { io: () => socket },
    '@/stores/account': { useAccountStore: () => account },
    '@/api': {
      default: {
        get(url, options) {
          return new Promise((resolve, reject) => requests.push({ url, options, resolve, reject }))
        },
      },
    },
  }
  const source = fs.readFileSync(path.join(__dirname, '../src/stores/status.ts'), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}
  vm.runInNewContext(compiled, {
    exports,
    require(name) {
      if (!Object.hasOwn(imports, name))
        throw new Error(`Unexpected import: ${name}`)
      return imports[name]
    },
    AbortController,
    console,
  })
  return { store: exports.useStatusStore(), account, requests, socket, subscriptions }
}

test('repeated connection checks subscribe only once, switching and reconnecting still subscribe', () => {
  const h = harness()
  for (let index = 0; index < 20; index++) h.store.connectRealtime('account-1')
  assert.equal(h.subscriptions.length, 1)
  h.account.currentAccountId = 'account-2'
  h.store.connectRealtime('account-2')
  assert.equal(h.subscriptions.length, 2)
  assert.equal(h.subscriptions[1].accountId, 'account-2')
  h.socket.disconnect()
  h.store.connectRealtime('account-2')
  assert.equal(h.subscriptions.length, 3)
  h.store.disconnectRealtime()
})

test('overlapping dashboard refreshes share one HTTP status request', async () => {
  const h = harness()
  const pending = Array.from({ length: 20 }, () => h.store.fetchStatus('account-1'))
  assert.equal(h.requests.length, 1)
  h.requests[0].resolve({ data: { ok: true, data: { status: { gold: 100 }, _state: { revision: 3 } } } })
  await Promise.all(pending)
  assert.equal(h.store.status.status.gold, 100)
  assert.equal(h.store.loading, false)
  const next = h.store.fetchStatus('account-1')
  assert.equal(h.requests.length, 2)
  h.requests[1].resolve({ data: { ok: true, data: { status: { gold: 200 }, _state: { revision: 4 } } } })
  await next
  assert.equal(h.store.status.status.gold, 200)
})

test('account switching aborts old requests and discards late results even after switching back', async () => {
  const h = harness()
  h.store.connectRealtime('account-1')
  const old = h.store.fetchStatus('account-1')
  h.account.currentAccountId = 'account-2'
  h.store.connectRealtime('account-2')
  assert.equal(h.requests[0].options.signal.aborted, true)
  const current = h.store.fetchStatus('account-2')
  h.requests[1].resolve({ data: { ok: true, data: { status: { gold: 222 } } } })
  await current
  h.socket.receive('status:update', { accountId: 'account-1', status: { status: { gold: 999 } } })
  assert.equal(h.store.status.status.gold, 222)
  h.account.currentAccountId = 'account-1'
  h.store.connectRealtime('account-1')
  h.requests[0].resolve({ data: { ok: true, data: { status: { gold: 111 } } } })
  await old
  assert.equal(h.store.status, null)
  assert.equal(h.store.error, '')
  h.store.disconnectRealtime()
})

test('status snapshots are immutable shallow refs and newer realtime revisions win', async () => {
  const h = harness()
  h.store.connectRealtime('account-1')
  const pending = h.store.fetchStatus('account-1')
  h.socket.receive('status:update', {
    accountId: 'account-1',
    status: { status: { gold: 300 }, _state: { revision: 8 } },
  })
  h.requests[0].resolve({ data: { ok: true, data: { status: { gold: 100 }, _state: { revision: 7 } } } })
  await pending
  assert.equal(h.store.status.status.gold, 300)
  assert.equal(vue.isReactive(h.store.status.status), false)
  h.store.disconnectRealtime()
})
