'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { FriendRegistry } = require('../src/v4/friend-registry');

test('V4 friend registry keeps every friend when guard-dog state changes', () => {
    const registry = new FriendRegistry({ clock: () => 100 });
    registry.replace([
        { gid: 1, open_id: 'a', name: 'A' },
        { gid: 2, open_id: 'b', name: 'B' },
    ], { source: 'SyncAll', complete: true });
    registry.patch(1, { hasGuardDog: true, dogId: 90021 }, { source: 'dog-cache' });
    registry.patch(2, { hasGuardDog: false, dogId: 0 }, { source: 'dog-cache' });
    const snapshot = registry.snapshot();
    assert.equal(snapshot.total, 2);
    assert.equal(snapshot.mapped, 2);
    assert.deepEqual(snapshot.guardDog, { yes: 1, no: 1, unknown: 0 });
});

test('V4 friend registry merges notifications without dropping the complete snapshot', () => {
    const registry = new FriendRegistry();
    registry.replace([{ gid: 1, open_id: 'a' }], { source: 'SyncAll', complete: true });
    registry.upsert([{ gid: 2, open_id: 'b' }], { source: 'friend-added' });
    assert.deepEqual(registry.values().map(item => item.gid), [1, 2]);
    assert.equal(registry.snapshot().complete, true);
});
