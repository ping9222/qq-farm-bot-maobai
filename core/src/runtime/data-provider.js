const { findAccountByRef, normalizeAccountRef, resolveAccountId: resolveAccountIdByList } = require('../services/account-resolver');
const { getSchedulerRegistrySnapshot } = require('../services/scheduler');

const ACCOUNT_LOG_CATEGORY_LIMIT = 100;
const ACCOUNT_LOG_LIMIT = ACCOUNT_LOG_CATEGORY_LIMIT * 3;

function createDataProvider(options) {
    const {
        workers,
        globalLogs,
        accountLogs,
        store,
        getAccounts,
        callWorkerApi,
        requestSync,
        buildDefaultStatus,
        normalizeStatusForPanel,
        filterLogs,
        addAccountLog,
        nextConfigRevision,
        broadcastConfigToWorkers,
        startWorker,
        stopWorker,
        restartWorker,
        clearPersistedLogs,
        getPersistedLogs,
        getPersistedStatus,
    } = options;

    function getStoredAccountsList() {
        const data = getAccounts();
        return Array.isArray(data.accounts) ? data.accounts : [];
    }

    function resolveAccountRefId(accountRef) {
        const raw = normalizeAccountRef(accountRef);
        if (!raw) return '';
        const resolved = resolveAccountIdByList(getStoredAccountsList(), raw);
        return resolved || raw;
    }

    function findAccountByAnyRef(accountRef) {
        return findAccountByRef(getStoredAccountsList(), accountRef);
    }

    return {
        resolveAccountId: (accountRef) => resolveAccountRefId(accountRef),

        // 获取指定账号的状态 (如果 accountId 为空，返回概览?)
        getStatus: (accountRef) => {
            const accountId = resolveAccountRefId(accountRef);
            if (!accountId) return buildDefaultStatus('');
            const w = workers[accountId];
            if (!w || !w.status) {
                const persisted = typeof getPersistedStatus === 'function' ? getPersistedStatus(accountId) : null;
                return persisted ? { ...buildDefaultStatus(accountId), ...persisted } : buildDefaultStatus(accountId);
            }
            return {
                ...buildDefaultStatus(accountId),
                ...normalizeStatusForPanel(w.status, accountId, w.name),
                wsError: w.wsError || null,
            };
        },

        getLogs: (accountRef, optionsOrLimit) => {
            const opts = (typeof optionsOrLimit === 'object' && optionsOrLimit) ? optionsOrLimit : { limit: optionsOrLimit };
            const max = Math.max(1, Math.min(1000, Number(opts.limit) || 100));
            const rawRef = normalizeAccountRef(accountRef);
            const accountId = resolveAccountRefId(accountRef);
            // 如果没有指定账号或指定为 'all'，返回所有日志
            if (!rawRef || rawRef === 'all') {
                return filterLogs(globalLogs, opts).slice(-max);
            }
            if (!accountId) return [];
            const accId = String(accountId || '');
            const byKey = new Map();
            const stored = typeof getPersistedLogs === 'function' ? getPersistedLogs(accId, ACCOUNT_LOG_LIMIT) : [];
            const current = workers[accId] && Array.isArray(workers[accId].logs) ? workers[accId].logs : [];
            const accountEntries = [...(Array.isArray(stored) ? stored : []), ...current,
                ...globalLogs.filter(l => String(l.accountId || '') === accId)];
            const recentByCategory = new Map();
            const categoryOf = (entry) => {
                const moduleName = String(entry.meta?.module || entry.module || '');
                if (moduleName === 'ranch' || String(entry.tag || '') === '牧场') return 'ranch';
                if (moduleName === 'farm' || String(entry.tag || '') === '农场') return 'farm';
                return 'other';
            };
            for (const entry of accountEntries) {
                const key = entry.id !== undefined && entry.id !== null
                    ? `id:${entry.id}`
                    : `${entry.ts || entry.time}|${entry.msg || ''}|${entry.tag || ''}`;
                byKey.set(key, entry);
            }
            const uniqueEntries = [...byKey.values()].sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0));
            byKey.clear();
            for (const entry of uniqueEntries) {
                const category = categoryOf(entry);
                const entries = recentByCategory.get(category) || [];
                entries.push(entry);
                if (entries.length > ACCOUNT_LOG_CATEGORY_LIMIT) entries.shift();
                recentByCategory.set(category, entries);
            }
            for (const entry of [...recentByCategory.values()].flat()) {
                const key = entry.id !== undefined && entry.id !== null
                    ? `id:${entry.id}`
                    : `${entry.ts || entry.time}|${entry.msg || ''}|${entry.tag || ''}`;
                byKey.set(key, entry);
            }
            const accountLogs = [...byKey.values()].sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0));
            return filterLogs(accountLogs, opts).slice(-max);
        },

        getAccountLogs: (limit) => accountLogs.slice(-limit).reverse(),
        addAccountLog: (action, msg, accountId, accountName, extra) => addAccountLog(action, msg, accountId, accountName, extra),

        clearLogs: (accountRef, options = {}) => {
            const rawRef = normalizeAccountRef(accountRef);
            const accountId = resolveAccountRefId(accountRef);
            const moduleName = String(options.module || '');
            if (moduleName && (!accountId || rawRef === 'all')) return { cleared: 0 };
            
            if (!rawRef || rawRef === 'all') {
                globalLogs.length = 0;
                if (typeof clearPersistedLogs === 'function') clearPersistedLogs('');
                return { cleared: 'all' };
            }
            
            if (!accountId) return { cleared: 0 };
            
            const accId = String(accountId || '');
            const before = globalLogs.length;
            for (let i = globalLogs.length - 1; i >= 0; i--) {
                const entry = globalLogs[i];
                const matchesModule = !moduleName || String(entry.meta?.module || entry.module || '') === moduleName
                    || moduleName === 'ranch' && entry.tag === '牧场';
                if (String(entry.accountId || '') === accId && matchesModule) {
                    globalLogs.splice(i, 1);
                }
            }
            const after = globalLogs.length;
            if (typeof clearPersistedLogs === 'function') clearPersistedLogs(accId, moduleName);
            return { cleared: before - after, accountId };
        },

        // 透传方法
        requestSync: (accountRef) => requestSync ? requestSync(resolveAccountRefId(accountRef)) : Promise.resolve(false),
        getLands: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getLands'),
        getFriendInteractionItems: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getFriendInteractionItems'),
        getSelfInteractionItems: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getSelfInteractionItems'),
        useFriendInteractionItemBatch: (accountRef, gid, itemId, landIds) => callWorkerApi(resolveAccountRefId(accountRef), 'useFriendInteractionItemBatch', gid, itemId, landIds),
        useSelfInteractionItemBatch: (accountRef, itemId, landIds) => callWorkerApi(resolveAccountRefId(accountRef), 'useSelfInteractionItemBatch', itemId, landIds),
        useFriendFarmInteractionItem: (accountRef, gid, itemId) => callWorkerApi(resolveAccountRefId(accountRef), 'useFriendFarmInteractionItem', gid, itemId),
        getFriends: (accountRef, forceSync = false, withStatus = false) => callWorkerApi(resolveAccountRefId(accountRef), 'getFriends', forceSync, withStatus),
        getFriendRegistry: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getFriendRegistry'),
        clearFriendsCache: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'clearFriendsCache'),
        importFriendRecords: (accountRef, records) => callWorkerApi(resolveAccountRefId(accountRef), 'importFriendRecords', records),
        syncFriendsByOpenIds: (accountRef, openIds, options = {}) => callWorkerApi(resolveAccountRefId(accountRef), 'syncFriendsByOpenIds', openIds, options),
        getInteractRecords: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getInteractRecords'),
        getFriendLands: (accountRef, gid) => callWorkerApi(resolveAccountRefId(accountRef), 'getFriendLands', gid),
        doFriendOp: (accountRef, gid, opType) => callWorkerApi(resolveAccountRefId(accountRef), 'doFriendOp', gid, opType),
        getFriendApplications: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getFriendApplications'),
        agreeFriendApplication: (accountRef, gid) => callWorkerApi(resolveAccountRefId(accountRef), 'agreeFriendApplication', gid),
        rejectFriendApplication: (accountRef, gid) => callWorkerApi(resolveAccountRefId(accountRef), 'rejectFriendApplication', gid),
        getRanchState: (accountRef, ...args) => callWorkerApi(resolveAccountRefId(accountRef), 'getRanchState', ...args),
        prepareRanchAction: (accountRef, ...args) => callWorkerApi(resolveAccountRefId(accountRef), 'prepareRanchAction', ...args),
        operateRanch: (accountRef, ...args) => callWorkerApi(resolveAccountRefId(accountRef), 'operateRanch', ...args),
        getBag: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getBag'),
        lockItems: (accountRef, uids) => callWorkerApi(resolveAccountRefId(accountRef), 'lockItems', uids),
        unlockItems: (accountRef, uids) => callWorkerApi(resolveAccountRefId(accountRef), 'unlockItems', uids),
        getBagSeeds: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getBagSeeds'),
        useItem: (accountRef, itemId, count) => callWorkerApi(resolveAccountRefId(accountRef), 'useItem', itemId, count),
        sellItems: (accountRef, items) => callWorkerApi(resolveAccountRefId(accountRef), 'sellItems', items),
        getDailyGifts: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getDailyGiftOverview'),
        getSeeds: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getSeeds'),
        getCareerInfo: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getCareerInfo'),
        getAvatarFrames: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getAvatarFrames'),
        equipNameplate: (accountRef, nameplateId) => callWorkerApi(resolveAccountRefId(accountRef), 'equipNameplate', nameplateId),
        unequipNameplate: (accountRef, nameplateId) => callWorkerApi(resolveAccountRefId(accountRef), 'unequipNameplate', nameplateId),
        getOwnedSkins: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getOwnedSkins'),
        getIllustratedList: (accountRef, refresh) => callWorkerApi(resolveAccountRefId(accountRef), 'getIllustratedList', refresh),
        getCollectionsSnapshot: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getCollectionsSnapshot'),
        operateCollections: (accountRef, action, input) => callWorkerApi(resolveAccountRefId(accountRef), 'operateCollections', action, input),
        getBulletinList: (accountRef, count = 0, pageSize = 6) => callWorkerApi(resolveAccountRefId(accountRef), 'getBulletinList', count, pageSize),
        getBulletinDetail: (accountRef, bulletinId) => callWorkerApi(resolveAccountRefId(accountRef), 'getBulletinDetail', bulletinId),
        getMsgBoardProfile: (accountRef, gid = 0) => callWorkerApi(resolveAccountRefId(accountRef), 'getMsgBoardProfile', gid),
        postMsgBoardMessage: (accountRef, content, gid = 0) => callWorkerApi(resolveAccountRefId(accountRef), 'postMsgBoardMessage', content, gid),
        setMsgBoardProfile: (accountRef, content, gid = 0) => callWorkerApi(resolveAccountRefId(accountRef), 'setMsgBoardProfile', content, gid),
        postMsgBoardReply: (accountRef, messageId, content, replyId = '', gid = 0) => callWorkerApi(resolveAccountRefId(accountRef), 'postMsgBoardReply', messageId, content, replyId, gid),
        getFriendDogInfo: (accountRef, gid) => callWorkerApi(resolveAccountRefId(accountRef), 'getFriendDogInfo', gid),
        buyIllustratedSeed: (accountRef, goodsId, price) => callWorkerApi(resolveAccountRefId(accountRef), 'buyIllustratedSeed', goodsId, price),
        buyAllIllustratedSeeds: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'buyAllIllustratedSeeds'),
        claimIllustratedRewards: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'claimIllustratedRewards'),
        equipSkin: (accountRef, skinId, slot) => callWorkerApi(resolveAccountRefId(accountRef), 'equipSkin', skinId, slot),
        getDogInfo: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getDogInfo'),
        activateDog: (accountRef, dogId) => callWorkerApi(resolveAccountRefId(accountRef), 'activateDog', dogId),
        renameDog: (accountRef, dogId, customName) => callWorkerApi(resolveAccountRefId(accountRef), 'renameDog', dogId, customName),
        equipDogSkin: (accountRef, dogId, skinId) => callWorkerApi(resolveAccountRefId(accountRef), 'equipDogSkin', dogId, skinId),
        deployDog: (accountRef, dogId) => callWorkerApi(resolveAccountRefId(accountRef), 'deployDog', dogId),
        withdrawDog: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'withdrawDog'),
        addDogFood: (accountRef, foodId, count) => callWorkerApi(resolveAccountRefId(accountRef), 'addDogFood', foodId, count),
        getDogProtectLogs: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getDogProtectLogs'),
        claimDogSkillGifts: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'claimDogSkillGifts'),
        fetchFriendsDogInfo: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'fetchFriendsDogInfo'),
        getShopGoods: (accountRef, type) => callWorkerApi(resolveAccountRefId(accountRef), 'getShopGoods', type),
        getDiamondBalance: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getDiamondBalance'),
        getMonthCardOverview: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getMonthCardOverview'),
        buyShopGoods: (accountRef, goodsId, count) => callWorkerApi(resolveAccountRefId(accountRef), 'buyShopGoods', goodsId, count),
        buyMallGoods: (accountRef, goodsId, count, expectedPrice, slotType) => callWorkerApi(resolveAccountRefId(accountRef), 'buyMallGoods', goodsId, count, expectedPrice || null, Number(slotType) || 0),

        // 神秘商人
        getMysteryShop: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getMysteryShop'),
        buyMysteryShopGoods: (accountRef, npcId) => callWorkerApi(resolveAccountRefId(accountRef), 'buyMysteryShopGoods', npcId),
        abandonMysteryShop: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'abandonMysteryShop'),
        callWorkerApi: (accountRef, action, ...args) => callWorkerApi(resolveAccountRefId(accountRef), action, ...args),

        // 粽香大比拼
        getZongxiangCompetitionOverview: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getZongxiangCompetitionOverview'),
        selectZongxiangCamp: (accountRef, campId) => callWorkerApi(resolveAccountRefId(accountRef), 'selectZongxiangCamp', campId),
        submitZongxiangCheer: (accountRef, expectedLeafCount) => callWorkerApi(resolveAccountRefId(accountRef), 'submitZongxiangCheer', expectedLeafCount),
        claimZongxiangReward: (accountRef, tierIndex) => callWorkerApi(resolveAccountRefId(accountRef), 'claimZongxiangReward', tierIndex),

        // 当前赛季活动
        getActivityCenterOverview: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getActivityCenterOverview'),
        getYishuHuanfuActivity: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getYishuHuanfuActivity'),
        queryYishuHuanfuShop: (accountRef, friendGid) => callWorkerApi(resolveAccountRefId(accountRef), 'queryYishuHuanfuShop', friendGid),
        scanYishuHuanfuFriendShops: (accountRef, options) => callWorkerApi(resolveAccountRefId(accountRef), 'scanYishuHuanfuFriendShops', options || {}),
        queryYishuHuanfuCatalog: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'queryYishuHuanfuCatalog'),
        queryYishuHuanfuRecords: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'queryYishuHuanfuRecords'),
        claimYishuHuanfuSeeds: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'claimYishuHuanfuSeeds'),
        shareYishuHuanfuShop: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'shareYishuHuanfuShop'),
        sellYishuHuanfuSweetPotato: (accountRef, friendGid, count) => callWorkerApi(resolveAccountRefId(accountRef), 'sellYishuHuanfuSweetPotato', friendGid, count),
        claimYishuHuanfuCommission: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'claimYishuHuanfuCommission'),
        exchangeYishuHuanfuGoods: (accountRef, index, count) => callWorkerApi(resolveAccountRefId(accountRef), 'exchangeYishuHuanfuGoods', index, count),
        getAutumnActivity: (accountRef, key) => callWorkerApi(resolveAccountRefId(accountRef), 'getAutumnActivity', key),
        operateAutumnActivity: (accountRef, key, action, input) => callWorkerApi(resolveAccountRefId(accountRef), 'operateAutumnActivity', key, action, input || {}),
        getMugeActivity: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getMugeActivity'),
        operateMugeActivity: (accountRef, action, input = {}) => callWorkerApi(resolveAccountRefId(accountRef), 'operateMugeActivity', action, input || {}),
        getSeasonActivityOverview: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getSeasonActivityOverview'),
        getActivityListOverview: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getActivityListOverview'),
        getSolarTermsOverview: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getSolarTermsOverview'),
        claimSolarTerm: (accountRef, termId) => callWorkerApi(resolveAccountRefId(accountRef), 'claimSolarTerm', termId),
        getSolarCalendarV2: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getSolarCalendarV2'),
        operateSolarCalendarV2: (accountRef, action, input = {}) => callWorkerApi(resolveAccountRefId(accountRef), 'operateSolarCalendarV2', action, input || {}),
        getPetDiary: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getPetDiary'),
        operatePetDiary: (accountRef, action, params = {}) => callWorkerApi(resolveAccountRefId(accountRef), 'operatePetDiary', action, params),
        getPetDiaryRecords: (accountRef, kind) => callWorkerApi(resolveAccountRefId(accountRef), 'getPetDiaryRecords', kind),
        getPetDiaryFriend: (accountRef, gid) => callWorkerApi(resolveAccountRefId(accountRef), 'getPetDiaryFriend', gid),
        claimSeasonActivityRewards: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'claimSeasonActivityRewards'),
        claimStargazingRewards: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'claimStargazingRewards'),
        buyActivityShopGoods: (accountRef, goodsId, count, expectedUnitCost) =>
            callWorkerApi(resolveAccountRefId(accountRef), 'buyActivityShopGoods', goodsId, count, expectedUnitCost),

        // 青酿换万金
        getQingniangOverview: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'getQingniangOverview'),
        claimQingniangDailySeed: (accountRef) => callWorkerApi(resolveAccountRefId(accountRef), 'claimQingniangDailySeed'),
        performQingniangBrew: (accountRef, options) => callWorkerApi(resolveAccountRefId(accountRef), 'performQingniangBrew', options),
        sellQingniangBrew: (accountRef, options) => callWorkerApi(resolveAccountRefId(accountRef), 'sellQingniangBrew', options),

        setAutomation: async (accountRef, key, value) => {
            const accountId = resolveAccountRefId(accountRef);
            if (!accountId) {
                throw new Error('Missing x-account-id');
            }
            store.setAutomation(key, value, accountId);
            const rev = nextConfigRevision();
            broadcastConfigToWorkers(accountId);
            return { automation: store.getAutomation(accountId), configRevision: rev };
        },

        doFarmOp: (accountRef, opType, landIds) => callWorkerApi(resolveAccountRefId(accountRef), 'doFarmOp', opType, landIds),
        doAnalytics: (accountRef, sortBy) => callWorkerApi(resolveAccountRefId(accountRef), 'getAnalytics', sortBy),
        buyFertilizer: (accountRef, type, count) => callWorkerApi(resolveAccountRefId(accountRef), 'buyFertilizer', type, count),
        checkAndBuyFertilizer: (accountRef, options) => callWorkerApi(resolveAccountRefId(accountRef), 'checkAndBuyFertilizer', options),
        saveSettings: async (accountRef, payload) => {
            const accountId = resolveAccountRefId(accountRef);
            if (!accountId) {
                throw new Error('Missing x-account-id');
            }
            const body = (payload && typeof payload === 'object') ? payload : {};
            const plantingStrategy = (body.plantingStrategy !== undefined) ? body.plantingStrategy : body.strategy;
            const preferredSeedId = (body.preferredSeedId !== undefined) ? body.preferredSeedId : body.seedId;
            const snapshot = {
                automation: body.automation,
                plantingStrategy,
                bagPriorityLandTypes: body.bagPriorityLandTypes,
                landTypeFallbackStrategy: body.landTypeFallbackStrategy,
                landTypeSeedConfig: body.landTypeSeedConfig,
                preferredSeedId,
                intervals: body.intervals,
                friendQuietHours: body.friendQuietHours,
                fastFarming: body.fastFarming,
                idleEntertainment: body.idleEntertainment,
                scheduledBad: body.scheduledBad,
                friendAutomationSchedule: body.friendAutomationSchedule,
                petSchedule: body.petSchedule,
                operationDelayEnabled: body.operationDelayEnabled,
                plantDelayMs: body.plantDelayMs,
                fertilizeDelayMs: body.fertilizeDelayMs,
                harvestDelayMs: body.harvestDelayMs,
                stealDelayMs: body.stealDelayMs,
                instantHarvest: body.instantHarvest,
                fertilizerBuyOrganicCount: body.fertilizerBuyOrganicCount,
                fertilizerBuyOrganicThresholdHours: body.fertilizerBuyOrganicThresholdHours,
                fertilizerBuyNormalCount: body.fertilizerBuyNormalCount,
                fertilizerBuyNormalThresholdHours: body.fertilizerBuyNormalThresholdHours,
                fertilizerBuyCheckIntervalMinutes: body.fertilizerBuyCheckIntervalMinutes,
                bagSeedPriority: body.bagSeedPriority,
                bagSeedSeparateByLand: body.bagSeedSeparateByLand,
                bagSeedPriorityByLand: body.bagSeedPriorityByLand,
                bagSeedFallbackStrategy: body.bagSeedFallbackStrategy,
            };
            store.applyConfigSnapshot(snapshot, { accountId });
            const rev = nextConfigRevision();
            broadcastConfigToWorkers(accountId);
            return {
                automation: store.getAutomation(accountId),
                strategy: store.getPlantingStrategy(accountId),
                bagPriorityLandTypes: store.getBagPriorityLandTypes(accountId),
                landTypeFallbackStrategy: store.getLandTypeFallbackStrategy(accountId),
                landTypeSeedConfig: store.getLandTypeSeedConfig(accountId),
                preferredSeed: store.getPreferredSeed(accountId),
                intervals: store.getIntervals(accountId),
                friendQuietHours: store.getFriendQuietHours(accountId),
                fastFarming: store.getConfigSnapshot(accountId).fastFarming,
                idleEntertainment: store.getConfigSnapshot(accountId).idleEntertainment,
                scheduledBad: store.getConfigSnapshot(accountId).scheduledBad,
                friendAutomationSchedule: store.getConfigSnapshot(accountId).friendAutomationSchedule,
                petSchedule: store.getConfigSnapshot(accountId).petSchedule,
                operationDelayEnabled: store.getOperationDelayEnabled(accountId),
                plantDelayMs: store.getConfigSnapshot(accountId).plantDelayMs,
                fertilizeDelayMs: store.getConfigSnapshot(accountId).fertilizeDelayMs,
                harvestDelayMs: store.getConfigSnapshot(accountId).harvestDelayMs,
                stealDelayMs: store.getConfigSnapshot(accountId).stealDelayMs,
                instantHarvest: store.getConfigSnapshot(accountId).instantHarvest,
                fertilizerBuyOrganicCount: store.getFertilizerBuyOrganicCount(accountId),
                fertilizerBuyOrganicThresholdHours: store.getFertilizerBuyOrganicThresholdHours(accountId),
                fertilizerBuyNormalCount: store.getFertilizerBuyNormalCount(accountId),
                fertilizerBuyNormalThresholdHours: store.getFertilizerBuyNormalThresholdHours(accountId),
                fertilizerBuyCheckIntervalMinutes: store.getFertilizerBuyCheckIntervalMinutes(accountId),
                bagSeedPriority: store.getBagSeedPriority(accountId),
                bagSeedSeparateByLand: store.getBagSeedSeparateByLand(accountId),
                bagSeedPriorityByLand: store.getBagSeedPriorityByLand(accountId),
                bagSeedFallbackStrategy: store.getBagSeedFallbackStrategy(accountId),
                configRevision: rev,
            };
        },

        setUITheme: async (theme) => {
            const snapshot = store.setUITheme(theme);
            return { ui: snapshot.ui || store.getUI() };
        },

        broadcastConfig: (accountId) => {
            broadcastConfigToWorkers(accountId);
        },

        setRuntimeAccountName: (accountRef, accountName) => {
            const accountId = resolveAccountRefId(accountRef);
            if (!accountId) return;
            const worker = workers[accountId];
            if (worker) {
                worker.name = String(accountName || worker.name || accountId);
            }
        },

        // 获取运行中账号数
        getRunningAccountCount: () => {
            const data = getAccounts();
            return (data.accounts || []).filter(a => workers[String(a.id)]).length;
        },

        // 账号管理直接操作 store
        getAccounts: () => {
            const data = getAccounts();
            data.accounts.forEach((a) => {
                const worker = workers[a.id];
                a.running = !!worker;
                if (worker && worker.status && worker.status.status && worker.status.status.name) {
                    a.nick = worker.status.status.name;
                }
            });
            return data;
        },

        startAccount: (accountRef) => {
            const accountId = resolveAccountRefId(accountRef);
            const acc = findAccountByAnyRef(accountId || accountRef);
            if (!acc) return false;
            startWorker(acc);
            return true;
        },

        stopAccount: (accountRef) => {
            const accountId = resolveAccountRefId(accountRef);
            const acc = findAccountByAnyRef(accountId || accountRef);
            if (!acc) return false;
            if (accountId) stopWorker(accountId, { manual: true });
            return true;
        },

        restartAccount: (accountRef) => {
            const accountId = resolveAccountRefId(accountRef);
            const acc = findAccountByAnyRef(accountId || accountRef);
            if (!acc) return false;
            restartWorker(acc);
            return true;
        },

        isAccountRunning: (accountRef) => {
            const accountId = resolveAccountRefId(accountRef);
            return !!(accountId && workers[accountId]);
        },

        isAccountWorkerActive: (accountRef) => {
            const accountId = resolveAccountRefId(accountRef);
            const worker = accountId ? workers[accountId] : null;
            return !!(worker && !worker.stopping && !worker.terminalHandled);
        },

        getSchedulerStatus: async (accountRef) => {
            const accountId = resolveAccountRefId(accountRef);
            const runtime = getSchedulerRegistrySnapshot();
            let worker = null;
            let workerError = '';

            if (!accountId) {
                return { accountId: '', runtime, worker, workerError };
            }

            if (!workers[accountId]) {
                return { accountId, runtime, worker, workerError: '账号未运行' };
            }

            try {
                worker = await callWorkerApi(accountId, 'getSchedulers');
            } catch (e) {
                workerError = (e && e.message) ? e.message : String(e || 'unknown');
            }
            return { accountId, runtime, worker, workerError };
        },
    };
}

module.exports = {
    createDataProvider,
};
