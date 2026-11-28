const MIN_STAY_MS = 30 * 60 * 1000;
const MAX_STAY_MS = 60 * 60 * 1000;

function normalizeGid(value) {
    const gid = Number(value);
    return Number.isFinite(gid) && gid > 0 ? Math.floor(gid) : 0;
}

function buildRandomFriendDeck(friends, options = {}) {
    const blacklist = new Set(Array.from(options.blacklist || []).map(normalizeGid).filter(Boolean));
    const cooldowns = options.cooldowns instanceof Map ? options.cooldowns : new Map();
    const now = Number(options.now) || Date.now();
    const lastGid = normalizeGid(options.lastGid);
    const random = typeof options.random === 'function' ? options.random : Math.random;
    const seen = new Set();
    const deck = [];

    for (const friend of (Array.isArray(friends) ? friends : [])) {
        const gid = normalizeGid(friend && friend.gid);
        if (!gid || seen.has(gid) || blacklist.has(gid)) continue;
        if (Number(cooldowns.get(gid)) > now) continue;
        seen.add(gid);
        deck.push({ gid, name: String((friend && friend.name) || `GID:${gid}`).trim() || `GID:${gid}` });
    }

    for (let index = deck.length - 1; index > 0; index -= 1) {
        const ratio = Math.min(0.999999, Math.max(0, Number(random()) || 0));
        const swapIndex = Math.floor(ratio * (index + 1));
        [deck[index], deck[swapIndex]] = [deck[swapIndex], deck[index]];
    }

    if (deck.length > 1 && deck[0].gid === lastGid) {
        const replacementIndex = deck.findIndex(friend => friend.gid !== lastGid);
        [deck[0], deck[replacementIndex]] = [deck[replacementIndex], deck[0]];
    }
    return deck;
}

function randomStayDurationMs(random = Math.random) {
    const ratio = Math.min(1, Math.max(0, Number(random()) || 0));
    return Math.round(MIN_STAY_MS + ratio * (MAX_STAY_MS - MIN_STAY_MS));
}

module.exports = {
    MIN_STAY_MS,
    MAX_STAY_MS,
    buildRandomFriendDeck,
    randomStayDurationMs,
};
