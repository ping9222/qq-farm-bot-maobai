'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');
const { loadWithMocks } = require('./helpers/session-harness');

async function loadTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '..', 'src', 'proto', 'corepb.proto'),
        path.join(__dirname, '..', 'src', 'proto', 'mallpb.proto'),
    ], { keepCase: true });
    return Object.fromEntries([
        'GetMallListBySlotTypeRequestOfficial', 'GetMallListBySlotTypeResponseOfficial',
        'PurchaseRequest', 'PurchaseResponseOfficial',
    ].map(name => [name, root.lookupType(`gamepb.mallpb.${name}`)]));
}

test('limited and SVIP purchases validate and refresh the matching live mall slot', async () => {
    const types = await loadTypes();
    const requestSlots = [];
    const purchases = [];
    const sendMsgAsync = async (_service, method, body) => {
        if (method === 'GetMallListBySlotType') {
            const request = types.GetMallListBySlotTypeRequestOfficial.decode(body);
            const slot = Number(request.slot_type);
            requestSlots.push({ slot, manual: request.is_manual_open === true });
            const goodsId = slot === 5 ? 1031 : slot === 4 ? 72001 : 0;
            const reply = types.GetMallListBySlotTypeResponseOfficial.create({
                goods_list: goodsId ? [{
                    goods_id: goodsId,
                    name: slot === 5 ? '限时礼包' : 'SVIP礼包',
                    reward_items: [{ id: 29003, count: 1 }],
                    price: { id: 1004, count: 25 },
                    purchase_limit: { limit_type: 1, limit_count: 2 },
                    is_available: true,
                }] : [],
            });
            return { body: types.GetMallListBySlotTypeResponseOfficial.encode(reply).finish() };
        }
        if (method === 'Purchase') {
            purchases.push(types.PurchaseRequest.decode(body));
            const reply = types.PurchaseResponseOfficial.create({ goods_id: purchases.at(-1).goods_id, success: true });
            return { body: types.PurchaseResponseOfficial.encode(reply).finish() };
        }
        throw new Error(`unexpected method ${method}`);
    };
    const mall = loadWithMocks('services/mall.js', {
        '../utils/network': { sendMsgAsync, getUserState: () => ({ gid: 42, diamond: 100 }) },
        '../utils/proto': { types },
        '../utils/utils': { toNum: value => Number(value) || 0, log() {}, sleep: async () => {} },
        '../utils/date-utils': { getTodayKey: () => '20261022' },
        './purchase-lock': { withPurchaseLock: task => task() },
        '../utils/client-profile': { getClientVersion: () => '1.15.0.2_20261001' },
    });

    await mall.purchaseMallGoods(1031, 1, 5, { id: 1004, count: 25 });
    await mall.purchaseMallGoods(72001, 1, 4, { id: 1004, count: 25 });

    assert.deepEqual(requestSlots, [
        { slot: 5, manual: false },
        { slot: 5, manual: false },
        { slot: 4, manual: true },
        { slot: 4, manual: true },
    ]);
    assert.deepEqual(purchases.map(request => [Number(request.goods_id), Number(request.count)]), [[1031, 1], [72001, 1]]);
});

