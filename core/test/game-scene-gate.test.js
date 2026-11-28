'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { AsyncLocalStorage } = require('node:async_hooks');
const { loadWithMocks, flush } = require('./helpers/session-harness');

test('queued ranch scene retains its automation owner during a nested friend visit', async () => {
    const gate = loadWithMocks('services/game-scene-gate.js', {});
    const lock = loadWithMocks('services/automation-lock.js', {});
    const events = [];
    let releaseRead;
    const read = gate.runSceneRpc(() => new Promise(resolve => { releaseRead = resolve; }));
    await flush();
    const ranch = lock.runExclusiveAutomationTask('ranch-routine', () => gate.runSceneTransition(async () => {
        events.push('enter-ranch');
        await lock.runExclusiveAutomationTask('ranch-friend', () => gate.runSceneTransition(async () => {
            await gate.runSceneRpc(async () => events.push('steal'));
        }));
        events.push('restore-farm');
    }));
    await flush();
    const farm = lock.runExclusiveAutomationTask('farm', async () => events.push('farm'));
    const panel = gate.runSceneRpc(async () => events.push('panel'));
    releaseRead();
    let timer;
    try {
        await Promise.race([
            Promise.all([read, ranch, farm, panel]),
            new Promise((_, reject) => { timer = setTimeout(() => reject(Error('scene queue deadlocked')), 500); }),
        ]);
    } finally { clearTimeout(timer); }
    assert.equal(events[0], 'enter-ranch');
    assert.equal(events[1], 'steal');
    assert.equal(events[2], 'restore-farm');
    assert.ok(events.includes('farm'));
    assert.ok(events.includes('panel'));
});

test('queued readers keep their own request context and release the gate on rejection', async () => {
    const gate = loadWithMocks('services/game-scene-gate.js', {});
    const requests = new AsyncLocalStorage();
    let releaseScene;
    const scene = requests.run('ranch', () => gate.runSceneTransition(() => new Promise(resolve => { releaseScene = resolve; })));
    await flush();
    const first = requests.run('panel', () => gate.runSceneRpc(async () => {
        assert.equal(requests.getStore(), 'panel');
        throw Error('read failed');
    }));
    const failed = assert.rejects(first, /read failed/);
    const second = requests.run('farm', () => gate.runSceneRpc(async () => assert.equal(requests.getStore(), 'farm')));
    releaseScene();
    await Promise.all([scene, failed, second]);
    await gate.runSceneTransition(async () => {});
});
