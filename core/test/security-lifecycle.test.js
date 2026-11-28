const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { GatewayTokenProvider, createGatewayToken } = require('../src/utils/gateway-token');
const { loadProto, types } = require('../src/utils/proto');

test('ordinary gateway tokens retain the official random format', () => {
    for (let index = 0; index < 256; index += 1) {
        assert.match(createGatewayToken(), /^[A-Z0-9]{64,127}=$/i);
    }
});

test('TSDK initialization credential is consumed exactly once and cleared on disconnect', () => {
    const provider = new GatewayTokenProvider();
    const initToken = `${'A'.repeat(150)}==`;
    assert.equal(provider.stageInitToken(initToken), 152);
    assert.equal(provider.next(), initToken);
    assert.match(provider.next(), /^[A-Z0-9]{64,127}=$/i);
    provider.stageInitToken(initToken);
    provider.clear();
    assert.notEqual(provider.next(), initToken);
    assert.throws(() => provider.stageInitToken('token with spaces'), /格式无效/);
});

test('ACE response exposes the captured result field and network uses the managed lifecycle', async () => {
    await loadProto();
    const encoded = types.AntiDataReply.encode(types.AntiDataReply.create({ result: Buffer.from([1, 2, 3]) })).finish();
    assert.deepEqual(Buffer.from(types.AntiDataReply.decode(encoded).result), Buffer.from([1, 2, 3]));

    const network = fs.readFileSync(path.join(__dirname, '../src/utils/network.js'), 'utf8');
    assert.match(network, /gatewayTokens\.next\(\)/);
    assert.match(network, /gatewayTokens\.stageInitToken/);
    assert.match(network, /startAceRuntime/);
    assert.match(network, /stopAceRuntime\(true\)/);
    assert.doesNotMatch(network, /generateAntiDataPayload|sendAceMsgRaw|initialGamePackInfo/);
});
