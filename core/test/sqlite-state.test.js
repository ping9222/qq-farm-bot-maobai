'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const Database = require('better-sqlite3');
const { SqliteStateDatabase } = require('../src/persistence/sqlite-state');
const { PersistentVersionedStateStore } = require('../src/v4/persistent-state-store');

function createFixture() {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-state-'));
    const configDir = path.join(dataDir, 'config');
    fs.mkdirSync(configDir, { recursive: true });
    fs.writeFileSync(path.join(configDir, '12.json'), JSON.stringify({ automation: { farm: true } }));
    const state = new SqliteStateDatabase({
        dataDir,
        filePath: path.join(dataDir, 'state-v4.sqlite'),
    });
    return {
        dataDir,
        state,
        close() {
            state.close();
            fs.rmSync(dataDir, { recursive: true, force: true });
        },
    };
}

test('SQLite state migrates legacy JSON and keeps an untouched backup', () => {
    const fixture = createFixture();
    try {
        const file = path.join(fixture.dataDir, 'config', '12.json');
        const document = fixture.state.getDocument(file);
        assert.equal(document.accountId, '12');
        assert.equal(document.domain, 'account-config');
        assert.deepEqual(document.value, { automation: { farm: true } });
        assert.equal(fixture.state.getMetadata('legacy_json_migrated'), '1');
        assert.equal(fs.existsSync(path.join(
            fixture.dataDir,
            'migration-backups',
            'state-v4-initial',
            'config',
            '12.json',
        )), true);
    } finally {
        fixture.close();
    }
});

test('clearing ranch logs preserves farm logs, other accounts and other streams', () => {
    const fixture = createFixture();
    try {
        const db = fixture.state;
        db.appendEvent('runtime-log', '12', { meta: { module: 'ranch' } });
        db.appendEvent('runtime-log', '12', { tag: '牧场' });
        db.appendEvent('runtime-log', '12', { meta: { module: 'farm' } });
        db.appendEvent('runtime-log', '13', { meta: { module: 'ranch' } });
        db.appendEvent('account-log', '12', { meta: { module: 'ranch' } });
        assert.equal(db.clearEvents('runtime-log', '', 'ranch'), 0);
        assert.equal(db.clearEvents('runtime-log', '12', 'ranch'), 2);
        assert.equal(db.listEvents('runtime-log', '12').length, 1);
        assert.equal(db.listEvents('runtime-log', '12')[0].value.meta.module, 'farm');
        assert.equal(db.listEvents('runtime-log', '13').length, 1);
        assert.equal(db.listEvents('account-log', '12').length, 1);
    } finally { fixture.close(); }
});

test('runtime log retention keeps the latest entries independently for each account', () => {
    const fixture = createFixture();
    try {
        const db = fixture.state;
        for (let index = 0; index < 5; index++) {
            db.appendEvent('runtime-log', '12', { msg: `a${index}` }, 100 + index);
            db.appendEvent('runtime-log', '13', { msg: `b${index}` }, 100 + index);
        }
        assert.equal(db.trimEventsPerAccount('runtime-log', 2), 6);
        assert.deepEqual(db.listEvents('runtime-log', '12', 10).map(event => event.value.msg), ['a3', 'a4']);
        assert.deepEqual(db.listEvents('runtime-log', '13', 10).map(event => event.value.msg), ['b3', 'b4']);
    } finally { fixture.close(); }
});

test('runtime log retention keeps 100 rows per account for farm, ranch, and other logs', () => {
    const fixture = createFixture();
    try {
        const db = fixture.state;
        for (const [module, tag] of [['farm', '农场'], ['ranch', '牧场'], ['other', '系统']]) {
            for (let index = 0; index < 150; index++) {
                db.appendEvent('runtime-log', '12', { tag, meta: { module }, msg: `${module}-${index}` }, index + 1);
            }
        }
        for (let index = 0; index < 120; index++) {
            db.appendEvent('runtime-log', '13', { tag: '农场', meta: { module: 'farm' }, msg: `other-account-${index}` }, index + 1);
        }

        assert.equal(db.trimRuntimeLogsPerAccount('runtime-log', 100), 170);
        assert.equal(db.listEvents('runtime-log', '12', 500).length, 300);
        assert.equal(db.listEvents('runtime-log', '13', 500).length, 100);
        for (const [module] of [['farm'], ['ranch'], ['other']]) {
            const recent = db.listEvents('runtime-log', '12', 500).filter(event => event.value.meta.module === module);
            assert.equal(recent.length, 100);
            assert.equal(recent[0].value.msg, `${module}-50`);
        }
    } finally { fixture.close(); }
});

