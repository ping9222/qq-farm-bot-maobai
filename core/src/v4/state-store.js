'use strict';

const { EventEmitter } = require('node:events');

function normalizeDomain(domain) {
    const key = String(domain || '').trim();
    if (!key) throw new TypeError('state domain is required');
    return key;
}

class VersionedStateStore extends EventEmitter {
    constructor(options = {}) {
        super();
        this.clock = typeof options.clock === 'function' ? options.clock : () => Date.now();
        this.revision = 0;
        this.domains = new Map();
    }

    update(domain, value, options = {}) {
        const key = normalizeDomain(domain);
        const previous = this.domains.get(key) || null;
        const now = this.clock();
        const entry = {
            domain: key,
            revision: ++this.revision,
            domainRevision: previous ? previous.domainRevision + 1 : 1,
            updatedAt: now,
            observedAt: Number(options.observedAt) || now,
            source: String(options.source || 'runtime'),
            complete: options.complete !== false,
            value,
        };
        this.domains.set(key, entry);
        this.emit('changed', {
            domain: key,
            revision: entry.revision,
            domainRevision: entry.domainRevision,
            updatedAt: now,
            observedAt: entry.observedAt,
            source: entry.source,
            complete: entry.complete,
        });
        return entry;
    }

    reduce(domain, reducer, options = {}) {
        if (typeof reducer !== 'function') throw new TypeError('state reducer is required');
        const current = this.get(domain);
        return this.update(domain, reducer(current), options);
    }

    get(domain) {
        const entry = this.domains.get(String(domain || '').trim());
        return entry ? entry.value : undefined;
    }

    getEntry(domain) {
        return this.domains.get(String(domain || '').trim()) || null;
    }

    matches(domain, domainRevision) {
        const entry = this.getEntry(domain);
        return !!entry && entry.domainRevision === Number(domainRevision);
    }

    clear(domain = '') {
        const key = String(domain || '').trim();
        if (!key) {
            const count = this.domains.size;
            this.domains.clear();
            if (count > 0) this.emit('changed', { domain: '*', revision: ++this.revision, cleared: true });
            return count;
        }
        const removed = this.domains.delete(key);
        if (removed) this.emit('changed', { domain: key, revision: ++this.revision, cleared: true });
        return removed;
    }

    snapshot(options = {}) {
        const includeValues = options.includeValues === true;
        const domains = {};
        for (const [key, entry] of this.domains.entries()) {
            domains[key] = {
                revision: entry.domainRevision,
                updatedAt: entry.updatedAt,
                observedAt: entry.observedAt || entry.updatedAt,
                source: entry.source,
                complete: entry.complete,
            };
            if (includeValues) domains[key].value = entry.value;
        }
        return { revision: this.revision, domains };
    }
}

module.exports = { VersionedStateStore };
