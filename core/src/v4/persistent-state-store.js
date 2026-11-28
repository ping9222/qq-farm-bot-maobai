'use strict';

const { VersionedStateStore } = require('./state-store');
const { getStateDatabase } = require('../persistence/sqlite-state');

class PersistentVersionedStateStore extends VersionedStateStore {
    constructor(options = {}) {
        super(options);
        this.accountId = String(options.accountId || '').trim();
        if (!this.accountId) throw new TypeError('accountId is required for persistent state');
        this.database = options.database || getStateDatabase();
        this._restore();
    }

    _restore() {
        const entries = this.database.listStates(this.accountId);
        for (const persisted of entries) {
            this.revision++;
            this.domains.set(persisted.domain, {
                domain: persisted.domain,
                revision: this.revision,
                domainRevision: persisted.revision,
                updatedAt: persisted.updatedAt,
                observedAt: persisted.observedAt,
                source: persisted.source,
                complete: persisted.complete,
                value: persisted.value,
            });
        }
    }

    update(domain, value, options = {}) {
        const key = String(domain || '').trim();
        if (!key) throw new TypeError('state domain is required');
        const persisted = this.database.putState(this.accountId, key, value, {
            updatedAt: options.updatedAt,
            observedAt: options.observedAt,
            source: options.source,
            complete: options.complete,
        });
        if (!persisted.accepted) return this.getEntry(key);

        const entry = {
            domain: key,
            revision: ++this.revision,
            domainRevision: persisted.revision,
            updatedAt: persisted.updatedAt,
            observedAt: persisted.observedAt,
            source: persisted.source,
            complete: persisted.complete,
            value: persisted.value,
        };
        this.domains.set(key, entry);
        this.emit('changed', {
            accountId: this.accountId,
            domain: key,
            revision: entry.revision,
            domainRevision: entry.domainRevision,
            updatedAt: entry.updatedAt,
            observedAt: entry.observedAt,
            source: entry.source,
            complete: entry.complete,
        });
        return entry;
    }

    clear(domain = '') {
        const key = String(domain || '').trim();
        this.database.deleteState(this.accountId, key);
        return super.clear(key);
    }
}

function createAccountStateStore(accountId, options = {}) {
    try {
        return new PersistentVersionedStateStore({ ...options, accountId });
    } catch {
        return new VersionedStateStore(options);
    }
}

module.exports = {
    PersistentVersionedStateStore,
    createAccountStateStore,
};