test('document writes are revisioned and account scoped', () => {
    const fixture = createFixture();
    try {
        const file = path.join(fixture.dataDir, 'skin-data-12.json');
        const first = fixture.state.putDocument(file, { owned: [1] });
        const second = fixture.state.putDocument(file, { owned: [1, 2] });
        assert.equal(first.revision, 1);
        assert.equal(second.revision, 2);
        assert.equal(second.accountId, '12');
        assert.equal(second.domain, 'skins');
        assert.deepEqual(second.value.owned, [1, 2]);
    } finally {
        fixture.close();
    }
});

test('older observations cannot overwrite newer account state', () => {
    const fixture = createFixture();
    try {
        const current = fixture.state.putState('12', 'friends', { total: 200 }, {
            observedAt: 2000,
            source: 'SyncAll',
            complete: true,
        });
        const stale = fixture.state.putState('12', 'friends', { total: 10 }, {
            observedAt: 1000,
            source: 'old-response',
            complete: false,
        });
        assert.equal(current.accepted, true);
        assert.equal(stale.accepted, false);
        assert.equal(stale.stale, true);
        assert.deepEqual(fixture.state.getState('12', 'friends').value, { total: 200 });
    } finally {
        fixture.close();
    }
});

test('busy snapshot retries rerun the complete write operation', () => {
    const fixture = createFixture();
    try {
        let attempts = 0;
        const result = fixture.state._runWrite(() => {
            attempts++;
            if (attempts < 3) {
                const error = new Error('database is locked');
                error.code = 'SQLITE_BUSY_SNAPSHOT';
                throw error;
            }
            return 'written';
        });
        assert.equal(result, 'written');
        assert.equal(attempts, 3);
    } finally {
        fixture.close();
    }
});

test('account state uses one atomic upsert instead of a read-then-write transaction', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'persistence', 'sqlite-state.js'), 'utf8');
    const start = source.indexOf('putState(accountId, domain, value, options = {})');
    const end = source.indexOf('\n    listStates(accountId)', start);
    const implementation = source.slice(start, end);
    assert.match(implementation, /ON CONFLICT\(account_id, domain\) DO UPDATE/);
    assert.match(implementation, /RETURNING \*/);
    assert.doesNotMatch(implementation, /this\.db\.transaction/);
});

test('event streams persist, filter by account and clear independently', () => {
    const fixture = createFixture();
    try {
        fixture.state.appendEvent('runtime-log', '12', { msg: 'one' }, 1000);
        fixture.state.appendEvent('runtime-log', '17', { msg: 'two' }, 2000);
        assert.deepEqual(
            fixture.state.listEvents('runtime-log', '12', 10).map(event => event.value.msg),
            ['one'],
        );
        assert.equal(fixture.state.clearEvents('runtime-log', '12'), 1);
        assert.deepEqual(
            fixture.state.listEvents('runtime-log', '', 10).map(event => event.value.msg),
            ['two'],
        );
        assert.equal(fixture.state.integrityCheck(), 'ok');
    } finally {
        fixture.close();
    }
});

test('event streams can prune entries older than a time cutoff', () => {
    const fixture = createFixture();
    try {
        fixture.state.appendEvent('runtime-log', '12', { msg: 'old' }, 1000);
        fixture.state.appendEvent('runtime-log', '12', { msg: 'new' }, 2000);
        assert.equal(fixture.state.trimEventsBefore('runtime-log', 2000), 1);
        assert.deepEqual(
            fixture.state.listEvents('runtime-log', '12', 10).map(event => event.value.msg),
            ['new'],
        );
    } finally {
        fixture.close();
    }
});

test('V4 versioned state restores account domains after a restart', () => {
    const fixture = createFixture();
    try {
        const first = new PersistentVersionedStateStore({ accountId: '12', database: fixture.state });
        first.update('friends', { total: 211 }, { source: 'SyncAll', complete: true, observedAt: 3000 });

        const restored = new PersistentVersionedStateStore({ accountId: '12', database: fixture.state });
        assert.deepEqual(restored.get('friends'), { total: 211 });
        assert.equal(restored.getEntry('friends').source, 'SyncAll');
        assert.equal(restored.getEntry('friends').complete, true);
        assert.equal(restored.getEntry('friends').observedAt, 3000);
    } finally {
        fixture.close();
    }
});

