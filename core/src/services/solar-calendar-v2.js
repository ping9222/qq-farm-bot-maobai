'use strict';

const catalog = require('../activity-data/solar-calendar-v2.json');
const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { getItemById, getItemImageById } = require('../config/gameConfig');
const { getServerTimeSec, toNum, log } = require('../utils/utils');

const SERVICE = 'gamepb.solartermspb.SolarTermsV2Service';
let writeTail = Promise.resolve();

function itemList(values = []) {
    return values.map(item => {
        const id = toNum(item && item.id);
        const metadata = getItemById(id) || {};
        return {
            id,
            count: toNum(item && item.count),
            name: String(metadata.name || `物品 ${id}`),
            image: getItemImageById(id) || '',
        };
    });
}

async function rpc(method, input = {}) {
    const requestType = types[`${method}Request`];
    const replyType = types[`${method}Reply`];
    if (!requestType || !replyType) throw new Error(`节令协议未加载：${method}`);
    const body = requestType.encode(requestType.create(input)).finish();
    const { body: replyBody } = await sendMsgAsync(SERVICE, method, body, 12000);
    return replyType.decode(replyBody);
}

function eventView(value, now) {
    const id = toNum(value.id);
    const metadata = (catalog.events || []).find(entry => Number(entry.id) === id) || {};
    const startTime = toNum(value.open_start_time);
    const endTime = toNum(value.open_end_time);
    const open = toNum(value.window_status) === 2 && now >= startTime && now <= endTime;
    const options = String(metadata.answer || '').split(';').filter(Boolean).map(option => option.replace(/^[A-D]\.\s*/, ''));
    const answerIndex = metadata.answer_index;
    const wrongOptions = (value.wrong_options || []).map(toNum);
    let rules = [];
    try {
        const tips = JSON.parse(metadata.help || '{}').tips;
        rules = Array.isArray(tips && tips.txt)
            ? tips.txt.map(text => String(text)
                .replaceAll('<br/>', '\n')
                .replaceAll('<br />', '\n')
                .replaceAll('<br>', '\n')
                .replaceAll('<b>', '')
                .replaceAll('</b>', '')
                .trim())
            : [];
    } catch {}
    return {
        id,
        name: String(metadata.name || `節令 ${id}`),
        description: String(metadata.description || ''),
        question: String(metadata.question || ''),
        options,
        answerIndex: metadata.question && Number.isInteger(answerIndex) && answerIndex >= 0 && answerIndex < options.length ? answerIndex : null,
        errorTips: String(metadata.error_tips || ''),
        rules,
        status: toNum(value.window_status),
        startTime,
        endTime,
        directClaimed: !!value.direct_claimed,
        quizClaimed: !!value.quiz_claimed,
        quizWrongToday: !!value.quiz_wrong_today,
        wrongOptions,
        canClaim: open && !value.direct_claimed,
        canAnswer: open && !!metadata.question && !value.quiz_claimed && !value.quiz_wrong_today,
        rewards: itemList(value.rewards),
        questionRewards: itemList(value.question_rewards),
    };
}

async function getSolarCalendar() {
    const reply = await rpc('GetSolarTermsV2');
    if (!Object.prototype.hasOwnProperty.call(reply, 'server_time')) throw new Error('节令日历 V2 回包不完整');
    const serverTime = toNum(reply.server_time) || getServerTimeSec();
    return {
        serverTime,
        defaultEventId: toNum(reply.default_event_id),
        entryRedDot: !!reply.entry_red_dot,
        albumRedDot: !!reply.album_red_dot,
        events: (reply.events || []).map(value => eventView(value, serverTime)),
        seasons: (reply.seasons || []).map(value => {
            const metadata = (catalog.seasons || []).find(entry => Number(entry.id) === toNum(value.id)) || {};
            return {
                id: toNum(value.id),
                name: String(metadata.name || `季度 ${toNum(value.id)}`),
                year: String(metadata.year || ''),
                description: String(metadata.description || ''),
                eventIds: (value.event_ids || []).map(toNum),
                litCount: toNum(value.lit_count),
                totalCount: toNum(value.total_count),
                claimed: !!value.reward_claimed,
                canClaim: !!value.reward_claimable && !value.reward_claimed && (value.rewards || []).length > 0,
                rewards: itemList(value.rewards),
            };
        }),
    };
}

