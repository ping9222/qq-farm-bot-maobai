const { fork } = require('node:child_process')
const path = require('node:path')
const process = require('node:process');
const { Worker } = require('node:worker_threads')
const store = require('../models/store')
const { updateRuntimeConfig, getRuntimeConfig, getDefaultSystemConfig, normalizeSavedSystemConfig } = require('../config/config')
const { sendPushooMessage, sendSmtpEmail } = require('../services/push')
const { MiniProgramLoginSession } = require('../services/qrlogin')
const { createDataProvider } = require('./data-provider')
const { createReloginReminderService } = require('./relogin-reminder')
const { createRuntimeState } = require('./runtime-state')
const { createWorkerManager } = require('./worker-manager')
const { createWxRefresher } = require('../core/wx-refresher')
const { getStateDatabase } = require('../persistence/sqlite-state')

const OPERATION_KEYS = ['harvest', 'water', 'weed', 'bug', 'fertilize', 'plant', 'steal', 'helpWater', 'helpWeed', 'helpBug', 'taskClaim', 'sell', 'tongQiGift', 'upgrade']
const ACCOUNT_START_STAGGER_MS = 750

function createRuntimeEngine(options = {}) {
  const processRef = options.processRef || process
  const mainEntryPath = options.mainEntryPath || path.join(__dirname, '../../client.js')
  const workerScriptPath = options.workerScriptPath || path.join(__dirname, '../core/worker.js')
  const runtimeMode = String(options.runtimeMode || processRef.env.FARM_RUNTIME_MODE || 'thread').toLowerCase()
  const onStatusSync = typeof options.onStatusSync === 'function' ? options.onStatusSync : null
  const onLog = typeof options.onLog === 'function' ? options.onLog : null
  const onAccountLog = typeof options.onAccountLog === 'function' ? options.onAccountLog : null
  const startAdminServer = typeof options.startAdminServer === 'function' ? options.startAdminServer : null
  let stateDatabase = null
  const pendingAccountStarts = new Set()
  try {
    stateDatabase = getStateDatabase()
  }
  catch {
    stateDatabase = null
  }

  function getPersistedStatus(accountId) {
    if (!stateDatabase || !accountId) return null
    try {
      const entry = stateDatabase.getState(accountId, 'status')
      if (!entry || !entry.value) return null
      return {
        ...entry.value,
        connection: { ...(entry.value.connection || {}), connected: false },
        _state: {
          revision: entry.revision,
          updatedAt: entry.updatedAt,
          observedAt: entry.observedAt,
          source: entry.source,
          complete: entry.complete,
          stale: true,
        },
      }
    }
    catch {
      return null
    }
  }

  const workerControls = { startWorker: null, restartWorker: null }
  let dataProviderRef = null
  const runtimeState = createRuntimeState({
    store,
    operationKeys: OPERATION_KEYS,
  })
  const {
    workers,
    globalLogs: GLOBAL_LOGS,
    accountLogs: ACCOUNT_LOGS,
    runtimeEvents,
    nextConfigRevision,
    buildConfigSnapshotForAccount,
    log,
    addAccountLog,
    normalizeStatusForPanel,
    buildDefaultStatus,
    filterLogs,
    appendWorkerLog,
    clearPersistedLogs,
    getPersistedLogs,
  } = runtimeState

  const reloginReminder = createReloginReminderService({
    store,
    miniProgramLoginSession: MiniProgramLoginSession,
    sendPushooMessage,
    sendSmtpEmail,
    log,
    addAccountLog,
    getAccounts: store.getAccounts,
    addOrUpdateAccount: store.addOrUpdateAccount,
    resolveWorkerControls: () => workerControls,
  })

  const {
    getOfflineAutoDeleteMs,
    triggerOfflineReminder,
  } = reloginReminder

  const { startWorker, stopWorker, restartWorker, callWorkerApi, requestSync, setWxRefreshNow, isManuallyStopped } = createWorkerManager({
    fork,
    WorkerThread: Worker,
    runtimeMode,
    processRef,
    mainEntryPath,
    workerScriptPath,
    workers,
    globalLogs: GLOBAL_LOGS,
    log,
    addAccountLog,
    normalizeStatusForPanel,
    buildConfigSnapshotForAccount,
    getRuntimeConfig,
    getOfflineAutoDeleteMs,
    triggerOfflineReminder,
    qqRefreshNow: (accountId, options) => dataProviderRef?.refreshQqCode?.(accountId, options),
    addOrUpdateAccount: store.addOrUpdateAccount,
    deleteAccount: store.deleteAccount,
    onStatusSync: (accountId, status, accountName) => {
      runtimeEvents.emit('status', { accountId, status, accountName })
      if (onStatusSync) onStatusSync(accountId, status, accountName)
      return status
    },
    onWorkerLog: (entry, accountId, accountName) => {
      runtimeEvents.emit('worker_log', { entry, accountId, accountName })
      if (onLog) onLog(entry, accountId, accountName)
    },
    appendWorkerLog,
  })
  workerControls.startWorker = startWorker
  workerControls.restartWorker = restartWorker
  workerControls.isManuallyStopped = isManuallyStopped

  const dataProvider = createDataProvider({
    workers,
    globalLogs: GLOBAL_LOGS,
    accountLogs: ACCOUNT_LOGS,
    store,
    getAccounts: store.getAccounts,
    callWorkerApi,
    requestSync,
    buildDefaultStatus,
    normalizeStatusForPanel,
    filterLogs,
    addAccountLog,
    nextConfigRevision,
    broadcastConfigToWorkers,
    startWorker,
    stopWorker,
    restartWorker,
    clearPersistedLogs,
    getPersistedLogs,
    getPersistedStatus,
  })
  dataProviderRef = dataProvider
  dataProvider.isAccountManuallyStopped = isManuallyStopped

  runtimeEvents.on('log', (entry) => {
    if (onLog) onLog(entry, entry && entry.accountId ? entry.accountId : '', entry && entry.accountName ? entry.accountName : '')
  })
  runtimeEvents.on('account_log', (entry) => {
    if (onAccountLog) onAccountLog(entry)
  })

  function broadcastConfigToWorkers(targetAccountId = '') {
    const targetId = String(targetAccountId || '').trim()
    for (const [accId, worker] of Object.entries(workers)) {
      if (targetId && String(accId) !== targetId) continue
      const snapshot = buildConfigSnapshotForAccount(accId)
      try {
        worker.process.send({ type: 'config_sync', config: snapshot })
      }
      catch {
        // ignore IPC failures for exited workers
      }
    }
  }

  function startAllAccounts() {
    const accounts = (store.getAccounts().accounts || [])
    if (accounts.length > 0) {
      log('系统', `发现 ${accounts.length} 个账号，正在启动...`)
      accounts.forEach((acc, index) => {
        if (index === 0) {
          startWorker(acc)
          return
        }
        const timer = setTimeout(() => {
          pendingAccountStarts.delete(timer)
          startWorker(acc)
        }, index * ACCOUNT_START_STAGGER_MS)
        pendingAccountStarts.add(timer)
      })
    }
    else {
      log('系统', '未发现账号，请访问管理面板添加账号')
    }
  }

  let wxRefresher = null;

  function maybeInitWxRefresher() {
    if (processRef.env.FARM_WORKER === '1') return;
    try {
      wxRefresher = createWxRefresher({
        workerManager: workerControls,
        store,
        getRuntimeState: () => runtimeState,
        fetch,
        log,
      });
      wxRefresher.start();
      workerControls.refreshNow = wxRefresher.refreshNow;
      if (dataProvider) dataProvider.refreshAccountCode = wxRefresher.refreshNow;
      if (typeof setWxRefreshNow === 'function') {
        setWxRefreshNow(wxRefresher.refreshNow);
      }
    } catch (err) {
      log('错误', `微信 Code 自动刷新初始化失败: ${err.message}`);
    }
  }

  async function start(options = {}) {
    const shouldStartAdminServer = options.startAdminServer !== false
    const shouldAutoStartAccounts = options.autoStartAccounts !== false

    // 启动时加载已保存的系统配置
    const savedSystemConfig = store.getSystemConfig()
    if (savedSystemConfig) {
      const normalizedSystemConfig = normalizeSavedSystemConfig(savedSystemConfig)
      if (JSON.stringify(normalizedSystemConfig) !== JSON.stringify(savedSystemConfig)) {
        store.setSystemConfig(normalizedSystemConfig)
      }
      updateRuntimeConfig(normalizedSystemConfig)
      log('系统', `已加载系统配置: serverUrl=${normalizedSystemConfig.serverUrl}, clientVersion=${normalizedSystemConfig.clientVersion}, platform=${normalizedSystemConfig.platform}`)
    }

    if (shouldStartAdminServer && startAdminServer) {
      startAdminServer(dataProvider)
    }

    if (shouldAutoStartAccounts) {
      startAllAccounts()
    }

    maybeInitWxRefresher();
  }

  function stopAllAccounts() {
    for (const timer of pendingAccountStarts) clearTimeout(timer)
    pendingAccountStarts.clear()
    for (const accountId of Object.keys(workers)) {
      stopWorker(accountId)
    }
    if (wxRefresher) {
      wxRefresher.stop();
      wxRefresher = null;
    }
  }

  return {
    store,
    runtimeEvents,
    workers,
    dataProvider,
    start,
    startAllAccounts,
    stopAllAccounts,
    broadcastConfigToWorkers,
    startWorker,
    stopWorker,
    restartWorker,
    callWorkerApi,
    log,
    addAccountLog,
  }
}

module.exports = {
  createRuntimeEngine,
}
