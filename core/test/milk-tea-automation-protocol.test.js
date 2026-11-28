'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const protobuf = require('protobufjs');

const root = new protobuf.Root().loadSync(path.join(__dirname, '../src/proto/milk-tea.proto'), { keepCase: true });
const types = Object.fromEntries(['MilkTeaGetGroupReply', 'MilkTeaOperateRequest', 'MilkTeaOperateReply']
    .map(name => [name, root.lookupType(`gamepb.activitypb.${name}`)]));
types.GetGroupRequest = new protobuf.Type('GetGroupRequest').add(new protobuf.Field('group_id', 1, 'int64'));
const encode = (type, value) => type.encode(type.fromObject(value)).finish();

function harness() {
    const h = { writes: [], groupReads: 0, beforeGroup: null, config: { boost: { enabled: true, dailyLimit: 2 } }, rows: new Map(), price: 10 };
    const filename = path.join(__dirname, '../src/services/milk-tea.js');
    const localRequire = createRequire(filename);
    const overrides = {
        '../utils/proto': { types },
        '../utils/utils': { toNum: value => Number(value) || 0, getServerTimeSec: () => 1000 },
        '../config/gameConfig': { getItemById: id => ({ name: `item ${id}` }), getItemImageById: () => '' },
        './warehouse': { getBag: async () => [], getBagItems: () => [{ id: 1042, count: 10 }, { id: 1041, count: 100 }], isItemLocked: () => false },
        './pay': { getDiamondBalance: async () => 0 },
        '../models/store': { getAutomation: () => ({ milk_tea_automation: h.config }) },
        '../persistence/sqlite-state': { getStateDatabase: () => ({
            getState: (account, domain) => h.rows.get(`${account}:${domain}`),
            putState(account, domain, value) { h.rows.set(`${account}:${domain}`, { value: structuredClone(value) }); return { accepted: true }; },
        }) },
        '../utils/network': { sendMsgAsync: async (service, method, body) => {
            assert.equal(service, 'gamepb.activitypb.ActivityService');
            if (method === 'GetGroup') {
                assert.equal(String(types.GetGroupRequest.decode(body).group_id), '2026110100');
                h.beforeGroup?.(++h.groupReads);
                return { body: encode(types.MilkTeaGetGroupReply, { group: {
                    head: { activity_id: '2026110100' }, children: [
                        { head: { activity_id: '2026110101', begin_time: 100, end_time: 10000, settle_start_time: 9000 }, milk_tea: { summary: { shop_open_at: 100, level: 1 } } },
                        { head: { activity_id: '2026110102' }, shop: { goods: [{ id: 1, name: 'Reward', cost: [{ id: 1041, count: h.price }] }] } },
                    ],
                } }) };
            }
            const request = types.MilkTeaOperateRequest.toObject(types.MilkTeaOperateRequest.decode(body), { longs: String });
            const fields = { 55: 'milk_tea_get_shop', 58: 'milk_tea_get_workshop', 60: 'milk_tea_boost', 1: 'shop_buy' };
            const field = fields[request.operate_type];
            assert.ok(field, `unexpected operation ${request.operate_type}`);
            let result = {};
            if (request.operate_type === '55' || request.operate_type === 55) result = { shop: { level: 1, sales_item_id: 1042 } };
            if (Number(request.operate_type) === 60 || Number(request.operate_type) === 1) h.writes.push(request);
            return { body: encode(types.MilkTeaOperateReply, { activity_id: request.activity_id, operate_type: request.operate_type, [field]: result }) };
        } },
    };
    const context = vm.createContext({ exports: {}, Buffer, console, process: { env: { FARM_ACCOUNT_ID: 'protocol-milk' } },
        require: name => overrides[name] || localRequire(name) });
    context.module = { exports: context.exports };
    vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    h.service = context.module.exports;
    h.run = () => h.service.runMilkTeaAutomation({ canContinue: () => true });
    return h;
}

test('real milk-tea service serializes repeated automation runs and encodes the bounded horn count', async () => {
    const h = harness();
    await Promise.all([h.run(), h.run()]);
    assert.equal(h.writes.length, 1);
    assert.equal(h.writes[0].activity_id, '2026110101');
    assert.equal(h.writes[0].operate_type, '60');
    assert.equal(h.writes[0].milk_tea_boost.count, 2);
});

test('real mutation preflight prevents spending after the automation setting changes', async () => {
    const h = harness();
    h.beforeGroup = count => { if (count === 3) h.config.boost.enabled = false; };
    assert.equal((await h.run()).stopped, true);
    assert.equal(h.writes.length, 0);
    assert.equal(h.rows.size, 0);
});

test('real mutation preflight rejects a changed exchange price before reserving the budget', async () => {
    const h = harness();
    h.config = { exchange: { enabled: true, dailyBudget: 20, goods: [{ id: '1', count: 1, costs: [{ id: 1041, count: 10 }] }] } };
    h.beforeGroup = count => { if (count === 3) h.price = 11; };
    const result = await h.run();
    assert.match(result.errors[0], /费用已变化/);
    assert.equal(h.writes.length, 0);
    assert.equal(h.rows.size, 0);
});
