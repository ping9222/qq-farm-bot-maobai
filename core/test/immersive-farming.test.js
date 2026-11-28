'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    IMMERSIVE_FARMING_LAND_IDS,
    isNonMutualFriendError,
    isCachedGuardDog,
} = require('../src/services/immersive-farming');

test('immersive farming sends every land id from 1 through 24', () => {
    assert.deepEqual(IMMERSIVE_FARMING_LAND_IDS, Array.from({ length: 24 }, (_, index) => index + 1));
});

test('guard-dog filtering only accepts confirmed cached guard dogs', () => {
    const cache = {
        1001: { dogChecked: true, dogId: 90021 },
        1002: { dogChecked: true, dogId: 90020 },
        1003: { dogChecked: false, dogId: 90021 },
    };

    assert.equal(isCachedGuardDog(cache, 1001), true);
    assert.equal(isCachedGuardDog(cache, 1002), false);
    assert.equal(isCachedGuardDog(cache, 1003), false);
    assert.equal(isCachedGuardDog(cache, 1004), false);
});

test('fast farming modes only classify code 1005017 as a non-mutual friend', () => {
    assert.equal(isNonMutualFriendError(new Error('Farming error: code=1005017 对方还未添加您为好友')), true);
    assert.equal(isNonMutualFriendError(new Error('Farming error: code=1001057')), false);
    assert.equal(isNonMutualFriendError(new Error('请求超时')), false);
});
