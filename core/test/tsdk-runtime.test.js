const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
    MINI_PROGRAM_APP_IDS,
    OFFICIAL_EXPORTS,
    TSDK_SHA256,
    TSDK_VERSION,
    TSDK_BUILDS,
    TsdkRuntime,
    resolveTsdkHostProfile,
} = require('../src/utils/tsdk-runtime');

const wasmPath = path.join(__dirname, '../src/utils/tsdk.wasm');
// Synthetic identity, compared with the upstream host for this pinned WASM.
const EXPECTED_QQ_CREDENTIAL_BYTES = Buffer.from('344e0d774812caf143fabc83bfe2fef9f863b450d5ee978e5c7b50dfa10f02df7b677d833d0744259b62be263f169ebde2ee3ac19686b134aca37df27e2e55426a271eeac76ef3c642ea50ebe3396a5960febe610d5228cc5f8aa2b4fb71ea1342aadacdd3b8', 'hex');

function sha256(buffer) {
    return crypto.createHash('sha256').update(buffer).digest('hex');
}

test('TSDK selects the mini-program host profile by account platform', () => {
    assert.deepEqual(resolveTsdkHostProfile('qq'), {
        appId: MINI_PROGRAM_APP_IDS.qq,
        debugMode: 0,
        deviceText: 'windows;windows;windows 10.0;0;',
        platform: 'qq',
        userDataPath: 'qqfile://usr/',
    });
    assert.deepEqual(resolveTsdkHostProfile('wx'), {
        appId: MINI_PROGRAM_APP_IDS.wx,
        debugMode: 2,
        platform: 'wx',
    });
});

test('QQ virtual user paths stay inside the account TSDK directory', () => {
    const dataDir = path.join(os.tmpdir(), 'qq-farm-tsdk-path-test');
    const runtime = new TsdkRuntime({ dataDir, platform: 'qq' });
    assert.equal(runtime.resolveDataPath('qqfile://usr/state.bin'), path.join(dataDir, 'state.bin'));
    assert.throws(
        () => runtime.resolveDataPath('qqfile://usr/../../outside.bin'),
        /escaped its account data directory/,
    );
    assert.throws(
        () => runtime.resolveDataPath('qqfile://usr/..\\..\\outside.bin'),
        /escaped its account data directory/,
    );
});

test('TSDK runtime exposes the complete ABI and uses the verified v3.9 asset', async (t) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-tsdk-abi-'));
    const originalHttpsGet = https.get;
    https.get = () => ({ on() { return this; } });
    const runtime = new TsdkRuntime({ dataDir, platform: 'qq' });
    t.after(() => {
        runtime.destroy();
        https.get = originalHttpsGet;
        fs.rmSync(dataDir, { recursive: true, force: true });
    });

    await runtime.init();
    assert.equal(runtime.getStatus().version, 'v3.9.0.1794737607');
    assert.equal(runtime.getStatus().wasmSha256, TSDK_SHA256);
    assert.match(fs.readFileSync(path.join(__dirname, '../src/utils/tsdk-runtime.js'), 'utf8'), /新版 TSDK 初始化成功/);
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '../src/utils/tsdk-runtime.js'), 'utf8'), /鏂扮増 TSDK/);
    assert.equal(typeof runtime.encrypt, 'function');
    assert.equal(typeof runtime.decrypt, 'function');
    assert.equal(runtime.getResult().length, 64);
});

test('TSDK memory growth import grows linear memory and reports bounded failure', () => {
    const runtime = new TsdkRuntime({ platform: 'wx' });
    runtime.memory = new WebAssembly.Memory({ initial: 1, maximum: 3 });
    const grow = runtime.createImports().a.r;

    assert.equal(grow(64 * 1024 + 1), 1);
    assert.equal(runtime.memory.buffer.byteLength, 2 * 64 * 1024);
    assert.equal(grow(2 * 64 * 1024), 1);
    assert.equal(runtime.memory.buffer.byteLength, 2 * 64 * 1024);
    assert.equal(grow(4 * 64 * 1024), 0);
    assert.equal(runtime.memory.buffer.byteLength, 2 * 64 * 1024);
    assert.equal(runtime.getDiagnostics().memoryGrowAttempts, 3);
    assert.equal(runtime.getDiagnostics().memoryGrowFailures, 1);
    runtime.destroy();
});

