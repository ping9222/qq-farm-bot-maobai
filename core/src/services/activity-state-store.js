'use strict';

const crypto = require('node:crypto');
const path = require('node:path');
const { getDataFile } = require('../config/runtime-paths');
const { readJsonFile, writeJsonFileAtomic } = require('./json-db');
const {
    normalizeActivityHead,
    toActivityId,
    toScalarNumber,
    toScalarString,
} = require('./activity-protocol-adapter');

const DOCUMENT_VERSION = 1;
const MAX_WINDOWS = 48;

function hashAccountId(value) {
    return crypto.createHash('sha256').update(String(value || 'default')).digest('hex');
}

function normalizeDescriptor(input = {}) {
    const head = normalizeActivityHead(input);
    const activityId = toActivityId(input.activityId ?? input.activity_id ?? head.id);
    const startTime = toScalarNumber(input.startTime ?? input.start_time ?? input.beginTime ?? input.begin_time ?? head.startTime);
    const endTime = toScalarNumber(input.endTime ?? input.end_time ?? head.endTime);
    const version = toScalarString(input.version ?? input.activityVersion ?? '');
    return {
        activityId,
        startTime,
        endTime,
        version,
        windowKey: [activityId, startTime, endTime, version].join(':'),
    };
}

function mergeFlags(previous = {}, incoming = {}) {
    const result = { ...previous };
    for (const [key, value] of Object.entries(incoming || {})) {
        if (value === true) result[String(key)] = true;
    }
    return result;
}

function createActivityStateStore(options = {}) {
    const accountId = String(options.accountId ?? process.env.FARM_ACCOUNT_ID ?? 'default').trim() || 'default';
    const accountHash = hashAccountId(accountId);
    const filePath = options.filePath
        || path.join(options.baseDir || getDataFile('activity-state'), `${accountHash}.json`);
    const now = typeof options.now === 'function' ? options.now : Date.now;

    function emptyDocument() {
        return {
            version: DOCUMENT_VERSION,
            accountHash,
            updatedAt: 0,
            windows: {},
        };
    }

    function readDocument() {
        const document = readJsonFile(filePath, emptyDocument);
        if (!document || document.version !== DOCUMENT_VERSION || document.accountHash !== accountHash) {
            return emptyDocument();
        }
        return {
            ...emptyDocument(),
            ...document,
            windows: document.windows && typeof document.windows === 'object' ? document.windows : {},
        };
    }

    function readActivity(descriptorInput) {
        const descriptor = normalizeDescriptor(descriptorInput);
        if (!descriptor.activityId) return null;
        const row = readDocument().windows[descriptor.windowKey];
        return row ? JSON.parse(JSON.stringify(row)) : null;
    }

    function updateActivity(descriptorInput, patch = {}) {
        const descriptor = normalizeDescriptor(descriptorInput);
        if (!descriptor.activityId) return null;
        const document = readDocument();
        const previous = document.windows[descriptor.windowKey] || {};
        const updatedAt = now();
        const next = {
            activityId: descriptor.activityId,
            startTime: descriptor.startTime,
            endTime: descriptor.endTime,
            activityVersion: descriptor.version,
            claimed: mergeFlags(previous.claimed, patch.claimed),
            completed: mergeFlags(previous.completed, patch.completed),
            lastServerSyncAt: Math.max(
                toScalarNumber(previous.lastServerSyncAt),
                toScalarNumber(patch.lastServerSyncAt),
            ),
            updatedAt,
        };
        document.windows[descriptor.windowKey] = next;

        const entries = Object.entries(document.windows);
        if (entries.length > MAX_WINDOWS) {
            entries
                .sort((left, right) => toScalarNumber(right[1]?.updatedAt) - toScalarNumber(left[1]?.updatedAt))
                .slice(MAX_WINDOWS)
                .forEach(([key]) => delete document.windows[key]);
        }
        document.updatedAt = updatedAt;
        writeJsonFileAtomic(filePath, document);
        return JSON.parse(JSON.stringify(next));
    }

    return {
        accountHash,
        filePath,
        normalizeDescriptor,
        readActivity,
        updateActivity,
        markClaimed(descriptor, key) {
            return updateActivity(descriptor, { claimed: { [String(key)]: true } });
        },
        markCompleted(descriptor, key) {
            return updateActivity(descriptor, { completed: { [String(key)]: true } });
        },
        syncConfirmed(descriptor, confirmed = {}) {
            return updateActivity(descriptor, {
                claimed: confirmed.claimed,
                completed: confirmed.completed,
                lastServerSyncAt: confirmed.lastServerSyncAt || now(),
            });
        },
    };
}

module.exports = {
    DOCUMENT_VERSION,
    hashAccountId,
    normalizeDescriptor,
    mergeFlags,
    createActivityStateStore,
};