test('SQLite startup waits for a competing process lock', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-state-lock-'));
    const filePath = path.join(dataDir, 'state-v4.sqlite');
    const holder = new Database(filePath);
    holder.exec('CREATE TABLE lock_holder(value INTEGER)');
    holder.exec('BEGIN EXCLUSIVE');
    holder.prepare('INSERT INTO lock_holder(value) VALUES(?)').run(1);

    const modulePath = path.join(__dirname, '..', 'src', 'persistence', 'sqlite-state.js');
    const childScript = `
        const { SqliteStateDatabase } = require(${JSON.stringify(modulePath)});
        const state = new SqliteStateDatabase({
            dataDir: ${JSON.stringify(dataDir)},
            filePath: ${JSON.stringify(filePath)},
            migrateLegacy: false,
        });
        process.stdout.write(state.integrityCheck());
        state.close();
    `;
    const child = spawn(process.execPath, ['-e', childScript], {
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });

    try {
        await new Promise(resolve => setTimeout(resolve, 250));
        holder.exec('COMMIT');
        holder.close();
        const exitCode = await new Promise((resolve, reject) => {
            child.once('error', reject);
            child.once('exit', resolve);
        });
        assert.equal(exitCode, 0, stderr);
        assert.equal(stdout, 'ok');
    } finally {
        if (holder.open) {
            try { holder.exec('ROLLBACK'); } catch {}
            holder.close();
        }
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});

test('account workers do not repeat global SQLite initialization', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-state-workers-'));
    const filePath = path.join(dataDir, 'state-v4.sqlite');
    const owner = new SqliteStateDatabase({ dataDir, filePath, migrateLegacy: false });
    owner.close();

    const modulePath = path.join(__dirname, '..', 'src', 'persistence', 'sqlite-state.js');
    const childScript = `
        process.env.FARM_ACCOUNT_ID = process.argv[1];
        const { SqliteStateDatabase } = require(${JSON.stringify(modulePath)});
        const state = new SqliteStateDatabase({
            dataDir: ${JSON.stringify(dataDir)},
            filePath: ${JSON.stringify(filePath)},
            migrateLegacy: false,
        });
        state.putState(process.env.FARM_ACCOUNT_ID, 'startup', { ready: true }, {
            source: 'worker-startup',
            complete: true,
        });
        state.close();
    `;

    try {
        const children = Array.from({ length: 24 }, (_, index) => new Promise((resolve, reject) => {
            const child = spawn(process.execPath, ['-e', childScript, `account-${index + 1}`], {
                stdio: ['ignore', 'ignore', 'pipe'],
            });
            let stderr = '';
            child.stderr.on('data', chunk => { stderr += chunk; });
            child.once('error', reject);
            child.once('exit', code => code === 0
                ? resolve()
                : reject(new Error(`worker exited ${code}: ${stderr}`)));
        }));
        await Promise.all(children);

        const verify = new SqliteStateDatabase({ dataDir, filePath, migrateLegacy: false });
        assert.equal(verify.listStates('account-1').length, 1);
        assert.equal(verify.listStates('account-24').length, 1);
        verify.close();
    } finally {
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});

test('friend service restores a persisted friend list during startup', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-friend-startup-'));
    const stateModulePath = path.join(__dirname, '..', 'src', 'persistence', 'sqlite-state.js');
    const friendModulePath = path.join(__dirname, '..', 'src', 'services', 'friend.js');
    const childScript = `
        process.env.FARM_DATA_DIR = ${JSON.stringify(dataDir)};
        process.env.FARM_ACCOUNT_ID = 'startup-account';
        const { SqliteStateDatabase } = require(${JSON.stringify(stateModulePath)});
        const filePath = require('node:path').join(process.env.FARM_DATA_DIR, 'state-v4.sqlite');
        // Simulate the real startup order: the main process owns schema/WAL
        // initialization, then the account worker opens the ready database.
        const state = new SqliteStateDatabase({
            dataDir: process.env.FARM_DATA_DIR,
            filePath,
            migrateLegacy: false,
            accountWorker: false,
        });
        state.putState('startup-account', 'friend-list', {
            friends: [{ gid: 10001, name: 'cached friend' }],
            snapshot: { revision: 3, updatedAt: Date.now(), source: 'SyncAll', complete: true },
        }, { source: 'SyncAll', complete: true });
        state.close();
        const friend = require(${JSON.stringify(friendModulePath)});
        const snapshot = friend.getFriendRegistrySnapshot();
        require('node:assert/strict').equal(snapshot.friends.length, 1);
        const summary = friend.getFriendRegistrySnapshot({ includeFriends: false });
        require('node:assert/strict').equal(summary.total, 1);
        require('node:assert/strict').equal(Object.hasOwn(summary, 'friends'), false);
        process.stdout.write('friends=' + snapshot.total);
        process.exit(0);
    `;

    try {
        const result = spawnSync(process.execPath, ['-e', childScript], {
            encoding: 'utf8',
            timeout: 15000,
        });
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /friends=1/);
    } finally {
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});
