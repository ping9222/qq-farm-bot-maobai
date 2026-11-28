'use strict';

function readField(value, ...names) {
    if (!value || typeof value !== 'object') return undefined;
    for (const name of names) {
        if (Object.prototype.hasOwnProperty.call(value, name) && value[name] !== undefined) {
            return value[name];
        }
    }
    return undefined;
}

function asArray(value) {
    return Array.isArray(value) ? value : [];
}

function toScalarString(value, fallback = '') {
    if (value === undefined || value === null) return fallback;
    try {
        const text = String(value && typeof value.toString === 'function' ? value.toString() : value).trim();
        return text || fallback;
    } catch {
        return fallback;
    }
}

function toScalarNumber(value, fallback = 0) {
    const text = toScalarString(value);
    if (!text) return fallback;
    const number = Number(text);
    return Number.isFinite(number) ? number : fallback;
}

function toActivityId(value) {
    const id = toScalarString(value);
    return /^\d+$/.test(id) && id !== '0' ? id : '';
}

function normalizeActivityHead(value = {}) {
    return {
        id: toActivityId(readField(value, 'id', 'activity_id', 'activityId')),
        groupId: toActivityId(readField(value, 'group_id', 'groupId')),
        type: toScalarNumber(readField(value, 'type')),
        name: toScalarString(readField(value, 'name')),
        desc: toScalarString(readField(value, 'desc', 'description')),
        startTime: toScalarNumber(readField(value, 'start_time', 'startTime', 'begin_time', 'beginTime')),
        endTime: toScalarNumber(readField(value, 'end_time', 'endTime')),
        status: toScalarNumber(readField(value, 'status')),
        hasRedDot: Boolean(readField(value, 'has_red_dot', 'hasRedDot')),
    };
}

function normalizeActivityListEnvelope(reply = {}) {
    return {
        allActivities: asArray(readField(reply, 'all_activities', 'allActivities', 'activities')),
        groups: asArray(readField(reply, 'groups')),
    };
}

function normalizeActivityGroup(group = {}) {
    return {
        head: readField(group, 'head') || {},
        children: asArray(readField(group, 'children')),
    };
}

function normalizeOperateEnvelope(reply = {}) {
    return {
        activityId: toActivityId(readField(reply, 'activity_id', 'activityId')),
        operateType: toScalarNumber(readField(reply, 'operate_type', 'operateType')),
        data: readField(reply, 'data') || null,
    };
}

function normalizeSolarTermsEnvelope(reply = {}) {
    const config = readField(reply, 'config') || {};
    return {
        serverTime: toScalarNumber(readField(reply, 'server_time', 'serverTime')),
        activityId: toActivityId(readField(config, 'activity_id', 'activityId', 'id')),
        status: toScalarNumber(readField(config, 'status')),
        terms: asArray(readField(reply, 'terms')),
    };
}

module.exports = {
    readField,
    asArray,
    toScalarString,
    toScalarNumber,
    toActivityId,
    normalizeActivityHead,
    normalizeActivityListEnvelope,
    normalizeActivityGroup,
    normalizeOperateEnvelope,
    normalizeSolarTermsEnvelope,
};