async function perform(action, input = {}) {
    if (!['claim', 'answer', 'season'].includes(action)) throw new Error('节令操作无效');
    const id = Number(input.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('节令编号无效');
    const state = await getSolarCalendar();
    const params = { id };
    let method;
    if (action === 'season') {
        const season = state.seasons.find(entry => entry.id === id);
        if (!season || !season.canClaim) throw new Error('当前季度奖励不可领取');
        method = 'ClaimSolarSeason';
    } else {
        const event = state.events.find(entry => entry.id === id);
        if (!event || (action === 'claim' ? !event.canClaim : !event.canAnswer)) throw new Error('节令尚未开放或今日操作已完成');
        if (action === 'claim') {
            method = 'ClaimSolarTermsV2';
        } else {
            const optionIndex = Number(input.optionIndex);
            if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= event.options.length
                || event.wrongOptions.includes(optionIndex)) throw new Error('请选择有效且未被服务器标记为错误的答案');
            if (input.expectedQuestion !== event.question) throw new Error('题目已变化，请刷新后重新选择');
            params.option_index = optionIndex;
            method = 'AnswerSolarTerms';
        }
    }

    const reply = await rpc(method, params);
    const updated = action === 'season' ? reply.updated_season : reply.updated_event;
    if (!updated || toNum(updated.id) !== id) throw new Error('節令操作回包不完整，请刷新确认结果');
    const result = {
        id,
        action,
        correct: action === 'answer' ? !!reply.correct : undefined,
        rewards: itemList(reply.rewards),
    };
    try { result.calendar = await getSolarCalendar(); }
    catch { result.calendar = null; result.refreshRequired = true; }
    log('活动', `${action === 'answer' ? (result.correct ? '节令答题正确' : '节令答题未通过') : '节令奖励操作已确认'}: ${id}`, {
        module: 'activity', event: 'solar_calendar_v2', result: action === 'answer' && !result.correct ? 'warning' : 'success', id, action,
    });
    return result;
}

function operateSolarCalendar(action, input) {
    const operation = writeTail.then(() => perform(action, input));
    writeTail = operation.catch(() => {});
    return operation;
}

async function autoClaimSolarCalendar({ claimEvents = false, claimSeasons = false, answerQuiz = false } = {}) {
    if (!claimEvents && !claimSeasons && !answerQuiz) return false;
    let state = await getSolarCalendar();
    let changed = false;
    const claim = async (kind, limit) => {
        const ids = (kind === 'season' ? state.seasons : state.events)
            .filter(item => item.canClaim).slice(0, limit).map(item => item.id);
        for (const id of ids) {
            const current = kind === 'season'
                ? state.seasons.find(item => item.id === id)
                : state.events.find(item => item.id === id);
            if (!current || !current.canClaim) continue;
            const result = await operateSolarCalendar(kind, { id });
            if (!result.calendar) throw Object.assign(new Error('节令操作已提交，但状态刷新失败；本轮自动任务已停止'), { code: 'SOLAR_RESULT_UNKNOWN' });
            state = result.calendar;
            changed = true;
            await new Promise(resolve => setTimeout(resolve, 400));
        }
    };
    if (claimEvents) await claim('claim', 5);
    if (answerQuiz) {
        const ids = state.events
            .filter(item => item.canAnswer && Number.isInteger(item.answerIndex)
                && item.answerIndex >= 0 && item.answerIndex < item.options.length
                && !item.wrongOptions.includes(item.answerIndex))
            .map(item => item.id);
        for (const id of ids) {
            const current = state.events.find(item => item.id === id);
            if (!current?.canAnswer || !Number.isInteger(current.answerIndex)
                || current.answerIndex < 0 || current.answerIndex >= current.options.length
                || current.wrongOptions.includes(current.answerIndex)) continue;
            const result = await operateSolarCalendar('answer', {
                id,
                optionIndex: current.answerIndex,
                expectedQuestion: current.question,
            });
            if (!result.calendar) throw Object.assign(new Error('节令答题结果已提交，但状态刷新失败；本轮自动任务已停止'), { code: 'SOLAR_RESULT_UNKNOWN' });
            state = result.calendar;
            changed = true;
            if (!result.correct) throw Object.assign(new Error(`节令题库答案未通过服务器校验（${id}）；本轮自动任务已停止`), { code: 'SOLAR_ANSWER_UNVERIFIED' });
            await new Promise(resolve => setTimeout(resolve, 400));
        }
    }
    if (claimSeasons) await claim('season', 3);
    return changed;
}

module.exports = { getSolarCalendar, operateSolarCalendar, autoClaimSolarCalendar };
