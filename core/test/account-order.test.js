'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const ts = require('../../web/node_modules/typescript');
const { ref, computed } = require('../../web/node_modules/vue');

test('account order persists across processes and respects ownership without changing account data', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-account-order-'));
    const storePath = path.resolve(__dirname, '../src/models/store.js');
    const run = source => {
        const result = spawnSync(process.execPath, ['-e', source], {
            cwd: path.resolve(__dirname, '..'),
            env: { ...process.env, FARM_DATA_DIR: dataDir },
            encoding: 'utf8',
            timeout: 30000,
        });
        assert.equal(result.status, 0, result.stderr || result.stdout);
    };
    try {
        run(`
            const assert = require('node:assert/strict');
            const fs = require('node:fs');
            const path = require('node:path');
            const store = require(${JSON.stringify(storePath)});
            for (const username of ['alice', 'bob', 'alice', 'bob']) {
                store.addOrUpdateAccount({ name: username, username, code: 'test-only', platform: 'qq' });
            }
            const initial = store.getAccounts();
            const byId = new Map(initial.accounts.map(account => [account.id, account]));
            store.reorderAccounts(['3', '1', '4', '2']);
            assert.deepEqual(store.getAccounts().accounts.map(account => account.id), ['3', '1', '4', '2']);
            store.reorderAccounts(['1', '3'], 'alice');
            const reordered = store.getAccounts();
            assert.deepEqual(reordered.accounts.map(account => account.id), ['1', '3', '4', '2']);
            assert.equal(reordered.nextId, initial.nextId);
            for (const account of reordered.accounts) assert.deepEqual(account, byId.get(account.id));
            assert.deepEqual(store.getAccountsByUser('alice').accounts.map(account => account.id), ['1', '3']);
            const expectRejected = (ids, username, statusCode) => {
                assert.throws(() => store.reorderAccounts(ids, username), error => error.statusCode === statusCode);
                assert.deepEqual(store.getAccounts(), reordered);
            };
            expectRejected(['1', '4'], 'alice', 403);
            expectRejected(['1', '3'], '', 403);
            expectRejected(['1', '1'], 'alice', 400);
            expectRejected(['1', '99'], 'alice', 409);
            expectRejected(['1'], 'alice', 409);
            expectRejected([], 'alice', 400);
            expectRejected([1, 3], 'alice', 400);
            expectRejected(null, null, 400);
            store.addOrUpdateAccount({ name: 'new', username: 'alice' });
            assert.throws(() => store.reorderAccounts(['3', '1'], 'alice'), error => error.statusCode === 409);
            assert.deepEqual(store.getAccounts().accounts.map(account => account.id), ['1', '3', '4', '2', '5']);
            store.reorderAccounts(['5', '3', '1'], 'alice');
            store.deleteAccount('4');
            assert.deepEqual(store.getAccounts().accounts.map(account => account.id), ['5', '3', '2', '1']);
            const saved = JSON.parse(fs.readFileSync(path.join(process.env.FARM_DATA_DIR, 'accounts.json'), 'utf8'));
            assert.deepEqual(saved, store.getAccounts());
        `);
        run(`
            const assert = require('node:assert/strict');
            const store = require(${JSON.stringify(storePath)});
            assert.deepEqual(store.getAccounts().accounts.map(account => account.id), ['5', '3', '2', '1']);
            store.addOrUpdateAccount({ name: 'after-restart', username: 'bob' });
            assert.deepEqual(store.getAccounts().accounts.map(account => account.id), ['5', '3', '2', '1', '6']);
        `);
    } finally {
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
}

function frontendHarness() {
    const filename = path.resolve(__dirname, '../../web/src/stores/account.ts');
    const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    const reads = [];
    const writes = [];
    const api = {
        get(url) { const task = deferred(); reads.push({ url, ...task }); return task.promise; },
        post(url, body) { const task = deferred(); writes.push({ url, body, ...task }); return task.promise; },
    };
    const mocks = {
        '@vueuse/core': { useStorage: () => ref('2') },
        'pinia': { defineStore: (_name, setup) => setup },
        'vue': { ref, computed },
        '@/api': { default: api },
        '@/stores/account-selection': { setAccountSelection() {} },
    };
    const module = { exports: {} };
    vm.runInNewContext(`(function(exports, module, require) { ${compiled}\n})(module.exports, module, require);`, {
        module,
        console: { error() {} },
        require: name => {
            if (Object.hasOwn(mocks, name)) return mocks[name];
            if (name.startsWith('@/stores/')) return {};
            throw new Error('Unexpected import: ' + name);
        },
    }, { filename });
    const store = module.exports.useAccountStore();
    store.accounts.value = [{ id: '1', name: 'farm1' }, { id: '2', name: 'farm2' }, { id: '3', name: 'farm3' }];
    const ids = () => Array.from(store.accounts.value, account => account.id);
    return { store, reads, writes, ids };
}

function accountReply(ids) {
    return { data: { ok: true, data: { accounts: ids.map(id => ({ id, name: 'fresh-' + id, running: true })) } } };
}

test('saving account order discards stale polling results and preserves the selected account', async () => {
    const { store, reads, writes, ids } = frontendHarness();
    const oldRead = store.fetchAccounts();
    const save = store.reorderAccounts(['3', '1', '2']);
    await store.fetchAccounts();
    assert.equal(reads.length, 1, 'polling pauses while the order is being saved');
    assert.equal(writes[0].url, '/api/accounts/reorder');
    assert.deepEqual(Array.from(writes[0].body.accountIds), ['3', '1', '2']);
    await assert.rejects(store.reorderAccounts(['2', '1', '3']));
    assert.equal(writes.length, 1, 'overlapping saves are rejected');
    writes[0].resolve({ data: { ok: true, data: { accountIds: ['3', '1', '2'] } } });
    await save;
    assert.deepEqual(ids(), ['3', '1', '2']);
    assert.equal(store.currentAccountId.value, '2');
    assert.equal(reads.length, 2, 'fresh running state is fetched after saving');
    const freshRead = store.fetchAccounts();
    reads[0].resolve(accountReply(['1', '2', '3']));
    await oldRead;
    assert.deepEqual(ids(), ['3', '1', '2']);
    assert.equal(store.loading.value, true, 'an old request cannot clear the new loading state');
    await Promise.resolve();
    assert.equal(reads.length, 2);
    reads[1].resolve(accountReply(['3', '1', '2']));
    await freshRead;
    assert.deepEqual(ids(), ['3', '1', '2']);
    assert.equal(store.currentAccount.value.name, 'fresh-2');
    assert.equal(store.loading.value, false);
});

test('a failed order save retains the list and reloads the actual server order', async () => {
    const { store, reads, writes, ids } = frontendHarness();
    const save = store.reorderAccounts(['3', '1', '2']);
    writes[0].reject(new Error('connection interrupted'));
    await assert.rejects(save, /connection interrupted/);
    assert.equal(store.reordering.value, false);
    assert.deepEqual(ids(), ['1', '2', '3']);
    assert.equal(store.currentAccountId.value, '2');
    const refresh = store.fetchAccounts();
    reads[0].resolve(accountReply(['3', '1', '2']));
    await refresh;
    assert.deepEqual(ids(), ['3', '1', '2']);
});
