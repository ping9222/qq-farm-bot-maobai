'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { runMilkTeaAutomation, selectFruits, selectCraftableFruits } = require('../src/services/milk-tea-automation');
const { normalizeMilkTeaAutomation } = require('../src/services/milk-tea-automation-config');
const store = require('../src/models/store');

function memoryDatabase() {
    const rows = new Map();
    return {
        getState: (account, domain) => rows.get(`${account}:${domain}`),
        putState(account, domain, value) {
            rows.set(`${account}:${domain}`, { value: structuredClone(value) });
            return { accepted: true };
        },
    };
}

function harness(config = {}, database = memoryDatabase()) {
    const h = {
        config: normalizeMilkTeaAutomation(config), connected: true, accountId: 'one', database,
        reads: [], writes: [], beforeWrite: null, onRead: null, refreshRequired: false, loseResponse: false,
        state: {
            active: true, startTime: 100, endTime: 300000, serverTime: 1000, settleStartTime: 290000,
            summary: { shop_open_at: 100, level: 1, can_upgrade: false }, settling: false,
            shop: { pending_rewards: [], sales_item_id: 1042, slots: [] }, balances: { 1041: 1000, 1042: 10 },
            levels: [{ level: 1, employee_slot_count: 1 }],
            work: { slips: [] }, interactions: [], fund: { unlocked: false, tiers: [] },
            fruits: [], hire: { robots: [], friends: [], wage_total: 40, min_remain_biz_sec: 600 }, goods: [],
        },
    };
    h.run = () => runMilkTeaAutomation({
        read: async (page, input) => {
            h.reads.push({ page, input });
            h.onRead?.(page);
            return structuredClone(h.state);
        },
        perform: async (action, input, hooks) => {
            h.beforeWrite?.(action);
            hooks.beforeWrite(structuredClone(h.state), {});
            h.writes.push({ action, input });
            if (action === 'claim') h.state.shop.pending_rewards = [];
            if (action === 'upgrade') { h.state.summary.level++; h.state.summary.can_upgrade = h.state.summary.level < 3; }
            if (action === 'wages') h.state.work.slips = [];
            if (action === 'interact') h.state.work.interact_done = true;
            if (action === 'fundClaim') h.state.fund.tiers.forEach(tier => { tier.state = 3; });
            if (action === 'boost') h.state.balances[1042] -= input.count;
            if (action === 'craft') h.state.fruits = h.state.fruits.filter(fruit => !input.fruits.some(value => value.uid === fruit.uid));
            if (action === 'hire') h.state.shop.slots.push({ slot_index: 0, end_at: 90000 });
            if (action === 'exchange') {
                const goods = h.state.goods.find(value => value.id === input.goodsId);
                goods.purchased += input.count;
                for (const cost of goods.costs)
                    h.state.balances[cost.id] = (h.state.balances[cost.id] || 0) - cost.count * input.count;
            }
            if (h.loseResponse) throw new Error('response lost');
            return { activity: structuredClone(h.state), refreshRequired: h.refreshRequired };
        },
        getSettings: () => h.config, canContinue: () => h.connected,
        accountId: h.accountId, database: h.database,
    });
    return h;
}

const good = (id, price = 10, purchased = 0, remaining = 100, order = 0) => ({ id, available: true, purchased, remaining, order, costs: [{ id: 1041, count: price }] });

test('retired milk-tea account settings are ignored without changing farm or ranch settings', () => {
    const before = store.getConfigSnapshot('test-milk-retired');
    store.applyConfigSnapshot({ automation: {
        milk_tea_automation: { manage: true, craft: { enabled: true }, exchange: { enabled: true } },
        autumn_happy_auto_analyze_claim: true,
    } }, { persist: false, accountId: 'test-milk-retired' });
    const after = store.getConfigSnapshot('test-milk-retired');
    assert.equal(after.automation.milk_tea_automation, undefined);
    assert.equal(after.automation.autumn_happy_auto_analyze_claim, undefined);
    assert.deepEqual(after.automation, before.automation);
});
test('disabled and disconnected automation does not issue reads', async () => {
    const h = harness();
    await h.run();
    h.config.manage = true;
    h.connected = false;
    await h.run();
    assert.equal(h.reads.length, 0);
    assert.equal(h.writes.length, 0);
});

