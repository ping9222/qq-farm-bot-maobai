const { Buffer } = require('node:buffer');

function readVarint(buffer, state) {
    let value = 0n;
    let shift = 0n;
    while (state.pos < buffer.length && shift <= 63n) {
        const byte = buffer[state.pos++];
        value |= BigInt(byte & 0x7F) << shift;
        if ((byte & 0x80) === 0) return value;
        shift += 7n;
    }
    throw new Error('invalid protobuf varint');
}

function skipField(buffer, state, wireType) {
    if (wireType === 0) {
        readVarint(buffer, state);
        return;
    }
    if (wireType === 1) {
        state.pos += 8;
    } else if (wireType === 2) {
        state.pos += Number(readVarint(buffer, state));
    } else if (wireType === 5) {
        state.pos += 4;
    } else {
        throw new Error(`unsupported protobuf wire type ${wireType}`);
    }
    if (state.pos > buffer.length) throw new Error('truncated protobuf field');
}

function parseBriefDogInfo(raw) {
    const buffer = Buffer.from(raw || []);
    const state = { pos: 0 };
    let dogId = 0;
    let dogLevel = 0;
    let dogName = '';

    try {
        while (state.pos < buffer.length) {
            const tag = Number(readVarint(buffer, state));
            const fieldNumber = tag >>> 3;
            const wireType = tag & 7;
            if (wireType === 0) {
                const value = Number(readVarint(buffer, state));
                if (fieldNumber === 1) dogId = value;
                else if (fieldNumber === 2) dogLevel = value;
            } else if (wireType === 2) {
                const length = Number(readVarint(buffer, state));
                const end = state.pos + length;
                if (end > buffer.length) throw new Error('truncated protobuf string');
                if (fieldNumber === 7) dogName = buffer.subarray(state.pos, end).toString('utf8');
                state.pos = end;
            } else {
                skipField(buffer, state, wireType);
            }
        }
        return { dogId, dogName, dogLevel, dogChecked: true };
    } catch (error) {
        return {
            dogId: 0,
            dogName: '',
            dogLevel: 0,
            dogChecked: false,
            error: error.message || String(error),
        };
    }
}

function selectDogDiscoveryCandidates(friends, dogCache, options = {}) {
    const now = Number(options.now) || Date.now();
    const staleMs = Math.max(60 * 1000, Number(options.staleMs) || 20 * 60 * 1000);
    const limit = Math.max(0, Number(options.limit) || 0);
    const blacklist = options.blacklist instanceof Set ? options.blacklist : new Set();
    const cache = dogCache && typeof dogCache === 'object' ? dogCache : {};

    const candidates = (Array.isArray(friends) ? friends : [])
        .filter(friend => friend && Number(friend.gid) > 0 && !blacklist.has(Number(friend.gid)))
        .map((friend) => {
            const cached = cache[String(friend.gid)];
            const updatedAt = Number(cached && cached.updatedAt) || 0;
            return {
                friend,
                unknown: !cached || cached.dogChecked !== true,
                updatedAt,
            };
        })
        .filter(item => item.unknown || now - item.updatedAt >= staleMs)
        .sort((a, b) => Number(b.unknown) - Number(a.unknown) || a.updatedAt - b.updatedAt)
        .map(item => item.friend);

    return limit > 0 ? candidates.slice(0, limit) : candidates;
}

module.exports = {
    parseBriefDogInfo,
    selectDogDiscoveryCandidates,
};
