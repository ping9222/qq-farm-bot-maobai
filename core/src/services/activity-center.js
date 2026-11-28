'use strict';

const path = require('node:path');
const {
    readField,
    asArray,
    normalizeSolarTermsEnvelope,
} = require('./activity-protocol-adapter');
const { createActivityStateStore } = require('./activity-state-store');

/**
 * 统一活动中心快照。
 *
 * 该模块只负责把现有活动服务拼成一个账号级快照，不替换任何活动协议；
 * 每个活动单独记录成功/失败，因此一个活动接口异常不会让其它活动消失。
 * 请求按顺序执行，避免打开活动中心时同时占满账号网关队列。
 */

const SOURCES = [
    { key: 'season', label: '赛季游记与观星礼录', load: () => require('./season-activity/service').getOverview() },
    { key: 'activityList', label: '活动列表', load: () => require('./season-activity/service').getActivityListOverview() },
    { key: 'qingniang', label: '青酿换万金', load: () => require('./qingniang-activity').getOverview() },
    { key: 'zongxiang', label: '精酿大比拼', load: () => require('./zongxiang-competition/service').getOverview() },
    { key: 'mysteryShop', label: '神秘商店', load: () => require('./mystery-shop').getActiveMysteryShop() },
];

// 萌宠成长日记使用官方 ActivityService.GetGroup/Operate 协议。该服务保持
// 账号 worker 内独立实例，避免多账号之间共享活动快照或写入锁。
let petDiaryService = null;
let petDiaryMutation = Promise.resolve();
function getPetDiaryService() {
    if (petDiaryService) return petDiaryService;
    const { types } = require('../utils/proto');
    const { sendMsgAsync } = require('../utils/network');
    const { getBag, getBagItems } = require('./warehouse');
    const { getServerTimeSec, toNum } = require('../utils/utils');
    const { getItemById, getItemImageById } = require('../config/gameConfig');
    const { getResourcePath } = require('../config/runtime-paths');
    const { resolveAvatarFrameImage, resolveNameplateImage, resolveSkinImage } = require('../utils/appearance-assets');
    const appearanceDetailDir = path.join(getResourcePath('gameConfig'), 'seed_images_named', 'seed_images');
    const itemDto = (item = {}) => {
        const rawId = item.item_id ?? item.itemId ?? item.id;
        const id = String(rawId && rawId.toString ? rawId.toString() : rawId || '0');
        const numericId = Number(id) || 0;
        const metadata = numericId > 0 ? (getItemById(numericId) || {}) : {};
        const image = numericId > 0
            ? resolveAvatarFrameImage(metadata, appearanceDetailDir)
                || resolveNameplateImage(metadata, appearanceDetailDir)
                || resolveSkinImage(metadata, appearanceDetailDir)
                || getItemImageById(numericId)
                || ''
            : '';
        return { id, count: String(item.count && item.count.toString ? item.count.toString() : item.count || '0'), name: metadata.name || String(item.name || ''), image, rarity: Number(metadata.rarity) || 0 };
    };
    const textContent = (value) => {
        const text = Buffer.isBuffer(value) ? value.toString('utf8') : String(value || '');
        try {
            const parsed = JSON.parse(text);
            const tips = parsed && parsed.tips;
            if (Array.isArray(tips && tips.txt)) return { title: String(tips.title || ''), paragraphs: tips.txt.map(String) };
            return { title: '', paragraphs: [] };
        } catch { return { title: '', paragraphs: text ? [text] : [] }; }
    };
    class PetDiaryError extends Error { constructor(code, message) { super(message); this.code = code; this.name = 'ActivityBusinessError'; } }
    const businessError = (code, message) => new PetDiaryError(code, message);
    const positiveDecimal = (value, code, label) => {
        const str = typeof value === 'string' ? value : (Number.isSafeInteger(value) ? String(value) : '');
        if (!/^[1-9]\d*$/.test(str)) throw businessError(code, `${label}无效`);
        return str;
    };
    const int64String = value => value == null ? '0' : String(value && value.toString ? value.toString() : value);
    const int64Number = value => Number(int64String(value)) || 0;
    const serializeMutation = operation => {
        const result = petDiaryMutation.then(operation, operation);
        petDiaryMutation = result.then(() => undefined, () => undefined);
        return result;
    };
    const { getSolarTerms } = require('./season-activity/api');
    const getCurrentSolarTerms = async () => {
        const reply = await getSolarTerms();
        const normalized = normalizeSolarTermsEnvelope(reply);
        const serverTime = normalized.serverTime || getServerTimeSec();
        return { serverTime, activityId: normalized.activityId, status: normalized.status, terms: normalized.terms.map((term) => {
            const status = int64Number(readField(term, 'status'));
            const startTime = int64Number(readField(term, 'begin_time', 'beginTime', 'start_time', 'startTime'));
            const endTime = int64Number(readField(term, 'end_time', 'endTime'));
            const inClaimWindow = (!startTime || serverTime >= startTime) && (!endTime || serverTime <= endTime);
            return {
                id: int64String(readField(term, 'id', 'term_id', 'termId')), status, startTime, endTime,
                rewards: asArray(readField(term, 'rewards')).map(item => itemDto(item)),
                name: String(readField(term, 'name') || ''), statusCode: String(status),
                // Live status semantics: 1 = not open, 2 = claimable,
                // 3 = claimed.  The schedule is checked as a second guard so
                // a future term can never become clickable early.
                canClaim: status === 2 && inClaimWindow,
            };
        }) };
    };
    const { createPetDiaryService } = require('./activity-center/pet-diary');
    const activityStateStore = createActivityStateStore({
        accountId: process.env.FARM_ACCOUNT_ID,
    });
    petDiaryService = createPetDiaryService({ types, sendMsgAsync, getBag, getBagItems, getServerTimeSec, itemDto, int64String, int64Number, textContent, businessError, positiveDecimal, serializeMutation, getCurrentSolarTerms, activityStateStore });
    return petDiaryService;
}