test('management collects, upgrades, claims wages and unlocked fund rewards without paid unlocks', async () => {
    const h = harness({ manage: true });
    h.state.shop.pending_rewards = [{ count: 20 }];
    h.state.summary.can_upgrade = true;
    h.state.work.slips = [{ wage_status: 1 }];
    h.state.fund = { unlocked: true, tiers: [{ state: 2 }] };
    const result = await h.run();
    assert.deepEqual(result.errors, []);
    assert.deepEqual(h.writes.map(value => value.action), ['claim', 'upgrade', 'upgrade', 'wages', 'fundClaim']);
    await h.run();
    assert.equal(h.writes.length, 5);
    h.state.fund = { unlocked: false, tiers: [{ state: 2 }] };
    await h.run();
    assert.equal(h.writes.length, 5);
});

test('work interacts only with the configured ready choice in an active unfinished shift', async () => {
    const h = harness({ work: true, interactionType: 3 });
    h.state.work.my_shift = { shift_id: '9007199254741000', end_at: 2000, interact_count: 0, interact_limit: 1 };
    h.state.interactions = [{ interaction_id: 3, ready: true }];
    await h.run();
    assert.deepEqual(h.writes[0], { action: 'interact', input: { interactionType: 3, expectedShiftId: '9007199254741000' } });
    await h.run();
    assert.equal(h.writes.length, 1);
    h.state.work.interact_done = false;
    h.state.interactions[0].ready = false;
    await h.run();
    assert.equal(h.writes.length, 1);
    h.state.interactions[0].ready = true;
    h.state.work.my_shift.end_at = 999;
    await h.run();
    assert.equal(h.writes.length, 1);
});

test('ended and unopened activities do not write, including when their state changes before a write', async () => {
    for (const late of [false, true]) {
        for (const mutate of [state => { state.active = false; }, state => { state.summary.shop_open_at = 0; }, state => { state.endTime = 1; }]) {
            const h = harness({ manage: true });
            h.state.shop.pending_rewards = [{ count: 20 }];
            if (late) h.beforeWrite = () => mutate(h.state);
            else {
                mutate(h.state);
                if (h.state.endTime === 1) h.state.active = false;
            }
            const result = await h.run();
            assert.equal(result.stopped, true);
            assert.equal(h.writes.length, 0);
        }
    }
});

test('configuration and connection changes during a read or preflight abort the round', async () => {
    for (const stage of ['read', 'write']) {
        for (const mutate of [h => { h.connected = false; }, h => { h.config.manage = false; }]) {
            const h = harness({ manage: true });
            h.state.shop.pending_rewards = [{ count: 20 }];
            if (stage === 'read') h.onRead = () => mutate(h);
            else h.beforeWrite = () => mutate(h);
            assert.equal((await h.run()).stopped, true);
            assert.equal(h.writes.length, 0);
        }
    }
});

test('fruit selection honors whitelist, locks, mutations, reserves and whole-stack daily limits', () => {
    const fruit = (uid, id, count, extra = {}) => ({ uid, id, count, ...extra });
    const state = { fruits: [fruit('a', 1, 20), fruit('b', 1, 30), fruit('c', 1, 100), fruit('d', 2, 1), fruit('e', 1, 2, { locked: true }), fruit('f', 1, 5, { mutations: [1] })] };
    assert.deepEqual(selectFruits(state, { fruitIds: ['1'], reserve: 100 }, 40), [{ uid: 'a', count: 20 }]);
    assert.deepEqual(selectFruits(state, { fruitIds: ['1'], reserve: 100 }, 50), [{ uid: 'a', count: 20 }, { uid: 'b', count: 30 }]);
});

