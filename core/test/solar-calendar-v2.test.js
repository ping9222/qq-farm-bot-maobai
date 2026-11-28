'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');
const { loadWithMocks } = require('./helpers/session-harness');

const SERVER_TIME = 1_800_000_000;

async function loadTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '..', 'src', 'proto', 'corepb.proto'),
        path.join(__dirname, '..', 'src', 'proto', 'solartermspb.proto'),
    ], { keepCase: true });
    const names = [
        'GetSolarTermsV2Request', 'GetSolarTermsV2Reply',
        'ClaimSolarTermsV2Request', 'ClaimSolarTermsV2Reply',
        'AnswerSolarTermsRequest', 'AnswerSolarTermsReply',
        'ClaimSolarSeasonRequest', 'ClaimSolarSeasonReply',
    ];
    return Object.fromEntries(names.map(name => [name, root.lookupType(`gamepb.solartermspb.${name}`)]));
}

function makeEvent(overrides = {}) {
    return {
        id: 401,
        window_status: 2,
        open_start_time: SERVER_TIME - 60,
        open_end_time: SERVER_TIME + 60,
        rewards: [{ id: 1002, count: 5 }],
        question_rewards: [{ id: 1028, count: 1 }],
        direct_claimed: false,
        quiz_claimed: false,
        quiz_wrong_today: false,
        wrong_options: [],
        ...overrides,
    };
}

function makeSeason(overrides = {}) {
    return {
        id: 4,
        event_ids: [304, 401, 402],
        lit_count: 2,
        total_count: 3,
        reward_claimable: true,
        reward_claimed: false,
        rewards: [{ id: 1001, count: 1000 }],
        ...overrides,
    };
}

function createHarness(types, overrides = {}) {
    const state = {
        server_time: SERVER_TIME,
        default_event_id: 401,
        entry_red_dot: true,
        album_red_dot: false,
        events: [makeEvent()],
        seasons: [makeSeason()],
    };
    const sent = [];
    const encode = (type, value) => type.encode(type.create(value)).finish();
    const sendMsgAsync = async (_service, method, body) => {
        sent.push({ method, body: Buffer.from(body) });
        if (method === overrides.failMethod) throw new Error('gateway timeout');
        if (method === 'GetSolarTermsV2')
            return { body: encode(types.GetSolarTermsV2Reply, state) };
        if (method === 'ClaimSolarTermsV2') {
            const request = types.ClaimSolarTermsV2Request.decode(body);
            const index = state.events.findIndex(event => Number(event.id) === Number(request.id));
            if (index < 0) throw new Error('missing event');
            state.events[index] = makeEvent({ ...state.events[index], direct_claimed: true });
            return { body: encode(types.ClaimSolarTermsV2Reply, {
                rewards: [{ id: 1002, count: 5 }],
                updated_event: state.events[index],
            }) };
        }
        if (method === 'ClaimSolarSeason') {
            const request = types.ClaimSolarSeasonRequest.decode(body);
            const index = state.seasons.findIndex(season => Number(season.id) === Number(request.id));
            if (index < 0) throw new Error('missing season');
            state.seasons[index] = makeSeason({ ...state.seasons[index], reward_claimable: false, reward_claimed: true });
            return { body: encode(types.ClaimSolarSeasonReply, {
                rewards: [{ id: 1001, count: 1000 }],
                updated_season: state.seasons[index],
            }) };
        }
        if (method === 'AnswerSolarTerms') {
            const request = types.AnswerSolarTermsRequest.decode(body);
            const index = state.events.findIndex(event => Number(event.id) === Number(request.id));
            if (index < 0) throw new Error('missing event');
            state.events[index] = makeEvent({
                ...state.events[index],
                quiz_claimed: overrides.answerCorrect === true,
                quiz_wrong_today: overrides.answerCorrect !== true,
                wrong_options: overrides.answerCorrect === true ? [] : [Number(request.option_index)],
            });
            return { body: encode(types.AnswerSolarTermsReply, {
                correct: overrides.answerCorrect === true,
                updated_event: state.events[index],
            }) };
        }
        throw new Error(`unexpected method ${method}`);
    };
    const service = loadWithMocks('services/solar-calendar-v2.js', {
        '../activity-data/solar-calendar-v2.json': overrides.catalog || require('../src/activity-data/solar-calendar-v2.json'),
        '../utils/network': { sendMsgAsync: overrides.sendMsgAsync || sendMsgAsync },
        '../utils/proto': { types },
        '../config/gameConfig': {
            getItemById: id => ({ name: `物品 ${id}` }),
            getItemImageById: () => '',
        },
        '../utils/utils': { getServerTimeSec: () => SERVER_TIME, toNum: value => Number(value) || 0, log() {} },
    });
    return { service, state, sent };
}

