'use strict';

function normalizeGid(value) {
    const gid = Number(value) || 0;
    return Number.isSafeInteger(gid) && gid > 0 ? gid : 0;
}

function normalizeFriend(friend) {
    const gid = normalizeGid(friend && friend.gid);
    if (!gid) return null;
    return {
        ...friend,
        gid,
        open_id: String(friend.open_id || friend.openId || '').trim(),
    };
}

class FriendRegistry {
    constructor(options = {}) {
        this.clock = typeof options.clock === 'function' ? options.clock : () => Date.now();
        this.onCommit = typeof options.onCommit === 'function' ? options.onCommit : null;
        this.revision = 0;
        this.updatedAt = 0;
        this.source = '';
        this.complete = false;
        this.friends = new Map();
        for (const raw of (Array.isArray(options.initialFriends) ? options.initialFriends : [])) {
            const friend = normalizeFriend(raw);
            if (friend) this.friends.set(friend.gid, friend);
        }
        if (this.friends.size > 0) {
            this.revision = Math.max(1, Number(options.initialRevision) || 1);
            this.updatedAt = Number(options.initialUpdatedAt) || this.clock();
            this.source = String(options.initialSource || 'persistent-cache');
            this.complete = options.initialComplete === true;
        }
    }

    replace(friends, options = {}) {
        const next = new Map();
        for (const raw of (Array.isArray(friends) ? friends : [])) {
            const friend = normalizeFriend(raw);
            if (!friend) continue;
            const previous = this.friends.get(friend.gid) || {};
            next.set(friend.gid, { ...previous, ...friend });
        }
        this.friends = next;
        return this._commit(options.source || 'snapshot', options.complete !== false);
    }

    upsert(friends, options = {}) {
        let changed = false;
        for (const raw of (Array.isArray(friends) ? friends : [])) {
            const friend = normalizeFriend(raw);
            if (!friend) continue;
            const previous = this.friends.get(friend.gid) || {};
            this.friends.set(friend.gid, { ...previous, ...friend });
            changed = true;
        }
        if (changed) return this._commit(options.source || 'incremental', options.complete === false ? false : this.complete);
        return this.snapshot();
    }

    patch(gid, values, options = {}) {
        const id = normalizeGid(gid);
        if (!id) return null;
        const previous = this.friends.get(id) || { gid: id };
        this.friends.set(id, { ...previous, ...(values || {}), gid: id });
        return this._commit(options.source || 'patch', this.complete);
    }

    remove(gid, options = {}) {
        const removed = this.friends.delete(normalizeGid(gid));
        if (removed) this._commit(options.source || 'friend-removed', this.complete);
        return removed;
    }

    values() {
        return [...this.friends.values()];
    }

    _commit(source, complete) {
        this.revision++;
        this.updatedAt = this.clock();
        this.source = String(source || 'runtime');
        this.complete = complete === true;
        const snapshot = this.snapshot();
        if (this.onCommit) this.onCommit(this.values(), snapshot);
        return snapshot;
    }

    snapshot() {
        let mapped = 0;
        let guardDogYes = 0;
        let guardDogNo = 0;
        let guardDogUnknown = 0;
        for (const friend of this.friends.values()) {
            if (friend.open_id || friend.openId) mapped++;
            if (friend.hasGuardDog === true || Number(friend.dogId) === 90021) guardDogYes++;
            else if (friend.hasGuardDog === false || Number(friend.dogId) > 0) guardDogNo++;
            else guardDogUnknown++;
        }
        return {
            revision: this.revision,
            updatedAt: this.updatedAt,
            source: this.source,
            complete: this.complete,
            total: this.friends.size,
            mapped,
            unmapped: Math.max(0, this.friends.size - mapped),
            guardDog: { yes: guardDogYes, no: guardDogNo, unknown: guardDogUnknown },
        };
    }
}

module.exports = { FriendRegistry, normalizeFriend };
