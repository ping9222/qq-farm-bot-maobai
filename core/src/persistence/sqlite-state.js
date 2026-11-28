'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ensureDataDir, getDataFile } = require('../config/runtime-paths');

const SCHEMA_VERSION = 1;
const DATABASE_NAME = 'state-v4.sqlite';
const BUSY_TIMEOUT_MS = 15000;
const BUSY_RETRY_DELAYS_MS = [25, 75, 150, 300, 600, 1200];
let singleton = null;

const retryWaitArray = new Int32Array(new SharedArrayBuffer(4));

function isBusyError(error) {
    const code = String(error && error.code || '');
    return code === 'SQLITE_BUSY' || code === 'SQLITE_BUSY_SNAPSHOT' || code.startsWith('SQLITE_BUSY_');
}

function waitSync(delayMs) {
    Atomics.wait(retryWaitArray, 0, 0, Math.max(0, Number(delayMs) || 0));
}

function loadDatabaseDriver() {
    return require('better-sqlite3');
}

function normalizeAccountId(value) {
    return String(value || '').trim();
}

function normalizeDomain(value) {
    const domain = String(value || '').trim();
    if (!domain) throw new TypeError('state domain is required');
    return domain;
}

function parseJson(text, fallback = null) {
    try {
        return JSON.parse(String(text));
    } catch {
        return fallback;
    }
}

function stringify(value) {
    return JSON.stringify(value === undefined ? null : value);
}

function mapStateRow(row) {
    if (!row) return null;
    return {
        accountId: row.account_id,
        domain: row.domain,
        revision: row.revision,
        updatedAt: row.updated_at,
        observedAt: row.observed_at,
        source: row.source,
        complete: row.complete === 1,
        value: parseJson(row.value_json),
    };
}

function toRelativeDataPath(filePath, dataDir) {
    const absolute = path.resolve(String(filePath || ''));
    const root = path.resolve(dataDir);
    const relative = path.relative(root, absolute);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return '';
    return relative.replace(/\\/g, '/');
}

function inferDocumentScope(relativePath) {
    const normalized = String(relativePath || '').replace(/\\/g, '/');
    const patterns = [
        [/^config\/([^/]+)\.json$/i, 'account-config'],
        [/^stats\/([^/]+)\.json$/i, 'daily-stats'],
        [/^known_friend_gids\/([^/]+)\.json$/i, 'known-friend-gids'],
        [/^friend_open_ids\/([^/]+)\.json$/i, 'friend-open-ids'],
        [/^manual_friend_gids\/([^/]+)\.json$/i, 'manual-friend-gids'],
        [/^friend_dog_cache\/([^/]+)\.json$/i, 'friend-dog-cache'],
        [/^dogs\/([^/]+)\.json$/i, 'friend-dog-cache'],
        [/^skin-data-([^/]+)\.json$/i, 'skins'],
        [/^career-summary\/([^/]+)\.json$/i, 'career-summary'],
        [/^radish-state\/([^/]+)\.json$/i, 'radish-state'],
        [/^qingniang-daily-seed-([^/]+)\.json$/i, 'qingniang-daily-seed'],
    ];
    for (const [pattern, domain] of patterns) {
        const match = normalized.match(pattern);
        if (match) return { accountId: match[1], domain };
    }
    return { accountId: '', domain: normalized.replace(/\.json$/i, '') || 'global' };
}

