'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { ProtocolGateway, classifyLane } = require('../src/v4/protocol-gateway');

test('V4 protocol gateway keeps control, read, and write traffic in separate lanes', () => {
    assert.equal(classifyLane('Heartbeat'), 'control');
    assert.equal(classifyLane('SyncAll'), 'read');
    assert.equal(classifyLane('Farming'), 'write');
});

test('V4 protocol gateway single-flights identical SyncAll requests', async () => {
    let calls = 0;
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const gateway = new ProtocolGateway({
        sender: async () => {
            calls++;
            await gate;
            return { body: Buffer.from('ok') };
        },
    });
    const first = gateway.request('gamepb.friendpb.FriendService', 'SyncAll', Buffer.from('same'), 1000);
    const second = gateway.request('gamepb.friendpb.FriendService', 'SyncAll', Buffer.from('same'), 1000);
    release();
    const [a, b] = await Promise.all([first, second]);
    assert.equal(calls, 1);
    assert.equal(a.body.toString(), 'ok');
    assert.equal(b.body.toString(), 'ok');
    assert.equal(gateway.snapshot().endpoints[0].success, 1);
});

test('V4 protocol gateway records endpoint failures without affecting another lane', async () => {
    const gateway = new ProtocolGateway({
        sender: async (_service, method) => {
            if (method === 'GetInfo') throw new Error('request timeout');
            return { body: Buffer.alloc(0) };
        },
    });
    await assert.rejects(gateway.request('svc', 'GetInfo', Buffer.alloc(0), 1000));
    await gateway.request('svc', 'Heartbeat', Buffer.alloc(0), 1000);
    const metrics = new Map(gateway.snapshot().endpoints.map(item => [item.key, item]));
    assert.equal(metrics.get('svc.GetInfo').timeouts, 1);
    assert.equal(metrics.get('svc.Heartbeat').success, 1);
});

test('background maintenance yields while business is active and never blocks heartbeat', async () => {
    const calls = [];
    let releaseRead;
    const readGate = new Promise(resolve => { releaseRead = resolve; });
    const gateway = new ProtocolGateway({
        sender: async (_service, method) => {
            calls.push(method);
            if (method === 'GetInfo') await readGate;
            return { body: Buffer.alloc(0) };
        },
    });

    const read = gateway.request('svc', 'GetInfo', Buffer.alloc(0), 1000);
    const background = gateway.request('svc', 'FetchPets', Buffer.alloc(0), 1000, {
        lane: 'background',
        backgroundWaitMs: 2000,
    });
    await gateway.request('svc', 'Heartbeat', Buffer.alloc(0), 1000);
    assert.deepEqual(calls, ['GetInfo', 'Heartbeat']);
    releaseRead();
    await Promise.all([read, background]);
    assert.deepEqual(calls, ['GetInfo', 'Heartbeat', 'FetchPets']);
});

test('V4 protocol gateway shares idempotent write results for repeated submissions', async () => {
    let calls = 0;
    const gateway = new ProtocolGateway({
        sender: async () => ({ body: Buffer.from(String(++calls)) }),
    });
    const first = await gateway.request('svc', 'Purchase', Buffer.from('same'), 1000, {
        idempotencyKey: 'account-1:purchase-42',
    });
    const second = await gateway.request('svc', 'Purchase', Buffer.from('same'), 1000, {
        idempotencyKey: 'account-1:purchase-42',
    });
    assert.equal(calls, 1);
    assert.equal(first.body.toString(), '1');
    assert.equal(second.body.toString(), '1');
});

test('V4 protocol gateway opens an endpoint circuit after repeated failures', async () => {
    let calls = 0;
    const gateway = new ProtocolGateway({
        sender: async () => {
            calls++;
            throw new Error('request timeout');
        },
    });
    for (let i = 0; i < 5; i++) await assert.rejects(gateway.request('svc', 'SlowRead', Buffer.alloc(0), 1000));
    await assert.rejects(gateway.request('svc', 'SlowRead', Buffer.alloc(0), 1000), error => error.code === 'CIRCUIT_OPEN');
    assert.equal(calls, 5);
    assert.equal(gateway.snapshot().circuits[0].open, true);
});

test('V4 protocol gateway ignores session and friend business rejects for circuit health', async () => {
    const failures = [
        Object.assign(new Error('连接已更换: Enter'), { code: 'SESSION_CHANGED' }),
        new Error('请求已中断: ws_close'),
        new Error('连接或登录会话未就绪: Enter'),
        new Error('RPC failed: code=1005017 非互加好友'),
        new Error('RPC failed: code=1002003 禁止进入'),
    ];
    for (const failure of failures) {
        const gateway = new ProtocolGateway({
            sender: async () => { throw failure; },
        });
        for (let i = 0; i < 5; i++) {
            await assert.rejects(gateway.request('gamepb.visitpb.VisitService', 'Enter', Buffer.alloc(0), 1000));
        }
        assert.equal(
            gateway.snapshot().circuits.some(item => item.endpoint === 'gamepb.visitpb.VisitService.Enter'),
            false,
            failure.message,
        );
    }
});

