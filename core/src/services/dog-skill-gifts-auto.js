'use strict';

const path = require('node:path');
const process = require('node:process');
const { getDataDir } = require('../config/runtime-paths');
const { readJsonFile, writeJsonFileAtomic } = require('./json-db');
const { getTodayKey, isGameTimeInRange } = require('../utils/date-utils');
const { types } = require('../utils/proto');
const { getDogInfo, claimSkillGifts } = require('./dog');

const CLAIM_WINDOW_START = '23:00';
const CLAIM_WINDOW_END = '23:30';
const STATE_DIR = 'dog-skill-gift-auto';

function accountIdFromEnv() {
    return String(process.env.FARM_ACCOUNT_ID || '').trim();
}

function safeAccountId(accountId) {
    return String(accountId || accountIdFromEnv() || 'default').replace(/[^\w-]/g, '_');
}

function getStateFile(accountId) {
    return path.join(getDataDir(), STATE_DIR, `${safeAccountId(accountId)}.json`);
}

function normalizeState(value) {
    const state = value && typeof value === 'object' ? value : {};
    return {
        date: String(state.date || ''),
        result: String(state.result || ''),
        lastAttemptAt: Number(state.lastAttemptAt) || 0,
        lastClaimAt: Number(state.lastClaimAt) || 0,
        lastError: String(state.lastError || ''),
    };
}

function loadState(accountId) {
    return normalizeState(readJsonFile(getStateFile(accountId), () => ({})));
}

function saveState(accountId, state) {
    writeJsonFileAtomic(getStateFile(accountId), normalizeState(state));
}

function isDogSkillGiftClaimWindow(now = null) {
    return isGameTimeInRange(CLAIM_WINDOW_START, CLAIM_WINDOW_END, now);
}

function isDogSkillGiftDoneToday(accountId, now = null) {
    return loadState(accountId).date === getTodayKey(now);
}

function shouldRunDogSkillGiftAuto({ enabled = false, state = {}, now = null } = {}) {
    if (enabled !== true) return false;
    if (!isDogSkillGiftClaimWindow(now)) return false;
    return String(state.date || '') !== getTodayKey(now);
}

async function autoClaimDogSkillGifts({ accountId = accountIdFromEnv(), now = null } = {}) {
    const id = String(accountId || accountIdFromEnv()).trim();
    const today = getTodayKey(now);
    const state = loadState(id);
    if (!isDogSkillGiftClaimWindow(now) || state.date === today) {
        return { claimed: false, skipped: true, state };
    }

    const attemptedAt = Date.now();
    try {
        const reply = types.GetDogInfoReply.decode(await getDogInfo());
        const pending = Math.max(0, Number(reply?.pending_gift_count ?? reply?.pendingGiftCount) || 0);
        if (pending <= 0) {
            const next = { ...state, date: today, result: 'none', lastAttemptAt: attemptedAt, lastError: '' };
            saveState(id, next);
            return { claimed: false, skipped: 'none', pending: 0, state: next };
        }

        await claimSkillGifts();
        const next = {
            ...state,
            date: today,
            result: 'ok',
            lastAttemptAt: attemptedAt,
            lastClaimAt: Date.now(),
            lastError: '',
        };
        saveState(id, next);
        return { claimed: true, pending, state: next };
    }
    catch (error) {
        const next = { ...state, lastAttemptAt: attemptedAt, result: 'error', lastError: String(error?.message || error) };
        saveState(id, next);
        throw error;
    }
}

module.exports = {
    CLAIM_WINDOW_START,
    CLAIM_WINDOW_END,
    getStateFile,
    loadState,
    saveState,
    isDogSkillGiftClaimWindow,
    isDogSkillGiftDoneToday,
    shouldRunDogSkillGiftAuto,
    autoClaimDogSkillGifts,
};
