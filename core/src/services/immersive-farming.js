'use strict';

const IMMERSIVE_FARMING_LAND_IDS = Object.freeze(
    Array.from({ length: 24 }, (_, index) => index + 1),
);

const NON_MUTUAL_FRIEND_ERROR_CODE = 1005017;

function isNonMutualFriendError(error) {
    const message = String((error && error.message) || error || '');
    const match = message.match(/code=(\d+)/i);
    return !!match && Number.parseInt(match[1], 10) === NON_MUTUAL_FRIEND_ERROR_CODE;
}

function isCachedGuardDog(dogCache, gid) {
    if (!dogCache || typeof dogCache !== 'object') return false;
    const cached = dogCache[String(Number(gid) || 0)];
    return !!cached
        && cached.dogChecked === true
        && Number(cached.dogId) === 90021;
}

module.exports = {
    IMMERSIVE_FARMING_LAND_IDS,
    NON_MUTUAL_FRIEND_ERROR_CODE,
    isNonMutualFriendError,
    isCachedGuardDog,
};
