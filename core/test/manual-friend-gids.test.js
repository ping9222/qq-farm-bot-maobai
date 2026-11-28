'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-manual-gids-'));
process.env.FARM_DATA_DIR = dataDir;

const {
    getManualFriendGids,
    addManualFriendGids,
    removeManualFriendGids,
} = require('../src/services/manual-friend-gids');

test('manual GIDs persist independently from automatically discovered GIDs', () => {
    assert.deepEqual(getManualFriendGids('test'), []);
    assert.deepEqual(addManualFriendGids('test', [1216294156, 1216294156, 0]), [1216294156]);
    assert.deepEqual(getManualFriendGids('test'), [1216294156]);
    assert.deepEqual(removeManualFriendGids('test', [1216294156]), []);
});