test('calendar V2 view derives claim state from server time and leaves quiz answer manual', async () => {
    const types = await loadTypes();
    const { service, sent } = createHarness(types);
    const result = await service.getSolarCalendar();
    const event = result.events.find(value => value.id === 401);
    assert.equal(event.canClaim, true);
    assert.equal(event.canAnswer, true);
    assert.deepEqual(Array.from(event.options), ['敬老节', '儿童节', '母亲节', '教师节']);
    assert.deepEqual(sent.map(item => item.method), ['GetSolarTermsV2']);
});

test('calendar V2 includes the latest winter-term questions and official answer metadata', async () => {
    const types = await loadTypes();
    const { service, state } = createHarness(types);
    state.events.push(makeEvent({
        id: 404,
        open_start_time: SERVER_TIME - 60,
        open_end_time: SERVER_TIME + 60,
    }));

    const result = await service.getSolarCalendar();
    const event = result.events.find(value => value.id === 404);
    assert.equal(event.name, '小雪');
    assert.equal(event.question, '小雪节气，民间常会开始忙什么？');
    assert.deepEqual(Array.from(event.options), ['下地插秧', '腌腊肉、做香肠', '采春茶', '晒谷子']);
    assert.equal(event.answerIndex, 1);
    assert.ok(event.rules.some(rule => rule.includes('小雪：11月22日')));
    assert.deepEqual(
        require('../src/activity-data/solar-calendar-v2.json').events.filter(entry => [403, 404, 405].includes(entry.id)).map(entry => entry.name),
        ['立冬', '小雪', '大雪'],
    );
});

test('calendar V2 rejects out-of-window claims and verifies the event changed after a claim', async () => {
    const types = await loadTypes();
    const { service, state, sent } = createHarness(types);
    state.events[0] = makeEvent({ window_status: 1 });
    await assert.rejects(service.operateSolarCalendar('claim', { id: 401 }), /尚未开放/);
    assert.deepEqual(sent.map(item => item.method), ['GetSolarTermsV2']);

    state.events[0] = makeEvent();
    const result = await service.operateSolarCalendar('claim', { id: 401 });
    assert.equal(result.action, 'claim');
    assert.equal(result.calendar.events[0].directClaimed, true);
    assert.deepEqual(sent.slice(-3).map(item => item.method), ['GetSolarTermsV2', 'ClaimSolarTermsV2', 'GetSolarTermsV2']);
});

test('calendar V2 automatic work claims rewards only and never submits quiz answers', async () => {
    const types = await loadTypes();
    const { service, sent } = createHarness(types);
    const changed = await service.autoClaimSolarCalendar({ claimEvents: true });
    assert.equal(changed, true);
    assert.equal(sent.some(item => item.method === 'AnswerSolarTerms'), false);
    assert.equal(sent.filter(item => item.method === 'ClaimSolarTermsV2').length, 1);
    assert.equal(sent.some(item => item.method === 'ClaimSolarSeason'), false);
});

test('calendar V2 answers a known event only when the answer automation is enabled', async () => {
    const types = await loadTypes();
    const { service, sent } = createHarness(types, { answerCorrect: true });
    const changed = await service.autoClaimSolarCalendar({ answerQuiz: true });
    assert.equal(changed, true);
    const request = types.AnswerSolarTermsRequest.decode(sent.find(item => item.method === 'AnswerSolarTerms').body);
    assert.equal(Number(request.id), 401);
    assert.equal(request.option_index, 0);
});

test('calendar V2 does not infer answer index zero from missing metadata or retry a known wrong option', async () => {
    const types = await loadTypes();
    const catalog = JSON.parse(JSON.stringify(require('../src/activity-data/solar-calendar-v2.json')));
    catalog.events.find(event => event.id === 401).answer_index = null;
    const missing = createHarness(types, { catalog });
    assert.equal(await missing.service.autoClaimSolarCalendar({ answerQuiz: true }), false);
    assert.equal(missing.sent.some(item => item.method === 'AnswerSolarTerms'), false);

    const wrong = createHarness(types);
    wrong.state.events[0] = makeEvent({ wrong_options: [0] });
    assert.equal(await wrong.service.autoClaimSolarCalendar({ answerQuiz: true }), false);
    assert.equal(wrong.sent.some(item => item.method === 'AnswerSolarTerms'), false);
});

test('calendar V2 stops after an uncertain answer request', async () => {
    const types = await loadTypes();
    const { service, sent } = createHarness(types, { failMethod: 'AnswerSolarTerms' });
    await assert.rejects(service.autoClaimSolarCalendar({ answerQuiz: true, claimSeasons: true }), /gateway timeout/);
    assert.deepEqual(sent.map(item => item.method), ['GetSolarTermsV2', 'GetSolarTermsV2', 'AnswerSolarTerms']);
});