class SqliteStateDatabase {
    constructor(options = {}) {
        this.dataDir = path.resolve(options.dataDir || ensureDataDir());
        this.filePath = path.resolve(options.filePath || getDataFile(DATABASE_NAME));
        this.accountWorker = options.accountWorker === undefined
            ? Boolean(process.env.FARM_ACCOUNT_ID)
            : Boolean(options.accountWorker);
        fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
        const Database = loadDatabaseDriver();
        this.db = new Database(this.filePath);
        // busy_timeout must be the first connection setting because account
        // workers can open the shared database at the same time.
        this.db.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`);
        this.db.pragma('synchronous = NORMAL');
        this.db.pragma('foreign_keys = ON');

        if (this.accountWorker) {
            // The main process initializes WAL, schema and legacy migration
            // before any account can be started. Repeating those global write
            // operations in every worker creates an initialization stampede
            // and can make otherwise healthy workers exit with SQLITE_BUSY.
            this._assertSchemaReady();
        } else {
            this.db.pragma('journal_mode = WAL');
            this._createSchema();
            if (options.migrateLegacy !== false) this._migrateLegacyJsonOnce();
        }
    }

    _runWrite(operation) {
        let lastError;
        for (let attempt = 0; attempt <= BUSY_RETRY_DELAYS_MS.length; attempt++) {
            try {
                return operation();
            } catch (error) {
                if (!isBusyError(error) || attempt >= BUSY_RETRY_DELAYS_MS.length) throw error;
                lastError = error;
                waitSync(BUSY_RETRY_DELAYS_MS[attempt]);
            }
        }
        throw lastError;
    }

    _assertSchemaReady() {
        const row = this.db.prepare(`
            SELECT COUNT(*) AS count
            FROM sqlite_master
            WHERE type = 'table'
              AND name IN ('metadata', 'documents', 'state_domains', 'events')
        `).get();
        if (Number(row && row.count) !== 4) {
            throw new Error('state database schema is not initialized by the main process');
        }
    }

    _createSchema() {
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS metadata (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS documents (
                path TEXT PRIMARY KEY,
                account_id TEXT NOT NULL DEFAULT '',
                domain TEXT NOT NULL,
                revision INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                value_json TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_documents_account_domain
                ON documents(account_id, domain);
            CREATE TABLE IF NOT EXISTS state_domains (
                account_id TEXT NOT NULL,
                domain TEXT NOT NULL,
                revision INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                observed_at INTEGER NOT NULL,
                source TEXT NOT NULL,
                complete INTEGER NOT NULL,
                value_json TEXT NOT NULL,
                PRIMARY KEY(account_id, domain)
            );
            CREATE TABLE IF NOT EXISTS events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                account_id TEXT NOT NULL DEFAULT '',
                stream TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                value_json TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_events_stream_account_id
                ON events(stream, account_id, id DESC);
        `);
        if (this.getMetadata('schema_version') !== String(SCHEMA_VERSION)) {
            this.setMetadata('schema_version', String(SCHEMA_VERSION));
        }
    }

    getMetadata(key, fallback = '') {
        const row = this.db.prepare('SELECT value FROM metadata WHERE key = ?').get(String(key));
        return row ? row.value : fallback;
    }

    setMetadata(key, value) {
        return this._runWrite(() => this.db.prepare(`
            INSERT INTO metadata(key, value) VALUES(?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `).run(String(key), String(value)));
    }

    _migrateLegacyJsonOnce() {
        if (this.getMetadata('legacy_json_migrated') === '1') return;
        const files = [];
        const visit = (dir) => {
            if (!fs.existsSync(dir)) return;
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                if (entry.name === DATABASE_NAME || entry.name.startsWith(`${DATABASE_NAME}-`)) continue;
                if (entry.name === 'migration-backups' || entry.name === 'logs') continue;
                const target = path.join(dir, entry.name);
                if (entry.isDirectory()) visit(target);
                else if (entry.isFile() && entry.name.toLowerCase().endsWith('.json')) files.push(target);
            }
        };
        visit(this.dataDir);

        const backupRoot = path.join(this.dataDir, 'migration-backups', 'state-v4-initial');
        const insert = this.db.prepare(`
            INSERT OR IGNORE INTO documents(path, account_id, domain, revision, updated_at, value_json)
            VALUES(@path, @accountId, @domain, 1, @updatedAt, @valueJson)
        `);
        const migrate = this.db.transaction(() => {
            if (this.getMetadata('legacy_json_migrated') === '1') return;
            for (const file of files) {
                const relativePath = toRelativeDataPath(file, this.dataDir);
                if (!relativePath) continue;
                const raw = fs.readFileSync(file, 'utf8');
                const value = parseJson(raw, undefined);
                if (value === undefined) continue;
                const scope = inferDocumentScope(relativePath);
                insert.run({
                    path: relativePath,
                    accountId: scope.accountId,
                    domain: scope.domain,
                    updatedAt: fs.statSync(file).mtimeMs || Date.now(),
                    valueJson: stringify(value),
                });
                const backupPath = path.join(backupRoot, relativePath);
                fs.mkdirSync(path.dirname(backupPath), { recursive: true });
                if (!fs.existsSync(backupPath)) fs.copyFileSync(file, backupPath);
            }
            this.setMetadata('legacy_json_migrated', '1');
            this.setMetadata('legacy_json_migrated_at', String(Date.now()));
        });
        this._runWrite(() => migrate.immediate());
    }

    getDocument(filePath) {
        const relativePath = toRelativeDataPath(filePath, this.dataDir);
        if (!relativePath) return null;
        const row = this.db.prepare('SELECT * FROM documents WHERE path = ?').get(relativePath);
        if (!row) return null;
        return {
            path: row.path,
            accountId: row.account_id,
            domain: row.domain,
            revision: row.revision,
            updatedAt: row.updated_at,
            value: parseJson(row.value_json),
        };
    }

    putDocument(filePath, value, options = {}) {
        const relativePath = toRelativeDataPath(filePath, this.dataDir);
        if (!relativePath) return null;
        const scope = inferDocumentScope(relativePath);
        const now = Number(options.updatedAt) || Date.now();
        this._runWrite(() => this.db.prepare(`
            INSERT INTO documents(path, account_id, domain, revision, updated_at, value_json)
            VALUES(@path, @accountId, @domain, 1, @updatedAt, @valueJson)
            ON CONFLICT(path) DO UPDATE SET
                account_id = excluded.account_id,
                domain = excluded.domain,
                revision = documents.revision + 1,
                updated_at = excluded.updated_at,
                value_json = excluded.value_json
        `).run({
            path: relativePath,
            accountId: normalizeAccountId(options.accountId || scope.accountId),
            domain: String(options.domain || scope.domain),
            updatedAt: now,
            valueJson: stringify(value),
        }));
        return this.getDocument(filePath);
    }

    deleteDocument(filePath) {
        const relativePath = toRelativeDataPath(filePath, this.dataDir);
        if (!relativePath) return false;
        return this._runWrite(() => this.db.prepare('DELETE FROM documents WHERE path = ?')
            .run(relativePath).changes > 0);
    }

    getState(accountId, domain) {
        const row = this.db.prepare(`
            SELECT * FROM state_domains WHERE account_id = ? AND domain = ?
        `).get(normalizeAccountId(accountId), normalizeDomain(domain));
        return mapStateRow(row);
    }

    putState(accountId, domain, value, options = {}) {
        const id = normalizeAccountId(accountId);
        const key = normalizeDomain(domain);
        const now = Number(options.updatedAt) || Date.now();
        const observedAt = Number(options.observedAt) || now;
        const source = String(options.source || 'runtime');
        const complete = options.complete === false ? 0 : 1;
        // A single UPSERT avoids upgrading a read snapshot into a write
        // transaction, which is the main source of SQLITE_BUSY_SNAPSHOT when
        // several account workers publish state at the same time.
        const row = this._runWrite(() => this.db.prepare(`
            INSERT INTO state_domains(
                account_id, domain, revision, updated_at, observed_at, source, complete, value_json
            ) VALUES(?, ?, 1, ?, ?, ?, ?, ?)
            ON CONFLICT(account_id, domain) DO UPDATE SET
                revision = state_domains.revision + 1,
                updated_at = excluded.updated_at,
                observed_at = excluded.observed_at,
                source = excluded.source,
                complete = excluded.complete,
                value_json = excluded.value_json
            WHERE excluded.observed_at >= state_domains.observed_at
            RETURNING *
        `).get(id, key, now, observedAt, source, complete, stringify(value)));
        if (row) return { ...mapStateRow(row), accepted: true, stale: false };
        const previous = this.getState(id, key);
        return previous ? { ...previous, accepted: false, stale: true } : null;
    }

    listStates(accountId) {
        return this.db.prepare(`
            SELECT domain FROM state_domains WHERE account_id = ? ORDER BY domain
        `).all(normalizeAccountId(accountId)).map(row => this.getState(accountId, row.domain));
    }

    deleteState(accountId, domain = '') {
        const id = normalizeAccountId(accountId);
        const key = String(domain || '').trim();
        if (key) {
            return this._runWrite(() => this.db.prepare('DELETE FROM state_domains WHERE account_id = ? AND domain = ?')
                .run(id, key).changes);
        }
        return this._runWrite(() => this.db.prepare('DELETE FROM state_domains WHERE account_id = ?').run(id).changes);
    }

    appendEvent(stream, accountId, value, createdAt = Date.now()) {
        const result = this._runWrite(() => this.db.prepare(`
            INSERT INTO events(account_id, stream, created_at, value_json) VALUES(?, ?, ?, ?)
        `).run(normalizeAccountId(accountId), normalizeDomain(stream), Number(createdAt) || Date.now(), stringify(value)));
        return Number(result.lastInsertRowid);
    }

    listEvents(stream, accountId = '', limit = 1000) {
        const max = Math.max(1, Math.min(50000, Number(limit) || 1000));
        const id = normalizeAccountId(accountId);
        const rows = id
            ? this.db.prepare(`
                SELECT * FROM events WHERE stream = ? AND account_id = ? ORDER BY id DESC LIMIT ?
            `).all(normalizeDomain(stream), id, max)
            : this.db.prepare(`
                SELECT * FROM events WHERE stream = ? ORDER BY id DESC LIMIT ?
            `).all(normalizeDomain(stream), max);
        return rows.reverse().map(row => ({
            id: row.id,
            accountId: row.account_id,
            stream: row.stream,
            createdAt: row.created_at,
            value: parseJson(row.value_json),
        }));
    }

    clearEvents(stream, accountId = '', moduleName = '') {
        const id = normalizeAccountId(accountId);
        if (moduleName) {
            if (!id) return 0;
            return this._runWrite(() => this.db.prepare(`
                DELETE FROM events WHERE stream = ? AND account_id = ?
                AND (COALESCE(json_extract(value_json, '$.meta.module'), json_extract(value_json, '$.module')) = ?
                    OR (? = 'ranch' AND json_extract(value_json, '$.tag') = '牧场'))
            `).run(normalizeDomain(stream), id, moduleName, moduleName).changes);
        }
        if (id) {
            return this._runWrite(() => this.db.prepare('DELETE FROM events WHERE stream = ? AND account_id = ?')
                .run(normalizeDomain(stream), id).changes);
        }
        return this._runWrite(() => this.db.prepare('DELETE FROM events WHERE stream = ?')
            .run(normalizeDomain(stream)).changes);
    }

    trimEvents(stream, keep = 2000) {
        const max = Math.max(0, Number(keep) || 0);
        return this._runWrite(() => this.db.prepare(`
            DELETE FROM events
            WHERE stream = ? AND id NOT IN (
                SELECT id FROM events WHERE stream = ? ORDER BY id DESC LIMIT ?
            )
        `).run(normalizeDomain(stream), normalizeDomain(stream), max).changes);
    }

    trimEventsPerAccount(stream, keep = 1000) {
        const max = Math.max(0, Number(keep) || 0);
        return this._runWrite(() => this.db.prepare(`
            DELETE FROM events AS old
            WHERE old.stream = ? AND old.id NOT IN (
                SELECT recent.id FROM events AS recent
                WHERE recent.stream = old.stream AND recent.account_id = old.account_id
                ORDER BY recent.created_at DESC, recent.id DESC LIMIT ?
            )
        `).run(normalizeDomain(stream), max).changes);
    }

    trimRuntimeLogsPerAccount(stream, keepPerCategory = 100) {
        const max = Math.max(0, Number(keepPerCategory) || 0);
        const moduleExpression = "COALESCE(json_extract(value_json, '$.meta.module'), json_extract(value_json, '$.module'))";
        const categoryExpression = `CASE
            WHEN ${moduleExpression} = 'ranch' OR json_extract(value_json, '$.tag') = '牧场' THEN 'ranch'
            WHEN ${moduleExpression} = 'farm' OR json_extract(value_json, '$.tag') = '农场' THEN 'farm'
            ELSE 'other'
        END`;
        return this._runWrite(() => this.db.prepare(`
            DELETE FROM events
            WHERE stream = ? AND id IN (
                SELECT id FROM (
                    SELECT id, ROW_NUMBER() OVER (
                        PARTITION BY account_id, ${categoryExpression}
                        ORDER BY created_at DESC, id DESC
                    ) AS row_number
                    FROM events WHERE stream = ?
                ) ranked
                WHERE row_number > ?
            )
        `).run(normalizeDomain(stream), normalizeDomain(stream), max).changes);
    }

    trimEventsBefore(stream, cutoffMs) {
        const cutoff = Number(cutoffMs);
        if (!Number.isFinite(cutoff)) return 0;
        return this._runWrite(() => this.db.prepare(`
            DELETE FROM events WHERE stream = ? AND created_at < ?
        `).run(normalizeDomain(stream), cutoff).changes);
    }

    integrityCheck() {
        return this.db.pragma('integrity_check', { simple: true });
    }

    backup(targetPath) {
        const target = path.resolve(targetPath);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        return this.db.backup(target);
    }

    close() {
        if (this.db && this.db.open) this.db.close();
    }

    fingerprint() {
        const stat = fs.statSync(this.filePath);
        const hash = crypto.createHash('sha256');
        hash.update(`${this.filePath}:${stat.size}:${stat.mtimeMs}`);
        return hash.digest('hex');
    }
}

function getStateDatabase(options = {}) {
    if (!singleton) {
        const resolvedOptions = { ...options };
        if (resolvedOptions.migrateLegacy === undefined && process.env.FARM_ACCOUNT_ID) {
            resolvedOptions.migrateLegacy = false;
        }
        singleton = new SqliteStateDatabase(resolvedOptions);
    }
    return singleton;
}

function resetStateDatabaseForTests() {
    if (singleton) singleton.close();
    singleton = null;
}

process.once('exit', () => {
    if (singleton) {
        try {
            singleton.close();
        } catch {}
        singleton = null;
    }
});

module.exports = {
    SCHEMA_VERSION,
    DATABASE_NAME,
    BUSY_TIMEOUT_MS,
    SqliteStateDatabase,
    getStateDatabase,
    resetStateDatabaseForTests,
    toRelativeDataPath,
    inferDocumentScope,
};
