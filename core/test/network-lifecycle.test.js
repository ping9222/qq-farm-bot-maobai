const assert = require('node:assert/strict');
const test = require('node:test');

const { cleanup, networkEvents } = require('../src/utils/network');

test('network cleanup marks the worker connection as closed', () => {
    let payload = null;
    networkEvents.once('connectionClosed', (event) => {
        payload = event;
    });

    cleanup('test disconnect');

    assert.deepEqual(payload, { reason: 'test disconnect' });
});
