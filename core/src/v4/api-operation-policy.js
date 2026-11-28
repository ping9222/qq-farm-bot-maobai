'use strict';

const crypto = require('node:crypto');

const QUEUED_ACCOUNT_MUTATIONS = new Set([
    'operateRanch',
    'clearFriendsCache',
    'importFriendRecords',
    'syncFriendsByOpenIds',
    'doFriendOp',
    'useFriendInteractionItemBatch',
    'useSelfInteractionItemBatch',
    'useFriendFarmInteractionItem',
    'agreeFriendApplication',
    'rejectFriendApplication',
    'useItem',
    'sellItems',
    'doFarmOp',
    'buyFertilizer',
    'checkAndBuyFertilizer',
    'postMsgBoardMessage',
    'setMsgBoardProfile',
    'postMsgBoardReply',
    'equipAvatarFrame',
    'equipNameplate',
    'unequipNameplate',
    'unequipAvatarFrame',
    'equipSkin',
    'lockItems',
    'unlockItems',
    'buyIllustratedSeed',
    'buyAllIllustratedSeeds',
    'claimIllustratedRewards',
    'operateCollections',
    'deployDog',
    'withdrawDog',
    'addDogFood',
    'activateDog',
    'renameDog',
    'equipDogSkin',
    'claimDogSkillGifts',
    'buyShopGoods',
    'buyMallGoods',
    'buyMysteryShopGoods',
    'abandonMysteryShop',
    'operateAutumnActivity',
    'operateMilkTeaActivity',
    'operatePetDiary',
    'selectZongxiangCamp',
    'submitZongxiangCheer',
    'claimZongxiangReward',
    'claimSolarTerm',
    'operateSolarCalendarV2',
    'claimSeasonActivityRewards',
    'claimStargazingRewards',
    'buyActivityShopGoods',
    'claimQingniangDailySeed',
    'performQingniangBrew',
    'sellQingniangBrew',
    'operateMugeActivity',
    'claimYishuHuanfuSeeds',
    'shareYishuHuanfuShop',
    'sellYishuHuanfuSweetPotato',
    'claimYishuHuanfuCommission',
    'exchangeYishuHuanfuGoods',
]);

const LOCAL_ACCOUNT_MUTATIONS = new Set([
    'clearFriendsCache',
    'importFriendRecords',
]);

const LOCAL_API_MUTATIONS = new Set([
    'setAutomation',
]);

const READ_ONLY_API_METHODS = new Set([
    'getRanchState', 'prepareRanchAction',
    'getLands', 'getFriends', 'getFriendRegistry', 'getInteractRecords',
    'getFriendLands', 'getFriendInteractionItems', 'getSelfInteractionItems',
    'getFriendApplications', 'getSeeds', 'getBag', 'getBagSeeds', 'getAnalytics',
    'getBulletinList', 'getBulletinDetail', 'getMsgBoardProfile', 'getDailyGiftOverview',
    'getSchedulers', 'getCareerInfo', 'getAvatarFrames', 'getOwnedSkins',
    'getFriendDogInfo', 'fetchFriendsDogInfo', 'getIllustratedList', 'getCollectionsSnapshot', 'getDogInfo',
    'getDogProtectLogs', 'getShopGoods', 'getDiamondBalance', 'getMonthCardOverview',
    'getMysteryShop', 'getActivityCenterOverview', 'getAutumnActivity',
    'getMilkTeaActivity', 'getPetDiary', 'getPetDiaryRecords', 'getPetDiaryFriend',
    'getZongxiangCompetitionOverview', 'getSeasonActivityOverview',
    'getActivityListOverview', 'getSolarTermsOverview', 'getSolarCalendarV2',
    'getQingniangOverview', 'getMugeActivity',
    'getYishuHuanfuActivity', 'queryYishuHuanfuShop', 'scanYishuHuanfuFriendShops',
    'queryYishuHuanfuCatalog', 'queryYishuHuanfuRecords',
]);

function isQueuedAccountMutation(method) {
    return QUEUED_ACCOUNT_MUTATIONS.has(String(method || ''));
}

function isClassifiedApiMethod(method) {
    const key = String(method || '');
    return QUEUED_ACCOUNT_MUTATIONS.has(key)
        || LOCAL_API_MUTATIONS.has(key)
        || READ_ONLY_API_METHODS.has(key);
}

function requiresLiveAccountSession(method) {
    return isQueuedAccountMutation(method) && !LOCAL_ACCOUNT_MUTATIONS.has(String(method || ''));
}

function shouldCancelQueuedBusinessCommand(item) {
    return !!item && item.state === 'queued' && item.group !== 'control';
}

function createApiOperationKey(method, args, accountId, sessionGeneration) {
    const payload = JSON.stringify(args === undefined ? [] : args);
    const digest = crypto.createHash('sha256').update(payload).digest('hex').slice(0, 24);
    return [
        String(accountId || ''),
        String(sessionGeneration || 0),
        String(method || ''),
        digest,
    ].join(':');
}

module.exports = {
    QUEUED_ACCOUNT_MUTATIONS,
    LOCAL_ACCOUNT_MUTATIONS,
    LOCAL_API_MUTATIONS,
    READ_ONLY_API_METHODS,
    isQueuedAccountMutation,
    isClassifiedApiMethod,
    requiresLiveAccountSession,
    shouldCancelQueuedBusinessCommand,
    createApiOperationKey,
};