test('automatic crafting uses all craftable ordinary fruit without user limits or selection', () => {
    const state = {
        recipes: [{ unlocked: true, fruitId: 1 }, { unlocked: false, fruitId: 2 }],
        fruits: [
            { uid: 'a', id: 1, count: 20 }, { uid: 'b', id: 1, count: 100 },
            { uid: 'c', id: 2, count: 40 }, { uid: 'd', id: 1, count: 5, locked: true },
            { uid: 'e', id: 1, count: 5, mutations: [1] },
        ],
    };
    assert.deepEqual(selectCraftableFruits(state), [{ uid: 'a', count: 20 }, { uid: 'b', count: 100 }]);
    assert.deepEqual(selectCraftableFruits(state, ['a']), [{ uid: 'b', count: 100 }]);
});

test('automatic crafting rechecks material changes and does not repeat uncertain fruit UIDs', async () => {
    const h = harness({ craft: { enabled: true, fruitIds: [], reserve: 1000, dailyLimit: 1 } });
    h.state.recipes = [{ unlocked: true, fruitId: 1 }];
    h.state.fruits = [{ uid: 'a', id: 1, count: 20 }, { uid: 'b', id: 1, count: 100 }];
    h.beforeWrite = () => { h.state.fruits[0].locked = true; };
    assert.equal((await h.run()).errors.length, 1);
    assert.equal(h.writes.length, 0);
    h.beforeWrite = null;
    h.state.fruits[0].locked = false;
    h.loseResponse = true;
    await h.run();
    h.state.fruits.push({ uid: 'a', id: 1, count: 20 }, { uid: 'c', id: 1, count: 20 });
    h.loseResponse = false;
    await h.run();
    assert.equal(h.writes.length, 2);
    assert.deepEqual(h.writes[1].input.fruits, [{ uid: 'c', count: 20 }]);
});

test('horn budgets persist across runs and restarts, reset daily, and are scoped by account', async () => {
    const database = memoryDatabase();
    const config = { boost: { enabled: true, dailyLimit: 8, reserve: 5 } };
    const h = harness(config, database);
    await h.run();
    assert.equal(h.writes[0].input.count, 5);
    h.state.balances[1042] = 100;
    await h.run();
    assert.equal(h.writes[1].input.count, 3);
    const restarted = harness(config, database);
    await restarted.run();
    assert.equal(restarted.writes.length, 0);
    restarted.state.serverTime += 86400;
    await restarted.run();
    assert.equal(restarted.writes[0].input.count, 5);
    const other = harness(config, database);
    other.accountId = 'two';
    await other.run();
    assert.equal(other.writes[0].input.count, 5);
});

test('consumption does not proceed if ledger persistence fails', async () => {
    const h = harness({ boost: { enabled: true, dailyLimit: 1 } });
    h.database.putState = () => ({ accepted: false });
    assert.equal((await h.run()).errors.length, 1);
    assert.equal(h.writes.length, 0);
});

test('hire supports all-friend selection without a configured budget or reserve', async () => {
    const h = harness({ hire: { enabled: true, source: 'friends', friendGids: ['99'], durationId: 2, dailyBudget: 0, reserveTickets: 9999 } });
    h.state.hire.friends = [{ friend: { gid: '10' }, state: 0 }, { friend: { gid: '99' }, state: 0 }];
    await h.run();
    assert.deepEqual(h.writes[0].input, { durationId: 2, targetGid: '99', expectedCosts: [{ id: 1041, count: 40 }] });
    await h.run();
    assert.equal(h.writes.length, 1);
    h.state.shop.slots = [];
    h.state.balances[1041] = 999;
    await h.run();
    assert.equal(h.writes.length, 2);

    const all = harness({ hire: { enabled: true, source: 'all_friends', durationId: 1 } });
    all.state.hire.friends = [
        { friend: { gid: '10' }, state: 1 },
        { friend: { gid: '20' }, state: 0, rehire_available_at: 0 },
    ];
    await all.run();
    assert.equal(all.writes[0].input.targetGid, '20');
});

