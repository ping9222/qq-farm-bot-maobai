'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { loadWithMocks } = require('./helpers/session-harness');
const { loadProto, types } = require('../src/utils/proto');

async function mailbox({ verifyFails = false, batchTimesOut = false } = {}) {
    await loadProto();
    let reads = 0;
    let batches = 0;
    const singles = [];
    const mail = (id, claimed = false) => ({ id, claimed, has_reward: true });
    const service = loadWithMocks('services/email.js', {
        '../utils/network': { sendMsgAsync: async (_, method, bytes) => {
            const request = types[method + 'Request'].decode(bytes);
            let result = {};
            if (method === 'GetEmailList' && request.box_type === 1) {
                reads++;
                if (verifyFails && reads === 2) throw new Error('read timeout');
                result = { emails: reads === 1 ? [mail('one'), mail('two'), mail('gone')] : [mail('one', true), mail('two'), mail('new')] };
            } else if (method === 'BatchClaimEmail') {
                batches++;
                if (batchTimesOut) throw new Error('lost response');
            } else if (method === 'ClaimEmail') {
                singles.push(request.email_id);
            }
            return { body: types[method + 'Reply'].encode(result).finish() };
        } },
        '../utils/utils': { log() {}, toNum: Number },
        '../utils/date-utils': { getTodayKey: () => '2026-11-21' },
        '../config/gameConfig': {},
    });
    return { service, singles, batchCount: () => batches };
}

for (const batchTimesOut of [true, false]) {
    test('only mail still claimable on verification is submitted individually, batch timeout=' + batchTimesOut, async () => {
        const { service, singles, batchCount } = await mailbox({ batchTimesOut });
        const results = await Promise.all([service.checkAndClaimEmails(true), service.checkAndClaimEmails(true)]);
        assert.equal(batchCount(), 1);
        assert.deepEqual(singles, ['two']);
        assert.deepEqual(results.map(result => result.claimed), [2, 2]);
    });
}

test('unavailable verification neither submits individual claims nor marks the mailbox done', async () => {
    const { service, singles } = await mailbox({ verifyFails: true, batchTimesOut: true });
    assert.equal((await service.checkAndClaimEmails(true)).claimed, 0);
    assert.deepEqual(singles, []);
    assert.equal(service.getEmailDailyState().doneToday, false);
});
