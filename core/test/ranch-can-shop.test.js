'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadWithMocks } = require('./helpers/session-harness');

function harness(getRechargeInfo) {
    const itemDto = item => ({ id: Number(item.id), name: String(item.id), count: String(item.count) });
    const good = { goods_id: 1, name: '普通罐头', price: { id: 1004, count: 10 }, reward_items: [{ id: 80021, count: 1 }], is_available: true };
    const state = loadWithMocks('services/ranch/state.js', {
        './transport': { rpc: async () => ({ goods_list: [good, { ...good, goods_id: 2 }] }) },
        './model': { canMap: new Map([[80021, {}]]), itemDto, quantity: String, error: (code, message) => Object.assign(Error(message), { code }) },
        '../../utils/utils': { getServerTimeSec: () => 1794898800 },
        '../pay': { getRechargeInfo },
    });
    return state;
}

test('can shop uses the local recharge protobuf and reads diamonds once per snapshot', async () => {
    const { types, loadProto } = require('../src/utils/proto');
    await loadProto();
    let reads = 0;
    const state = harness(async () => {
        reads++;
        return types.GetRechargeInfoReply.decode(types.GetRechargeInfoReply.encode({ info: { diamond_balance: 246 } }).finish());
    });
    const shop = await state.canCatalog({});
    assert.equal(shop.goods.length, 2);
    assert.equal(shop.goods[0].price.balance, '246');
    assert.equal(shop.goods[1].price.balance, '246');
    assert.equal(reads, 1);
    await state.canCatalog({});
    assert.equal(reads, 2, 'a later read must refresh the game balance');
});

test('zero diamonds is known; absent or invalid balance remains an error and is never cached', async () => {
    for (const reply of [{}, { info: null }, { info: {} }, { info: { diamond_balance: -1 } }]) {
        const raw = {};
        await assert.rejects(harness(async () => reply).resourceBalance(raw, 1004), e => e.code === 'RANCH_BALANCE_UNKNOWN');
        assert.equal(raw.diamondBalance, undefined);
    }
    const zero = await harness(async () => ({ info: { diamond_balance: 0 } })).resourceBalance({}, 1004);
    assert.equal(zero.total, '0');
    await assert.rejects(harness(async () => { throw Error('network timeout'); }).canCatalog({}), /network timeout/);
});