test('QQ TSDK host feature normalization accepts the 255 to 0 byte wrap', () => {
    const runtime = new TsdkRuntime({ platform: 'qq' });
    runtime.memory = new WebAssembly.Memory({ initial: 1 });
    const currentPtr = 17288;
    const referencePtr = 17352;
    const index = 1;
    const view = new Uint8Array(runtime.memory.buffer);
    view.fill(7, currentPtr, currentPtr + 64);
    view.fill(7, referencePtr, referencePtr + 64);
    view[referencePtr + index] = 255;
    view[currentPtr + index] = 0;

    runtime.normalizeQqHostFeatureState();

    assert.equal(view[currentPtr + index], 255);
    runtime.destroy();
});

test('QQ TSDK v3.9.0.1794737607 asset has the audited checksum and ABI', () => {
    assert.equal(TSDK_VERSION, 'v3.9.0.1794737607');
    assert.equal(TSDK_SHA256, 'ab6eb0f0ee86ce8984b0c37a481ff51e7722961ff0b50a9f91e2fa9ff351ce74');
    const wasm = fs.readFileSync(wasmPath);
    assert.equal(wasm.length, 161118);
    assert.equal(sha256(wasm), TSDK_SHA256);

    const module = new WebAssembly.Module(wasm);
    assert.deepEqual(
        WebAssembly.Module.imports(module).map(item => `${item.module}.${item.name}`),
        Array.from({ length: 22 }, (_, index) => `a.${String.fromCharCode(97 + index)}`),
    );
    const exports = new Set(WebAssembly.Module.exports(module).map(item => item.name));
    for (const symbol of Object.values(OFFICIAL_EXPORTS)) {
        assert.ok(exports.has(symbol), `missing official export ${symbol}`);
    }
    assert.ok(exports.has('__mergewasm_shared____wasm_decrypt_strings'));
    assert.ok(exports.has('decrypt_all_data'));
});

test('WeChat TSDK v3.9.0.1794837963 asset matches its pinned official build', () => {
    const build = TSDK_BUILDS.wx;
    const wasm = fs.readFileSync(path.join(__dirname, '../src/utils', build.file));
    assert.equal(build.version, 'v3.9.0.1794837963');
    assert.equal(wasm.length, 160956);
    assert.equal(build.sha256, 'd14a4f5d59c8a27128019dbad25fe3cd3d5243dfc389eb9bcbb345efb1cebc9a');
    assert.equal(sha256(wasm), build.sha256);
});

test('QQ host inputs reproduce the upstream-matched synthetic credential and encryption roundtrip', async (t) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-tsdk-v390-'));
    const originalHttpsGet = https.get;
    https.get = () => ({ on() { return this; } });
    const runtime = new TsdkRuntime({
        accountId: 'credential-vector',
        dataDir,
        platform: 'qq',
        wasmPath,
    });
    t.after(() => {
        runtime.destroy();
        https.get = originalHttpsGet;
        fs.rmSync(dataDir, { recursive: true, force: true });
    });

    await runtime.init();
    assert.equal(runtime.getStatus().ready, true);
    assert.equal(runtime.bindUser('tsdk-regression-openid'), true);
    const encoded = runtime.getEncryptedInitInfo();
    assert.equal(encoded.length, 136);
    assert.deepEqual(Buffer.from(encoded, 'base64'), EXPECTED_QQ_CREDENTIAL_BYTES);
    assert.equal(runtime.getStatus().userBound, true);

    const plain = Buffer.from('qq-farm-tsdk-v3.9.0.1794737607');
    const encrypted = runtime.encrypt(plain);
    assert.notDeepEqual(encrypted, plain);
    assert.deepEqual(runtime.decrypt(encrypted), plain);
    assert.equal(runtime.getResult().length, 64);
});

test('WeChat initializes and encrypts using its independent updated build', async (t) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-tsdk-wx-'));
    const originalHttpsGet = https.get;
    const originalHttpsRequest = https.request;
    https.get = () => ({ on() { return this; } });
    https.request = () => ({ on() { return this; }, end() {} });
    const runtime = new TsdkRuntime({ dataDir, platform: 'wx' });
    t.after(() => {
        runtime.destroy();
        https.get = originalHttpsGet;
        https.request = originalHttpsRequest;
        fs.rmSync(dataDir, { recursive: true, force: true });
    });

    await runtime.init();
    assert.equal(runtime.getStatus().version, 'v3.9.0.1794837963');
    assert.equal(runtime.bindUser('synthetic-wx-openid'), true);
    const plain = Buffer.from('unchanged-wechat-tsdk-regression');
    const encrypted = runtime.encrypt(plain);
    assert.notDeepEqual(encrypted, plain);
    assert.deepEqual(runtime.decrypt(encrypted), plain);
});
