// @ts-nocheck
const { FAST_FARMING_PROFILE } = require('./fast-farming-profile');
const DEFAULT_POLICIES = Object.freeze({
    help: Object.freeze({ actionCooldownMs: 5 * 1000, unchangedCooldownMs: 15 * 1000, failureBaseCooldownMs: 5 * 1000, failureMaxCooldownMs: 2 * 60 * 1000 }),
    fastHelp: Object.freeze({ actionCooldownMs: FAST_FARMING_PROFILE.actionCooldownMs, unchangedCooldownMs: FAST_FARMING_PROFILE.unchangedCooldownMs, failureBaseCooldownMs: FAST_FARMING_PROFILE.failureBaseCooldownMs, failureMaxCooldownMs: FAST_FARMING_PROFILE.failureMaxCooldownMs }),
    steal: Object.freeze({ actionCooldownMs: 5 * 1000, unchangedCooldownMs: 20 * 1000, failureBaseCooldownMs: 5 * 1000, failureMaxCooldownMs: 2 * 60 * 1000 }),
});
function normalizeGid(gid) {
    const id = Number(gid);
    return Number.isFinite(id) && id > 0 ? Math.trunc(id) : 0;
}
function normalizeMode(mode, fast = false) {
    if (mode === 'help')
        return fast ? 'fastHelp' : 'help';
    return mode === 'steal' ? 'steal' : 'help';
}
function getPolicy(mode, fast = false) { return DEFAULT_POLICIES[normalizeMode(mode, fast)] || DEFAULT_POLICIES.help; }
function makeFriendWorkSignal(mode, values = {}) {
    if (mode === 'steal')
        return `steal:${Math.max(0, Number(values.stealNum) || 0)}`;
    return ['help', Math.max(0, Number(values.dryNum) || 0), Math.max(0, Number(values.weedNum) || 0), Math.max(0, Number(values.insectNum) || 0)].join(':');
}
class FriendWorkState {
    constructor(options = {}) {
        this.clock = typeof options.clock === 'function' ? options.clock : () => Date.now();
        this.maxEntries = Math.max(100, Number(options.maxEntries) || 5000);
        this.staleAfterMs = Math.max(60 * 1000, Number(options.staleAfterMs) || 6 * 60 * 60 * 1000);
        this.entries = new Map();
    }
    _key(gid, mode, fast) { const id = normalizeGid(gid); return id ? `${normalizeMode(mode, fast)}:${id}` : ''; }
    _prune(now = this.clock()) {
        const staleBefore = now - this.staleAfterMs;
        for (const [key, entry] of this.entries.entries())
            if (entry.updatedAt < staleBefore)
                this.entries.delete(key);
        if (this.entries.size <= this.maxEntries)
            return;
        const oldest = [...this.entries.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt).slice(0, this.entries.size - this.maxEntries);
        for (const [key] of oldest)
            this.entries.delete(key);
    }
    shouldVisit(gid, mode, options = {}) {
        const now = Number(options.now) || this.clock();
        const key = this._key(gid, mode, options.fast === true);
        const signal = String(options.signal || '');
        if (!key)
            return { allowed: false, reason: 'invalid-gid', remainingMs: 0 };
        this._prune(now);
        const entry = this.entries.get(key);
        if (!entry)
            return { allowed: true, reason: 'new', remainingMs: 0 };
        const signalChanged = !!signal && signal !== entry.signal;
        if (entry.cooldownUntil > now && !signalChanged)
            return { allowed: false, reason: 'failure-cooldown', remainingMs: entry.cooldownUntil - now };
        if (signalChanged)
            return { allowed: true, reason: 'state-changed', remainingMs: 0 };
        if (signal && entry.signal === signal && entry.repeatUntil > now)
            return { allowed: false, reason: 'unchanged-cooldown', remainingMs: entry.repeatUntil - now };
        return { allowed: true, reason: signal && entry.signal !== signal ? 'state-changed' : 'ready', remainingMs: 0 };
    }
    record(gid, mode, options = {}) {
        const now = Number(options.now) || this.clock();
        const fast = options.fast === true;
        const key = this._key(gid, mode, fast);
        if (!key)
            return null;
        const policy = getPolicy(mode, fast);
        const previous = this.entries.get(key) || { failures: 0, signal: '', repeatUntil: 0, cooldownUntil: 0, updatedAt: 0 };
        const acted = options.acted === true;
        const failed = options.failed === true || (!acted && options.entered === false);
        const next = { ...previous, signal: String(options.signal || previous.signal || ''), lastVisitedAt: now, lastEnteredAt: options.entered === true ? now : previous.lastEnteredAt || 0, lastActedAt: acted ? now : previous.lastActedAt || 0, updatedAt: now };
        if (failed) {
            next.failures = Math.min(8, Number(previous.failures || 0) + 1);
            const delay = Math.min(policy.failureMaxCooldownMs, policy.failureBaseCooldownMs * (2 ** Math.max(0, next.failures - 1)));
            next.cooldownUntil = now + delay;
            next.repeatUntil = Math.max(next.repeatUntil || 0, next.cooldownUntil);
        }
        else {
            next.failures = 0;
            next.cooldownUntil = 0;
            next.repeatUntil = now + (acted ? policy.actionCooldownMs : policy.unchangedCooldownMs);
        }
        this.entries.set(key, next);
        this._prune(now);
        return { ...next };
    }
    forget(gid) {
        const id = normalizeGid(gid);
        if (!id)
            return false;
        let removed = false;
        for (const mode of ['help', 'fastHelp', 'steal'])
            removed = this.entries.delete(`${mode}:${id}`) || removed;
        return removed;
    }
    clear() { const count = this.entries.size; this.entries.clear(); return count; }
    snapshot(now = this.clock()) {
        this._prune(now);
        const summary = { total: this.entries.size, coolingDown: 0, unchangedCoolingDown: 0, failures: 0 };
        for (const entry of this.entries.values()) {
            if (entry.cooldownUntil > now)
                summary.coolingDown++;
            else if (entry.repeatUntil > now)
                summary.unchangedCoolingDown++;
            summary.failures += Number(entry.failures) || 0;
        }
        return summary;
    }
}
module.exports = { FriendWorkState, DEFAULT_POLICIES, getPolicy, makeFriendWorkSignal };
