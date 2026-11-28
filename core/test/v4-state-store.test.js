'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { VersionedStateStore } = require('../src/v4/state-store');

test('V4 state domains carry independent revisions and completeness', () => {
    const store = new VersionedStateStore({ clock: () => 1234 });
    const first = store.update('friends', [{ gid: 1 }], { source: 'SyncAll', complete: true });
    store.update('lands', [{ id: 1 }], { source: 'push', complete: false });
    const second = store.update('friends', [{ gid: 1 }, { gid: 2 }], { source: 'friend-added' });
    assert.equal(first.domainRevision, 1);
    assert.equal(second.domainRevision, 2);
    assert.equal(store.matches('friends', 2), true);
    assert.equal(store.snapshot().domains.lands.complete, false);
    assert.equal(store.snapshot().revision, 3);
});
