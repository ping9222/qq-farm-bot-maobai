'use strict';

function readVarint(buffer, state) {
    let value = 0;
    let multiplier = 1;
    while (state.pos < buffer.length && multiplier <= Number.MAX_SAFE_INTEGER) {
        const byte = buffer[state.pos++];
        value += (byte & 0x7F) * multiplier;
        if ((byte & 0x80) === 0) return value;
        multiplier *= 128;
    }
    throw new Error('invalid protobuf varint');
}

function skipField(buffer, state, wireType) {
    if (wireType === 0) {
        readVarint(buffer, state);
    } else if (wireType === 1) {
        state.pos += 8;
    } else if (wireType === 2) {
        // readVarint advances the cursor itself. Do not use `+=` here: the
        // compound assignment captures the old cursor and moves it one byte
        // short after every length-delimited field.
        const length = readVarint(buffer, state);
        state.pos += length;
    } else if (wireType === 5) {
        state.pos += 4;
    } else {
        throw new Error(`unsupported protobuf wire type ${wireType}`);
    }
    if (state.pos > buffer.length) throw new Error('truncated protobuf field');
}

function parseSkillState(buffer) {
    const state = { pos: 0 };
    const skill = {
        skillId: 0,
        dailyTriggeredCount: 0,
        dailyLimit: 0,
        dogId: 0,
    };

    while (state.pos < buffer.length) {
        const tag = readVarint(buffer, state);
        const fieldNumber = tag >>> 3;
        const wireType = tag & 7;
        if (wireType !== 0) {
            skipField(buffer, state, wireType);
            continue;
        }
        const value = readVarint(buffer, state);
        if (fieldNumber === 1) skill.skillId = value;
        else if (fieldNumber === 2) skill.dailyTriggeredCount = value;
        else if (fieldNumber === 3) skill.dailyLimit = value;
        else if (fieldNumber === 4) skill.dogId = value;
    }

    if (!skill.skillId) return null;
    return {
        ...skill,
        dailyRemaining: Math.max(0, skill.dailyLimit - skill.dailyTriggeredCount),
    };
}

function parseDogSkillStates(raw) {
    const buffer = Buffer.from(raw || []);
    const state = { pos: 0 };
    const skills = [];

    try {
        while (state.pos < buffer.length) {
            const tag = readVarint(buffer, state);
            const fieldNumber = tag >>> 3;
            const wireType = tag & 7;
            if (fieldNumber === 8 && wireType === 2) {
                const length = readVarint(buffer, state);
                const end = state.pos + length;
                if (end > buffer.length) throw new Error('truncated dog skill state');
                const skill = parseSkillState(buffer.subarray(state.pos, end));
                if (skill) skills.push(skill);
                state.pos = end;
            } else {
                skipField(buffer, state, wireType);
            }
        }
    } catch (_) {
        return [];
    }

    return skills;
}

function parseDogClaimableGifts(raw) {
    const buffer = Buffer.from(raw || []);
    const state = { pos: 0 };

    try {
        while (state.pos < buffer.length) {
            const tag = readVarint(buffer, state);
            const fieldNumber = tag >>> 3;
            const wireType = tag & 7;
            if (fieldNumber === 7 && wireType === 0) {
                return readVarint(buffer, state);
            }
            skipField(buffer, state, wireType);
        }
    } catch (_) {
        return null;
    }

    return null;
}

module.exports = { parseDogSkillStates, parseDogClaimableGifts };
