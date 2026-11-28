'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createDataProvider } = require('../src/runtime/data-provider');
const { matchesLogModule } = require('../src/runtime/runtime-state');

test('account log queries use per-account retained history instead of the shared global window', () => {
    const accounts = Array.from({ length: 12 }, (_, index) => ({ id: `account-${index}` }));
    const persisted = Array.from({ length: 150 }, (_, index) => ({
        id: index + 1,
        accountId: 'account-3',
        ts: index + 1,
        msg: `account log ${index + 1}`,
        tag: '农场',
    }));
    const provider = createDataProvider({
        workers: {},
        globalLogs: Array.from({ length: 1000 }, (_, index) => ({
            accountId: `account-${index % 11 < 3 ? index % 11 : index % 11 + 1}`,
            ts: index + 1000,
            msg: `shared log ${index}`,
            tag: '系统',
        })),
        getAccounts: () => ({ accounts }),
        getPersistedLogs: accountId => accountId === 'account-3' ? persisted : [],
        filterLogs: entries => entries,
    });

    const logs = provider.getLogs('account-3', { limit: 100 });
    assert.equal(logs.length, 100);
    assert.equal(logs[0].msg, 'account log 51');
    assert.equal(logs.at(-1).msg, 'account log 150');
});

test('account log queries retain up to 100 recent rows from each module bucket', () => {
    const accounts = [{ id: 'account-1' }];
    const persisted = [];
    for (const [module, tag] of [['farm', '农场'], ['ranch', '牧场'], ['other', '系统']]) {
        for (let index = 0; index < 150; index++) {
            persisted.push({
                id: persisted.length + 1,
                accountId: 'account-1',
                ts: persisted.length + 1,
                msg: `${module} log ${index}`,
                tag,
                meta: { module },
            });
        }
    }

    let requestedRetention;
    const provider = createDataProvider({
        workers: {},
        globalLogs: [],
        getAccounts: () => ({ accounts }),
        getPersistedLogs: (_accountId, limit) => {
            requestedRetention = limit;
            const buckets = new Map();
            for (const entry of persisted) {
                const bucket = entry.meta.module;
                const rows = buckets.get(bucket) || [];
                rows.push(entry);
                if (rows.length > 100) rows.shift();
                buckets.set(bucket, rows);
            }
            return [...buckets.values()].flat().slice(-limit);
        },
        filterLogs: (entries, filters) => filters.module
            ? entries.filter(entry => entry.meta?.module === filters.module || (filters.module === 'ranch' && entry.tag === '牧场'))
            : entries,
    });

    const all = provider.getLogs('account-1', { limit: 300 });
    const farm = provider.getLogs('account-1', { limit: 100, module: 'farm' });
    const ranch = provider.getLogs('account-1', { limit: 100, module: 'ranch' });
    assert.equal(requestedRetention, 300);
    assert.equal(all.length, 300);
    assert.equal(farm.length, 100);
    assert.equal(ranch.length, 100);
    assert.equal(farm[0].msg, 'farm log 50');
    assert.equal(ranch[0].msg, 'ranch log 50');
});

test('ranch module filter includes legacy ranch-tagged entries without module metadata', () => {
    assert.equal(matchesLogModule({ tag: '牧场' }, 'ranch'), true);
    assert.equal(matchesLogModule({ tag: '农场' }, 'farm'), true);
    assert.equal(matchesLogModule({ tag: '好友' }, 'ranch'), false);
});
