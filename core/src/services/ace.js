/**
 * TSDK/ACE lifecycle: poll security data, submit AntiData and feed responses back.
 */
const { createScheduler } = require('./scheduler');
const { types } = require('../utils/proto');
const cryptoWasm = require('../utils/crypto-wasm');
const { log, logWarn } = require('../utils/utils');

const aceScheduler = createScheduler('ace');
let requestRunning = false;
let readyLogged = false;
// 每次启动/停止 TSDK 都推进代际，防止旧连接的迟到 AntiData 回包污染新会话。
let generation = 0;
let sendRequest = null;
let lastSpeedCheckAt = 0;
let runtimeFailureLogged = false;
let runtimeFailureHandler = null;
let runtimeRecoveryRequested = false;
const aceDiagnostics = {
    generation: 0,
    startedAt: 0,
    lastOperationAt: 0,
    lastSuccessAt: 0,
    lastErrorAt: 0,
    lastError: '',
    requests: 0,
    replies: 0,
    nonEmptyReplies: 0,
    failures: 0,
    runtimeTaskFailures: 0,
    failureStages: { collect: 0, encode: 0, request: 0, decode: 0, feed: 0, runtime: 0 },
    requestRunning: false,
};

function resetAceDiagnostics() {
    aceDiagnostics.generation = generation;
    aceDiagnostics.startedAt = Date.now();
    aceDiagnostics.lastOperationAt = 0;
    aceDiagnostics.lastSuccessAt = 0;
    aceDiagnostics.lastErrorAt = 0;
    aceDiagnostics.lastError = '';
    aceDiagnostics.requests = 0;
    aceDiagnostics.replies = 0;
    aceDiagnostics.nonEmptyReplies = 0;
    aceDiagnostics.failures = 0;
    aceDiagnostics.runtimeTaskFailures = 0;
    aceDiagnostics.failureStages = { collect: 0, encode: 0, request: 0, decode: 0, feed: 0, runtime: 0 };
    aceDiagnostics.requestRunning = false;
}

function noteAceFailure(stage, error) {
    const key = Object.prototype.hasOwnProperty.call(aceDiagnostics.failureStages, stage) ? stage : 'runtime';
    const message = String(error && error.message || error || 'unknown error');
    aceDiagnostics.failures += 1;
    aceDiagnostics.failureStages[key] += 1;
    if (key === 'runtime') aceDiagnostics.runtimeTaskFailures += 1;
    aceDiagnostics.lastErrorAt = Date.now();
    aceDiagnostics.lastError = message.slice(0, 300);
}

function stopForRuntimeFailure(error) {
    if (!cryptoWasm.isFatalRuntimeError(error)) return false;
    aceScheduler.clearAll();
    generation += 1;
    requestRunning = false;
    sendRequest = null;
    lastSpeedCheckAt = 0;
    if (!runtimeFailureLogged) {
        runtimeFailureLogged = true;
        logWarn('ACE', `TSDK 运行时异常，已停止安全调度: ${error.message}`);
    }
    if (!runtimeRecoveryRequested && typeof runtimeFailureHandler === 'function') {
        runtimeRecoveryRequested = true;
        runtimeFailureHandler({ message: String(error.message || error), at: Date.now() });
    }
    return true;
}

function runAceOperation(operation, stage = 'runtime') {
    aceDiagnostics.lastOperationAt = Date.now();
    try {
        const result = operation();
        aceDiagnostics.lastSuccessAt = Date.now();
        return result;
    } catch (error) {
        noteAceFailure(stage, error);
        if (stopForRuntimeFailure(error)) return null;
        throw error;
    }
}

async function sendAntiData() {
    if (!sendRequest || requestRunning) return;
    const currentGeneration = generation;
    const sender = sendRequest;
    const data = runAceOperation(() => cryptoWasm.getDataToServer(), 'collect');
    if (!data || data.length === 0) return;

    requestRunning = true;
    aceDiagnostics.requestRunning = true;
    aceDiagnostics.requests += 1;
    try {
        let body;
        try {
            body = types.AntiDataRequest.encode(types.AntiDataRequest.create({ data })).finish();
        } catch (error) {
            noteAceFailure('encode', error);
            throw error;
        }
        let replyBody;
        try {
            ({ body: replyBody } = await sender(
                'gamepb.acepb.AceService',
                'AntiData',
                Buffer.from(body),
                10000,
            ));
            aceDiagnostics.replies += 1;
        } catch (error) {
            noteAceFailure('request', error);
            throw error;
        }
        // stop/start 或重连后，旧请求的回包只能结束旧 Promise，不能进入当前 TSDK。
        if (generation !== currentGeneration) return;
        let reply;
        try {
            reply = types.AntiDataReply.decode(replyBody);
        } catch (error) {
            noteAceFailure('decode', error);
            throw error;
        }
        if (reply.result && reply.result.length > 0) {
            aceDiagnostics.nonEmptyReplies += 1;
            runAceOperation(() => cryptoWasm.sendDataFromServer(Buffer.from(reply.result)), 'feed');
            if (!readyLogged) {
                readyLogged = true;
                log('ACE', `AntiData 链路正常: 上报 ${data.length} 字节，回灌 ${reply.result.length} 字节`);
            }
        }
    } catch (error) {
        if (!stopForRuntimeFailure(error)) {
            logWarn('ACE', `AntiData 上报失败: ${error.message}`);
        }
    } finally {
        if (generation === currentGeneration) {
            requestRunning = false;
            aceDiagnostics.requestRunning = false;
        }
    }
}

function startAceRuntime(sender, options = {}) {
    stopAceRuntime(false);
    sendRequest = sender;
    readyLogged = false;
    runtimeFailureLogged = false;
    runtimeRecoveryRequested = false;
    runtimeFailureHandler = typeof options.onFatalRuntimeError === 'function' ? options.onFatalRuntimeError : null;
    resetAceDiagnostics();
    lastSpeedCheckAt = Date.now();

    aceScheduler.setIntervalTask('anti_data', 5000, sendAntiData, { preventOverlap: true });
    aceScheduler.setIntervalTask('process_received_data', 5000, () => (
        runAceOperation(() => cryptoWasm.processReceivedData())
    ));
    aceScheduler.setIntervalTask('heartbeat_tick', 25000, () => (
        runAceOperation(() => cryptoWasm.heartbeatTick())
    ));
    aceScheduler.setIntervalTask('speed_check', 30000, () => {
        const now = Date.now();
        runAceOperation(() => cryptoWasm.detectSpeedHack(now - lastSpeedCheckAt));
        lastSpeedCheckAt = now;
    });
    aceScheduler.setIntervalTask('status_report', 150000, () => (
        runAceOperation(() => cryptoWasm.sendStatus())
    ));
}

function stopAceRuntime(destroyWasm = false) {
    generation += 1;
    aceDiagnostics.generation = generation;
    aceScheduler.clearAll();
    requestRunning = false;
    readyLogged = false;
    runtimeFailureLogged = false;
    runtimeRecoveryRequested = false;
    runtimeFailureHandler = null;
    sendRequest = null;
    lastSpeedCheckAt = 0;
    aceDiagnostics.requestRunning = false;
    if (destroyWasm) cryptoWasm.destroyWasm();
}

function getAceDiagnostics() {
    return {
        ...aceDiagnostics,
        failureStages: { ...aceDiagnostics.failureStages },
        ageMs: aceDiagnostics.startedAt ? Math.max(0, Date.now() - aceDiagnostics.startedAt) : 0,
    };
}

module.exports = { sendAntiData, startAceRuntime, stopAceRuntime, getAceDiagnostics };