test('V4 protocol gateway does not circuit-break on server parameter validation errors', async () => {
    let calls = 0;
    const gateway = new ProtocolGateway({
        sender: async () => {
            calls++;
            throw Object.assign(new Error('RPC failed: code=1000020 请求参数错误'), { code: 1000020 });
        },
    });

    for (let i = 0; i < 8; i++) {
        await assert.rejects(gateway.request('gamepb.friendpb.FriendService', 'SyncAll', Buffer.from(String(i)), 1000));
    }

    assert.equal(calls, 8);
    const circuit = gateway.snapshot().circuits.find(item => item.endpoint === 'gamepb.friendpb.FriendService.SyncAll');
    assert.equal(circuit.failures, 0);
    assert.equal(circuit.open, false);
});

test('V4 protocol gateway uses 1, 3, 5, and 10 second circuit cooldowns', async () => {
    let now = 0;
    const gateway = new ProtocolGateway({
        clock: () => now,
        sender: async () => { throw new Error('request timeout'); },
    });
    const request = () => gateway.request('svc', 'SlowRead', Buffer.alloc(0), 1000);
    for (let i = 0; i < 5; i++) await assert.rejects(request);
    assert.equal(gateway.snapshot().circuits[0].openedUntil, 1000);

    now = 1000;
    await assert.rejects(request);
    assert.equal(gateway.snapshot().circuits[0].openedUntil, 4000);
    now = 4000;
    await assert.rejects(request);
    assert.equal(gateway.snapshot().circuits[0].openedUntil, 9000);
    now = 9000;
    await assert.rejects(request);
    assert.equal(gateway.snapshot().circuits[0].openedUntil, 19000);
});

test('V4 protocol gateway does not globally back off friend Enter failures', async () => {
    let calls = 0;
    const gateway = new ProtocolGateway({
        sender: async () => {
            calls++;
            throw new Error('request timeout');
        },
    });
    const request = () => gateway.request(
        'gamepb.visitpb.VisitService',
        'Enter',
        Buffer.alloc(0),
        1000,
    );
    for (let i = 0; i < 8; i++) await assert.rejects(request);
    assert.equal(calls, 8);
    assert.equal(gateway.snapshot().circuits.some(item => item.endpoint.endsWith('.Enter')), false);
});

test('Harvest pressure responses do not open the Harvest circuit', async () => {
    let calls = 0;
    const gateway = new ProtocolGateway({
        sender: async () => {
            calls++;
            throw new Error('gamepb.plantpb.PlantService.Harvest 错误: code=1020014 请求处理中');
        },
    });
    const request = () => gateway.request(
        'gamepb.plantpb.PlantService',
        'Harvest',
        Buffer.alloc(0),
        1000,
    );
    for (let i = 0; i < 8; i++) await assert.rejects(request);
    assert.equal(calls, 8);
    const harvestCircuit = gateway.snapshot().circuits.find(item => item.endpoint.endsWith('.Harvest'));
    assert.equal(harvestCircuit?.open, false);
    assert.equal(harvestCircuit?.failures, 0);
});

test('Harvest pressure probe releases its lock and closes the circuit', async () => {
    let now = 0;
    let calls = 0;
    let releaseProbe;
    let probeStarted;
    const started = new Promise(resolve => { probeStarted = resolve; });
    const gateway = new ProtocolGateway({
        clock: () => now,
        sender: async () => {
            calls++;
            if (calls <= 5) throw new Error('request timeout');
            if (calls === 6) {
                probeStarted();
                await new Promise(resolve => { releaseProbe = resolve; });
            }
            throw new Error('gamepb.plantpb.PlantService.Harvest 错误: code=1020014 请求处理中');
        },
    });
    const request = () => gateway.request(
        'gamepb.plantpb.PlantService',
        'Harvest',
        Buffer.alloc(0),
        1000,
    );

    for (let i = 0; i < 5; i++) await assert.rejects(request());
    now = 1000;
    const probe = request();
    await started;
    await assert.rejects(request(), error => error.code === 'CIRCUIT_OPEN');
    releaseProbe();
    await assert.rejects(probe, /code=1020014/);

    const circuit = gateway.snapshot().circuits.find(item => item.endpoint.endsWith('.Harvest'));
    assert.equal(circuit?.probeInFlight, false);
    assert.equal(circuit?.openedUntil, 0);
    assert.equal(circuit?.failures, 0);

    await assert.rejects(request(), /code=1020014/);
    assert.equal(calls, 7);
});
