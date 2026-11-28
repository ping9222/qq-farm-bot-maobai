'use strict';

function normalizeGid(value) {
    const gid = Number(value);
    return Number.isSafeInteger(gid) && gid > 0 ? gid : 0;
}

function normalizeAccounts(accounts) {
    const byGid = new Map();
    for (const account of (Array.isArray(accounts) ? accounts : [])) {
        const gid = normalizeGid(account && account.gid);
        if (!gid || byGid.has(gid)) continue;
        byGid.set(gid, account);
    }
    return byGid;
}

function firstText(friend, keys) {
    for (const key of keys) {
        const value = String(friend && friend[key] || '').trim();
        if (value) return value;
    }
    return '';
}

function isPlaceholderName(name, gid) {
    return !name || name === `GID:${gid}`;
}

function hasDisplayableProfile(friend, gid) {
    const name = firstText(friend, ['remark', 'name', 'nick', 'nickname', 'displayName']);
    const avatar = firstText(friend, ['avatarUrl', 'avatar_url', 'avatar']);
    const uin = firstText(friend, ['uin', 'qq']);
    return (!isPlaceholderName(name, gid) && !!name) || !!avatar || !!uin;
}

function mergeFriendProfile(primary, fallback, gid) {
    const merged = { ...(fallback || {}), ...(primary || {}), gid };
    const primaryName = firstText(primary, ['remark', 'name', 'nick', 'nickname', 'displayName']);
    const fallbackName = firstText(fallback, ['remark', 'name', 'nick', 'nickname', 'displayName']);
    merged.name = !isPlaceholderName(primaryName, gid)
        ? primaryName
        : !isPlaceholderName(fallbackName, gid) ? fallbackName : `GID:${gid}`;
    merged.avatarUrl = firstText(primary, ['avatarUrl', 'avatar_url', 'avatar'])
        || firstText(fallback, ['avatarUrl', 'avatar_url', 'avatar']);
    return merged;
}

/**
 * Keep manually imported GIDs visible even when the upstream friend endpoint
 * has not returned a full GameFriend record yet. A later refresh replaces the
 * placeholder because actual records are always inserted first.
 */
function mergeKnownFriends(friends, knownGids, options = {}) {
    const selfGid = normalizeGid(options.selfGid);
    const accountByGid = normalizeAccounts(options.accounts);
    const registryByGid = new Map();
    for (const friend of (Array.isArray(options.registryFriends) ? options.registryFriends : [])) {
        const gid = normalizeGid(friend && friend.gid);
        if (gid && gid !== selfGid) registryByGid.set(gid, friend);
    }
    const result = [];
    const seen = new Set();

    for (const friend of (Array.isArray(friends) ? friends : [])) {
        const gid = normalizeGid(friend && friend.gid);
        if (!gid || gid === selfGid || seen.has(gid)) continue;
        seen.add(gid);
        result.push(mergeFriendProfile(friend, registryByGid.get(gid), gid));
    }

    for (const [gid, cached] of registryByGid) {
        if (seen.has(gid) || !hasDisplayableProfile(cached, gid)) continue;
        seen.add(gid);
        result.push({
            level: 0,
            gold: 0,
            plant: null,
            lastActiveEpoch: null,
            lastActiveTime: null,
            idleSeconds: null,
            isOnline: null,
            onlineStatus: 'unknown',
            hasMonthCard: false,
            monthCardType: null,
            ...mergeFriendProfile(cached, null, gid),
            profilePending: false,
            knownGidOnly: false,
        });
    }

    for (const value of (Array.isArray(knownGids) ? knownGids : [])) {
        const gid = normalizeGid(value);
        if (!gid || gid === selfGid || seen.has(gid)) continue;
        seen.add(gid);
        const account = accountByGid.get(gid) || {};
        result.push({
            gid,
            name: String(account.nick || account.name || `GID:${gid}`),
            avatarUrl: String(account.avatar || '').trim(),
            level: 0,
            gold: 0,
            plant: null,
            lastActiveEpoch: null,
            lastActiveTime: null,
            idleSeconds: null,
            isOnline: null,
            onlineStatus: 'unknown',
            hasMonthCard: false,
            monthCardType: null,
            profilePending: true,
            knownGidOnly: true,
        });
    }

    return result;
}

module.exports = {
    mergeKnownFriends,
    normalizeGid,
};
