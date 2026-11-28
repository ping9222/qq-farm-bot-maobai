'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')
const pinia = require('pinia')
const ts = require('typescript')
const vue = require('vue')

function loadModule(file, imports) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  vm.runInNewContext(compiled.outputText, {
    exports,
    require(name) {
      if (!Object.hasOwn(imports, name))
        throw new Error(`Unexpected import: ${name}`)
      return imports[name]
    },
  })
  return exports
}

test('live friend activity does not refresh ranch state until the patrol finishes', async () => {
  const refreshes = []
  const account = {
    currentAccountId: vue.ref('account-1'),
    currentAccount: vue.ref({ running: true }),
  }
  const ranch = { load: async (...args) => refreshes.push(args), loading: false, busy: false }
  const status = vue.reactive({
    statusAccountId: 'account-1',
    status: { ranch: { revision: 0, viewRevision: 0 }, v4: { ranchFriendPatrol: { lastPatrol: null } } },
  })
  const { useRanchLoader } = loadModule('src/components/ranch/ranch-shared.ts', {
    '@vueuse/core': {},
    'pinia': { storeToRefs: store => store },
    'vue': { ...vue, onBeforeUnmount() {} },
    'vue-router': {},
    '@/stores/account': { useAccountStore: () => account },
    '@/stores/ranch': { useRanchStore: () => ranch },
    '@/stores/toast': {},
    '@/stores/status': { useStatusStore: () => status },
  })
  const scope = vue.effectScope()
  try {
    scope.run(() => useRanchLoader('animals'))
    for (let revision = 1; revision <= 10; revision++) {
      status.status = { ...status.status, ranch: { revision, viewRevision: 0 } }
      await vue.nextTick()
    }
    assert.equal(refreshes.length, 1)
    status.status.v4.ranchFriendPatrol.lastPatrol = { startedAt: 42, confirmedFriends: 10 }
    await vue.nextTick()
    assert.equal(refreshes.length, 2)
    status.status.ranch.viewRevision++
    await vue.nextTick()
    assert.equal(refreshes.length, 3)
  }
  finally {
    scope.stop()
  }
})

test('overlapping guestbook background checks read once and only the first caller can notify', async () => {
  pinia.setActivePinia(pinia.createPinia())
  const requests = []
  const { useGuestbookStore } = loadModule('src/stores/guestbook.ts', {
    '@vueuse/core': { useStorage: (_key, initial) => vue.ref(initial) },
    'pinia': pinia,
    'vue': vue,
    '@/api': { default: { get: () => new Promise(resolve => requests.push(resolve)) } },
  })
  const store = useGuestbookStore()
  store.observeSnapshot('account-1', { messages: [] })
  const initial = store.checkForNewMessages('account-1')
  const duplicate = store.checkForNewMessages('account-1')
  assert.equal(requests.length, 1)
  requests[0]({ data: { data: { messages: [{ id: 12 }] } } })
  assert.deepEqual(await Promise.all([initial, duplicate]), [1, 0])
  assert.equal(store.getUnreadCount('account-1'), 1)
})
