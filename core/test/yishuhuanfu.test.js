'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');
const { createYishuHuanfuService } = require('../src/services/yishuhuanfu');

const root = new protobuf.Root().loadSync(path.join(__dirname, '../src/proto/activitypb.proto'), { keepCase: true });
const typeNames = [
    'GetGroupRequest', 'YshfGetGroupReply', 'YshfClaimSeedRequest', 'YshfShopQueryRequest',
    'YshfSellRequest', 'YshfRecordRequest', 'YshfExchangeRequest', 'YshfCatalogRequest',
    'YshfShareRequest', 'YshfClaimCommissionRequest', 'YshfOperateReply',
];
const types = Object.fromEntries(typeNames.map(name => [name, root.lookupType(`gamepb.activitypb.${name}`)]));
const encode = (type, value) => Buffer.from(type.encode(type.fromObject(value)).finish());

function makeHarness(options = {}) {
    const calls = [];
    const currentState = {
        claims: { seed_claimed: options.seedClaimed === true, share_claimed: options.shared === true },
        base_price: '99',
        bonus_price: '3',
        pending_commission: options.pendingCommission || '0',
    };
    const groupBody = encode(types.YshfGetGroupReply, { group: { children: [{
        activity: {
            activity_id: '2026111708',
            begin_time: '1',
            end_time: '9999999999',
            name: Buffer.from('以薯换福'),
        },
        yishuhuanfu: currentState,
    }] } });
    let operateReply = encode(types.YshfOperateReply, {
        activity_id: '2026111708',
        operate_type: options.wrongOperation ? 92 : 93,
        yshf_sell: { count: '5', price: '102', total: '510', quota: '7995', balance: '510' },
    });
    const service = createYishuHuanfuService({
        types,
        sendMsgAsync: async (_service, method, body) => {
            calls.push({ method, body: Buffer.from(body) });
            if (method === 'GetGroup') {
                assert.equal(String(types.GetGroupRequest.decode(body).group_id), '2026111707');
                return { body: groupBody };
            }
            assert.equal(method, 'Operate');
            return { body: operateReply };
        },
        getBag: async () => ({ items: [] }),
        getBagItems: () => [{ id: '1032', count: options.potatoCount || '10' }],
        getServerTimeSec: () => 1000,
        getUserState: () => ({ gid: '1001' }),
        getAllFriends: async () => ({ game_friends: [] }),
        getItemById: id => ({ name: `item ${id}` }),
        getItemImageById: () => '',
        log: () => {},
    });
    return { service, calls, setOperateReply: value => { operateReply = value; } };
}

test('protocol decodes the Yishuhuanfu state slot and sells only the requested bag balance', async () => {
    const h = makeHarness();
    const result = await h.service.sellSweetPotatoes(null, '5');
    assert.equal(result.own, true);
    assert.equal(result.count, '5');
    assert.equal(result.income, '510');
    const operation = h.calls.find(call => call.method === 'Operate');
    assert.ok(operation);
    const request = types.YshfSellRequest.toObject(types.YshfSellRequest.decode(operation.body), { longs: String });
    assert.equal(request.activity_id, '2026111708');
    assert.equal(request.cmd, '93');
    assert.equal(request.params.count, '5');
    assert.equal(request.params.shop_gid, '1001');
});

test('an unconfirmed Yishuhuanfu write result is surfaced without retrying the sale', async () => {
    const h = makeHarness({ wrongOperation: true });
    await assert.rejects(h.service.sellSweetPotatoes(null, '5'), error => error.code === 'YSHF_RESULT_UNKNOWN');
    assert.equal(h.calls.filter(call => call.method === 'Operate').length, 1);
});

test('automatic tasks do not exchange goods or write when no server state is claimable', async () => {
    const h = makeHarness({ seedClaimed: true, shared: true, potatoCount: '0' });
    const changed = await h.service.runAutomation({
        yishu_claim_seed: true,
        yishu_share: true,
        yishu_auto_sell: true,
        yishu_claim_commission: true,
    });
    assert.equal(changed, false);
    assert.equal(h.calls.filter(call => call.method === 'Operate').length, 0);
});