let pendingSnapshot = null;

function normalizeError(error) {
    const message = error && (error.errorMessage || error.message) ? (error.errorMessage || error.message) : String(error || '未知错误');
    return message.slice(0, 300);
}

async function buildSnapshot() {
    const activities = {};
    const summary = [];
    for (const source of SOURCES) {
        try {
            const data = await source.load();
            const available = data !== null && data !== undefined;
            activities[source.key] = { ok: true, status: available ? 'available' : 'empty', data: data ?? null, error: '' };
            summary.push({ key: source.key, label: source.label, status: available ? 'available' : 'empty', error: '' });
        } catch (error) {
            const message = normalizeError(error);
            // 活动结束/不存在属于正常状态，不将整个中心标记为失败。
            const unavailable = /没有|不存在|结束|下线|未开启|不可用/.test(message);
            activities[source.key] = { ok: false, status: unavailable ? 'unavailable' : 'error', data: null, error: message };
            summary.push({ key: source.key, label: source.label, status: unavailable ? 'unavailable' : 'error', error: message });
        }
    }
    const okCount = summary.filter(item => item.status === 'available').length;
    return {
        version: 1,
        updatedAt: Date.now(),
        ok: okCount > 0 || summary.every(item => item.status === 'unavailable' || item.status === 'empty'),
        summary,
        activities,
    };
}

function getActivityCenterOverview() {
    if (pendingSnapshot) return pendingSnapshot;
    const request = buildSnapshot();
    pendingSnapshot = request;
    request.finally(() => {
        if (pendingSnapshot === request) pendingSnapshot = null;
    }).catch(() => {});
    return request;
}

module.exports = { getActivityCenterOverview };
module.exports.getPetDiary = (...args) => getPetDiaryService().getPetDiary(...args);
module.exports.operatePetDiary = (...args) => getPetDiaryService().operatePetDiary(...args);
module.exports.runPetDiaryAutomation = (...args) => getPetDiaryService().runPetDiaryAutomation(...args);
module.exports.getPetDiaryRecords = (...args) => getPetDiaryService().getPetDiaryRecords(...args);
module.exports.getPetDiaryFriend = (...args) => getPetDiaryService().getPetDiaryFriend(...args);
module.exports.getAutumnActivity = (...args) => require('./autumn-activities').getAutumnActivity(...args);
module.exports.operateAutumnActivity = (...args) => require('./autumn-activities').operateAutumnActivity(...args);