test('exchange fills the selected item up to its remaining limit and balance', async () => {
    const database = memoryDatabase();
    const config = { exchange: { enabled: true, dailyBudget: 1, reserveTickets: 9999, goods: [
        { id: '2', count: 2, costs: [{ id: 1041, count: 20 }] },
        { id: '1', count: 5, costs: [{ id: 1041, count: 10 }] },
        { id: '3', count: 1, costs: [{ id: 1041, count: 10 }] },
    ] } };
    const h = harness(config, database);
    h.state.goods = [good('1', 10, 3), good('2', 20), good('3', 11)];
    await h.run();
    assert.deepEqual(h.writes.map(value => [value.input.goodsId, value.input.count]), [['2', 50]]);
    await h.run();
    assert.equal(h.writes.length, 1);

    const restarted = harness(config, database);
    restarted.state.goods = [good('1', 10, 4), good('2', 20, 1), good('3', 11)];
    await restarted.run();
    assert.equal(restarted.writes.length, 0);

    restarted.state.serverTime += 86400;
    await restarted.run();
    assert.deepEqual(restarted.writes.map(value => [value.input.goodsId, value.input.count]), [['2', 50]]);

    const otherAccount = harness(config, database);
    otherAccount.accountId = 'two';
    otherAccount.state.goods = [good('1', 10), good('2', 20), good('3', 11)];
    await otherAccount.run();
    assert.deepEqual(otherAccount.writes.map(value => [value.input.goodsId, value.input.count]), [['2', 50]]);
});

test('exchange falls through priority items that are unavailable or too expensive', async () => {
    const h = harness({ exchange: { enabled: true, goods: [
        { id: '1', count: 1, costs: [{ id: 1041, count: 10 }] },
        { id: '2', count: 1, costs: [{ id: 1041, count: 5 }] },
    ] } });
    h.state.balances[1041] = 5;
    h.state.goods = [good('1', 10), good('2', 5)];
    await h.run();
    assert.deepEqual(h.writes.map(value => value.input.goodsId), ['2']);
});

test('exchange supports gold-priced goods', async () => {
    const h = harness({ exchange: { enabled: true, goods: [{ id: '10', count: 1, costs: [{ id: 1001, count: 10000 }] }] } });
    h.state.balances[1001] = 1080000;
    h.state.goods = [{ id: '10', available: true, purchased: 0, remaining: 108, order: 1, costs: [{ id: 1001, count: 10000 }] }];
    await h.run();
    assert.deepEqual(h.writes.map(value => [value.input.goodsId, value.input.count]), [['10', 108]]);
});

test('exchange automatically falls back to the current level-eligible shop item', async () => {
    const h = harness({ exchange: { enabled: true, autoByLevel: true } });
    h.state.balances[1041] = 30;
    h.state.goods = [
        { id: '1', available: false, remaining: 100, order: 1, costs: [{ id: 1041, count: 10 }] },
        { id: '2', available: true, remaining: 3, order: 2, costs: [{ id: 1041, count: 10 }] },
    ];
    await h.run();
    assert.deepEqual(h.writes.map(value => [value.input.goodsId, value.input.count]), [['2', 3]]);
});

test('level-13 gold seed is prioritized and gets its own daily redemption after other goods', async () => {
    const database = memoryDatabase();
    const h = harness({ exchange: { enabled: true, autoByLevel: true } }, database);
    h.state.goods = [good('1', 10, 0, 1, 1)];
    await h.run();
    assert.equal(h.writes[0].input.goodsId, '1');

    h.state.summary.level = 13;
    h.state.balances[1001] = 10000;
    h.state.goods.push({
        id: '1300', name: '等级 13 种子', category: 'seed', available: true,
        remaining: 1, order: 99, costs: [{ id: 1001, count: 10000 }],
        conditions: [{ target: 13, satisfied: true }], rewards: [{ id: 20529, count: 1 }],
    });
    await h.run();
    assert.deepEqual(h.writes.map(value => value.input.goodsId), ['1', '1300']);

    await h.run();
    assert.equal(h.writes.length, 2);

    h.state.serverTime += 86400;
    h.state.balances[1001] = 10000;
    await h.run();
    assert.deepEqual(h.writes.map(value => value.input.goodsId), ['1', '1300', '1300']);
});

