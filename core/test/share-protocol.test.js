'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

async function loadTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '..', 'src', 'proto', 'corepb.proto'),
        path.join(__dirname, '..', 'src', 'proto', 'sharepb.proto'),
    ], { keepCase: true });
    return {
        report: root.lookupType('gamepb.sharepb.ReportShareRequest'),
        claim: root.lookupType('gamepb.sharepb.ClaimShareRewardRequest'),
        reply: root.lookupType('gamepb.sharepb.ClaimShareRewardReply'),
    };
}

test('daily share uses the captured source and scene fields', async () => {
    const { report, claim } = await loadTypes();
    const reportBody = report.encode(report.create({ field_1: 1, field_4: 42 })).finish();
    const claimBody = claim.encode(claim.create({ field_1: true })).finish();
    assert.equal(Buffer.from(reportBody).toString('hex'), '0801202a');
    assert.equal(Buffer.from(claimBody).toString('hex'), '0801');
});

test('daily share reward items decode from field one', async () => {
    const { reply } = await loadTypes();
    const body = reply.encode(reply.create({ items: [{ id: 1001, count: 888 }] })).finish();
    const decoded = reply.decode(body);
    assert.equal(decoded.items.length, 1);
    assert.equal(Number(decoded.items[0].id), 1001);
    assert.equal(Number(decoded.items[0].count), 888);
});

