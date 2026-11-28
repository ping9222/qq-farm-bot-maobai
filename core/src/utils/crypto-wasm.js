/**
 * Account-scoped TSDK/ACE runtime facade.
 * Each farm account runs in its own worker, so the singleton is isolated per account.
 */
const { TsdkRuntime } = require('./tsdk-runtime');

const FATAL_RUNTIME_PATTERNS = [
    /memory access out of bounds/i,
    /TSDK memory out of bounds/i,
    /\bunreachable\b/i,
    /table index out of bounds/i,
    /TSDK aborted/i,
];

let runtime = null;

function isFatalRuntimeError(error) {
    if (!error) return false;
    if (error.code === 'TSDK_RUNTIME_UNAVAILABLE') return true;
    const message = String(error.message || error);
    return FATAL_RUNTIME_PATTERNS.some(pattern => pattern.test(message));
}

function getRuntime() {
    if (!runtime) runtime = new TsdkRuntime();
    return runtime;
}

async function initWasm() {
    await getRuntime().init();
}

async function encryptBuffer(buffer) {
    await initWasm();
    return getRuntime().encrypt(buffer);
}

async function decryptBuffer(buffer) {
    await initWasm();
    return getRuntime().decrypt(buffer);
}

async function bindUser(openId) {
    await initWasm();
    getRuntime().bindUser(openId);
}

function getEncryptedInitInfo() {
    return getRuntime().getEncryptedInitInfo();
}

function getDataToServer() {
    return getRuntime().getDataToServer();
}

function sendDataFromServer(data) {
    getRuntime().sendDataFromServer(data);
}

function heartbeatTick() {
    getRuntime().heartbeatTick();
}

function processReceivedData() {
    getRuntime().processReceivedData();
}

function sendStatus() {
    getRuntime().sendStatus();
}

function detectSpeedHack(elapsedMs) {
    getRuntime().detectSpeedHack(elapsedMs);
}

function destroyWasm() {
    if (runtime) runtime.destroy();
    runtime = null;
}

module.exports = {
    initWasm,
    encryptBuffer,
    decryptBuffer,
    bindUser,
    getEncryptedInitInfo,
    getDataToServer,
    sendDataFromServer,
    heartbeatTick,
    processReceivedData,
    sendStatus,
    detectSpeedHack,
    destroyWasm,
    isFatalRuntimeError,
};