test('level-13 gold seed does not bypass server level availability or a changed configured price', async () => {
    const h = harness({ exchange: { enabled: true, autoByLevel: true, goods: [
        { id: '1300', count: 1, costs: [{ id: 1001, count: 9000 }] },
    ] } });
    h.state.summary.level = 12;
    h.state.goods = [{
        id: '1300', name: '等级 13 种子', category: 'seed', available: false,
        remaining: 1, order: 1, costs: [{ id: 1001, count: 10000 }],
        conditions: [{ target: 13, satisfied: false }], rewards: [{ id: 20529, count: 1 }],
    }];
    await h.run();
    assert.equal(h.writes.length, 0);

    h.state.summary.level = 13;
    h.state.goods[0].available = true;
    h.state.goods[0].conditions[0].satisfied = true;
    await h.run();
    assert.equal(h.writes.length, 0);
});

test('automatic milk-ticket exchange skips gold-fruit and experience-mushroom seeds', async () => {
    const h = harness({ exchange: { enabled: true, autoByLevel: true } });
    h.state.balances[1041] = 100;
    h.state.goods = [
        { ...good('11', 10, 0, 100, 1), rewards: [{ id: 20522, count: 1 }] },
        { ...good('12', 10, 0, 100, 2), rewards: [{ id: 20523, count: 1 }] },
        { ...good('13', 10, 0, 100, 3), rewards: [{ id: 30001, count: 1 }] },
    ];
    await h.run();
    assert.deepEqual(h.writes.map(value => value.input.goodsId), ['13']);

    const selected = harness({ exchange: { enabled: true, autoByLevel: false, goods: [
        { id: '11', count: 1, costs: [{ id: 1041, count: 10 }] },
    ] } });
    selected.state.goods = [{ ...good('11'), rewards: [{ id: 20522, count: 1 }] }];
    await selected.run();
    assert.equal(selected.writes.length, 0);
});

test('exchange skips the daily attempt when the current ticket balance cannot cover one item', async () => {
    const h = harness({ exchange: { enabled: true, goods: [{ id: '1', count: 1, costs: [{ id: 1041, count: 10 }] }] } });
    h.state.balances[1041] = 9;
    h.state.goods = [good('1')];
    await h.run();
    assert.equal(h.writes.length, 0);
});

test('an uncertain exchange response cannot spend its reserved allowance on the next run', async () => {
    const database = memoryDatabase();
    const config = { exchange: { enabled: true, dailyBudget: 100, goods: [{ id: '1', count: 2, costs: [{ id: 1041, count: 10 }] }] } };
    const h = harness(config, database);
    h.state.goods = [good('1')];
    h.loseResponse = true;
    await h.run();
    const restarted = harness(config, database);
    restarted.state.goods = [good('1')];
    await restarted.run();
    assert.equal(restarted.writes.length, 0);
});

test('settling skips production and hiring but permits eligible exchange and reward collection', async () => {
    const h = harness({ manage: true, boost: { enabled: true, dailyLimit: 1 }, craft: { enabled: true, dailyLimit: 100, fruitIds: ['1'] }, hire: { enabled: true, dailyBudget: 100 } });
    h.state.settling = true;
    h.state.shop.pending_rewards = [{ count: 20 }];
    await h.run();
    assert.deepEqual(h.writes.map(value => value.action), ['claim']);
});

test('refresh failure after confirmed success stops the round without another operation', async () => {
    const h = harness({ manage: true });
    h.state.shop.pending_rewards = [{ count: 20 }];
    h.state.summary.can_upgrade = true;
    h.refreshRequired = true;
    const result = await h.run();
    assert.equal(result.actions.length, 1);
    assert.equal(result.errors.length, 1);
    assert.deepEqual(h.writes.map(value => value.action), ['claim']);
});
