'use strict';

const GROUP_ID = '2026111707';
const ACTIVITY_ID = '2026111708';
const SEED_ID = '20307';
const SWEET_POTATO_ID = '1032';
const LUCK_COIN_ID = '1033';
const QUOTA_CAP = 8000n;
const FRIEND_SCAN_TTL_MS = 3 * 60 * 1000;
const FRIEND_SCAN_CONCURRENCY = 4;
const MAX_SHOPS_PER_RUN = 3;
const WRITE_SPACING_MS = 1200;
const CATALOG = {
    1: { itemId: '204013', name: '七彩花弦', price: '1000000' },
    2: { itemId: '101627', name: '福气金豆礼包', price: '60000' },
    3: { itemId: '40522', name: '金币果', price: '40000' },
    4: { itemId: '40523', name: '经验蘑菇', price: '40000' },
    5: { itemId: '80011', name: '有机化肥(1小时)', price: '8500' },
    6: { itemId: '101620', name: '南瓜种子礼包', price: '28000' },
    7: { itemId: '101621', name: '荷风种子礼包', price: '28000' },
    8: { itemId: '101622', name: '千星种子礼包', price: '28000' },
    9: { itemId: '101623', name: '萌宠种子礼包', price: '35000' },
    10: { itemId: '80001', name: '化肥(1小时)', price: '7000' },
};

function businessError(code, message) {
    return Object.assign(new Error(message), { code });
}

function int64String(value) {
    return value == null ? '0' : String(value && typeof value.toString === 'function' ? value.toString() : value);
}

function positiveDecimal(value, code, label) {
    const text = typeof value === 'string' ? value : (Number.isSafeInteger(value) ? String(value) : '');
    if (!/^[1-9]\d*$/.test(text)) throw businessError(code, `${label}无效`);
    return text;
}

function createYishuHuanfuService(deps) {
    const {
        types,
        sendMsgAsync,
        getBag,
        getBagItems,
        getServerTimeSec,
        getUserState,
        getAllFriends,
        getItemById,
        getItemImageById,
        log,
    } = deps;

    let mutationTail = Promise.resolve();
    let balanceCache = null;
    let balanceRequest = null;
    let friendScanCache = null;
    let autoScanCache = null;
    const skipLogged = new Set();

    function serializeMutation(task) {
        const result = mutationTail.then(task, task);
        mutationTail = result.then(() => undefined, () => undefined);
        return result;
    }

    function currentDateKey() {
        const now = (Number(getServerTimeSec()) + 8 * 3600) * 1000;
        return new Date(now).toISOString().slice(0, 10);
    }

    function ownGid() {
        const gid = int64String(getUserState()?.gid);
        return gid === '0' ? '' : gid;
    }

    function itemDto(id, count) {
        const numberId = Number(id) || 0;
        const metadata = numberId > 0 ? (getItemById(numberId) || {}) : {};
        return {
            id: String(id || '0'),
            count: String(count ?? '0'),
            name: metadata.name || `物品 #${id}`,
            image: numberId > 0 ? (getItemImageById(numberId) || '') : '',
        };
    }

    async function loadBalances(force = false) {
        const fresh = balanceCache && Date.now() - balanceCache.at < 10000;
        if (!force && fresh) return balanceCache;
        if (balanceRequest) return balanceRequest;
        const request = (async () => {
            try {
                const bag = await getBag();
                const sums = new Map([[SEED_ID, 0n], [SWEET_POTATO_ID, 0n], [LUCK_COIN_ID, 0n]]);
                for (const item of getBagItems(bag) || []) {
                    const id = int64String(item?.id ?? item?.item_id);
                    if (!sums.has(id)) continue;
                    const count = BigInt(int64String(item?.count || '0'));
                    sums.set(id, sums.get(id) + count);
                }
                balanceCache = { at: Date.now(), values: Object.fromEntries([...sums].map(([id, count]) => [id, count.toString()])), error: '' };
                return balanceCache;
            } catch (error) {
                const cached = balanceCache && Date.now() - balanceCache.at <= 10 * 60 * 1000 ? balanceCache : null;
                if (cached) return { ...cached, error: String(error?.message || error), stale: true };
                return { at: 0, values: null, error: String(error?.message || error), stale: false };
            }
        })();
        balanceRequest = request;
        try { return await request; }
        finally { if (balanceRequest === request) balanceRequest = null; }
    }

    async function queryGroup() {
        const request = types.GetGroupRequest.encode(types.GetGroupRequest.create({ group_id: GROUP_ID })).finish();
        const { body } = await sendMsgAsync('gamepb.activitypb.ActivityService', 'GetGroup', request, 8000);
        return types.YshfGetGroupReply.decode(body);
    }

    async function readActivity(options = {}) {
        const [reply, balances] = await Promise.all([
            queryGroup(),
            loadBalances(options.freshBalances === true),
        ]);
        const group = reply?.group;
        const children = Array.isArray(group?.children) ? group.children : [];
        const main = children.find(row => int64String(row?.activity?.activity_id) === ACTIVITY_ID);
        const activity = main?.activity;
        if (!activity) throw businessError('YSHF_UNAVAILABLE', '服务端未发现以薯换福活动');
        const state = main?.yishuhuanfu || {};
        const now = Number(getServerTimeSec()) || Math.floor(Date.now() / 1000);
        const begin = Number(int64String(activity.begin_time)) || 0;
        const end = Number(int64String(activity.end_time)) || 0;
        const active = (!begin || now >= begin) && (!end || now < end);
        const counts = balances.values;
        const value = id => counts ? (counts[id] || '0') : null;
        const basePrice = int64String(state.base_price || '0');
        const bonus = int64String(state.bonus_price || '0');
        const luckFromState = int64String(state.luck_coin || '0');
        const luckBalance = luckFromState !== '0' ? luckFromState : value(LUCK_COIN_ID);
        const title = Buffer.isBuffer(activity.name) ? activity.name.toString('utf8') : String(activity.name || '以薯换福');
        const rawRules = Buffer.isBuffer(activity.extra) ? activity.extra.toString('utf8') : String(activity.extra || '');
        let rules = rawRules;
        try { rules = JSON.parse(rawRules); } catch {}
        const pending = int64String(state.pending_commission || '0');
        const seedClaimed = !!state.claims?.seed_claimed;
        const shared = !!state.claims?.share_claimed;
        return {
            groupId: GROUP_ID,
            activityId: ACTIVITY_ID,
            name: title || '以薯换福',
            startTime: begin,
            endTime: end,
            active,
            serverTime: now,
            rules,
            shop: {
                gid: ownGid(),
                price: basePrice,
                priceKnown: basePrice !== '0',
                bonus,
                estimatedPrice: basePrice !== '0' ? (BigInt(basePrice) + BigInt(bonus)).toString() : null,
                capacity: int64String(state.capacity || '0'),
            },
            seed: { ...itemDto(SEED_ID, value(SEED_ID) || '0'), balance: value(SEED_ID), balanceKnown: counts !== null },
            sweetPotato: { ...itemDto(SWEET_POTATO_ID, value(SWEET_POTATO_ID) || '0'), balance: value(SWEET_POTATO_ID), balanceKnown: counts !== null },
            luckCoin: { ...itemDto(LUCK_COIN_ID, luckBalance || '0'), balance: luckBalance, balanceKnown: luckBalance !== null },
            commission: { pending, claimable: active && BigInt(pending) > 0n },
            balanceStale: balances.stale === true,
            balanceError: balances.error || '',
            daily: {
                dateKey: currentDateKey(),
                seedClaimed,
                shared,
                sharedToday: Number(int64String(state.share?.timestamp || '0')) > 0,
            },
            actions: {
                claimSeed: { available: active && !seedClaimed },
                share: { available: active && !shared },
                commission: { available: active && BigInt(pending) > 0n },
            },
        };
    }

    async function operate(requestType, payload) {
        const body = Buffer.from(requestType.encode(requestType.create(payload)).finish());
        const response = await sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', body, 8000);
        const reply = types.YshfOperateReply.decode(response.body);
        if (int64String(reply.activity_id) !== ACTIVITY_ID || int64String(reply.operate_type) !== int64String(payload.cmd)) {
            throw businessError('YSHF_RESULT_UNKNOWN', '活动操作回包无法确认，请刷新核对，勿重复提交');
        }
        if ([91, 93, 96, 98, 99].includes(Number(payload.cmd))) balanceCache = null;
        return reply;
    }

    function ensureActive(snapshot) {
        if (!snapshot.active) throw businessError('YSHF_INACTIVE', '以薯换福当前不在开放时间内');
    }

    async function queryShop(friendGid = null) {
        const own = ownGid();
        const target = friendGid == null || friendGid === '' ? own : positiveDecimal(friendGid, 'INVALID_YSHF_SHOP_GID', '好友 GID');
        if (!target) throw businessError('YSHF_OWN_GID_UNKNOWN', '无法确定本人 GID');
        const reply = await operate(types.YshfShopQueryRequest, {
            activity_id: ACTIVITY_ID, cmd: 92, params: { shop_gid: target },
        });
        const shopReply = reply.yshf_shop;
        const quote = shopReply?.quote;
        const base = int64String(quote?.base_price || '0');
        const bonus = int64String(quote?.bonus_price || '0');
        const quota = int64String(quote?.quota || '0');
        const cap = QUOTA_CAP > BigInt(quota) ? QUOTA_CAP : BigInt(quota);
        const owner = quote?.shop;
        return {
            gid: target,
            own: target === own,
            name: owner?.name || (target === own ? '我的铺子' : target),
            avatar: owner?.avatar || '',
            level: int64String(owner?.level || '0'),
            price: base,
            bonus,
            totalPrice: (BigInt(base) + BigInt(bonus)).toString(),
            quota,
            quotaCap: cap.toString(),
            quotaUsed: (cap - BigInt(quota)).toString(),
            canSell: shopReply && Object.prototype.hasOwnProperty.call(shopReply, 'can_sell') ? !!shopReply.can_sell : null,
        };
    }

    async function scanFriendShops(options = {}) {
        const requested = Number.parseInt(options.limit, 10);
        const limit = Math.max(1, Math.min(100, Number.isFinite(requested) && requested > 0 ? requested : 20));
        const cacheMs = Math.max(FRIEND_SCAN_TTL_MS, (Number(options.cacheMinutes) || 0) * 60 * 1000);
        if (!options.force && friendScanCache && friendScanCache.limit === limit && Date.now() - friendScanCache.at < cacheMs) {
            return { ...friendScanCache.data, cached: true };
        }
        ensureActive(await readActivity());
        const own = ownGid();
        let friends = [];
        let friendListError = '';
        try {
            const reply = await getAllFriends(false, { fastSummary: true, skipRecentVisitorsSync: true });
            friends = reply?.game_friends || reply?.gameFriends || reply?.friends || [];
        } catch (error) { friendListError = String(error?.message || '好友列表读取失败'); }
        const targets = [];
        const seen = new Set();
        if (own) { targets.push({ gid: own, own: true, name: '我的铺子', avatar: '', level: '0' }); seen.add(own); }
        for (const friend of friends) {
            const gid = int64String(friend?.gid);
            if (!gid || gid === '0' || seen.has(gid)) continue;
            seen.add(gid);
            targets.push({
                gid,
                own: false,
                name: friend.remark || friend.name || gid,
                avatar: friend.avatar_url || friend.avatar || '',
                level: int64String(friend.level || '0'),
            });
        }
        const slice = targets.slice(0, limit + (own ? 1 : 0));
        const shops = [];
        let failed = 0;
        let errorMessage = '';
        for (let start = 0; start < slice.length; start += FRIEND_SCAN_CONCURRENCY) {
            const batch = slice.slice(start, start + FRIEND_SCAN_CONCURRENCY);
            const results = await Promise.allSettled(batch.map(target => queryShop(target.gid)));
            results.forEach((result, index) => {
                if (result.status === 'rejected') {
                    failed += 1;
                    if (!errorMessage) errorMessage = String(result.reason?.message || '铺子行情查询失败');
                    return;
                }
                shops.push({ ...batch[index], ...result.value, unlimited: batch[index].own });
            });
        }
        shops.sort((a, b) => {
            const diff = BigInt(b.totalPrice) - BigInt(a.totalPrice);
            if (diff !== 0n) return diff > 0n ? 1 : -1;
            const quotaDiff = BigInt(b.quota) - BigInt(a.quota);
            return quotaDiff === 0n ? 0 : quotaDiff > 0n ? 1 : -1;
        });
        const data = {
            shops,
            best: shops[0] || null,
            ownShop: shops.find(shop => shop.own) || null,
            scanned: slice.length,
            failed,
            friendCount: targets.length - (own ? 1 : 0),
            friendListError,
            errorMessage,
            scannedAt: Date.now(),
            cached: false,
        };
        friendScanCache = { at: Date.now(), limit, data };
        return data;
    }

    async function getCatalog() {
        const reply = await operate(types.YshfCatalogRequest, { activity_id: ACTIVITY_ID, cmd: 97, params: {} });
        const goods = Array.isArray(reply.yshf_catalog?.goods) ? reply.yshf_catalog.goods : [];
        return goods.map((entry) => {
            const index = Number(int64String(entry.index)) || 0;
            const price = int64String(entry.price || '0');
            const template = CATALOG[index];
            const matched = !!template && template.price === price;
            const itemId = matched ? template.itemId : '';
            return {
                index, itemId, name: matched ? template.name : `第 ${index} 档商品`, nameKnown: matched,
                price, limit: int64String(entry.limit || '0'), exchangedToday: int64String(entry.field_5 || '0'),
                image: itemId ? itemDto(itemId, '1').image : '',
            };
        });
    }

    async function getRecords() {
        const reply = await operate(types.YshfRecordRequest, { activity_id: ACTIVITY_ID, cmd: 95, params: {} });
        return (reply.yshf_records?.records || []).slice(0, 30).map(row => ({
            timestamp: Number(int64String(row.timestamp)) || 0,
            gid: int64String(row.gid),
            count: int64String(row.count),
            total: int64String(row.total),
            name: row.name || int64String(row.gid),
            avatar: row.avatar || '',
            level: int64String(row.level || '0'),
            commission: int64String(row.commission || '0'),
        }));
    }

    async function claimSeed() {
        return serializeMutation(async () => {
            const snapshot = await readActivity({ freshBalances: true });
            ensureActive(snapshot);
            if (snapshot.daily.seedClaimed) throw businessError('YSHF_SEED_ALREADY_CLAIMED', '今日红薯种子已经领取');
            const reply = await operate(types.YshfClaimSeedRequest, { activity_id: ACTIVITY_ID, cmd: 91, params: {} });
            const grant = reply.yshf_claim_seed?.grant;
            if (!grant || BigInt(int64String(grant.count)) <= 0n) throw businessError('YSHF_RESULT_UNKNOWN', '领种子回包无法确认，请刷新核对，勿重复提交');
            balanceCache = null;
            return { count: int64String(grant.count), reward: itemDto(int64String(grant.item_id), int64String(grant.count)) };
        });
    }

    async function shareShop() {
        return serializeMutation(async () => {
            const snapshot = await readActivity({ freshBalances: true });
            ensureActive(snapshot);
            if (snapshot.daily.shared) throw businessError('YSHF_SHARE_ALREADY_DONE', '今日已经分享过铺子');
            const reply = await operate(types.YshfShareRequest, { activity_id: ACTIVITY_ID, cmd: 98, params: {} });
            const share = reply.yshf_share;
            if (!share) throw businessError('YSHF_RESULT_UNKNOWN', '分享回包无法确认，请刷新核对，勿重复提交');
            friendScanCache = null;
            let shareReported = false;
            let shareReportError = '';
            try {
                const checkBody = types.CheckCanShareRequest.encode(types.CheckCanShareRequest.create({})).finish();
                const check = await sendMsgAsync('gamepb.sharepb.ShareService', 'CheckCanShare', checkBody);
                if (types.CheckCanShareReply.decode(check.body).can_share) {
                    const reportBody = types.ReportShareRequest.encode(types.ReportShareRequest.create({ field_1: 28, field_4: 2017 })).finish();
                    await sendMsgAsync('gamepb.sharepb.ShareService', 'ReportShare', reportBody);
                    shareReported = true;
                } else shareReportError = '当前分享入口不可用';
            } catch (error) { shareReportError = String(error?.message || '分享上报失败'); }
            const grant = share.grant;
            balanceCache = null;
            return {
                count: int64String(grant?.count || '0'),
                shareReported,
                shareReportError,
            };
        });
    }

    async function sellSweetPotatoes(friendGid = null, countInput = null) {
        return serializeMutation(async () => {
            const snapshot = await readActivity({ freshBalances: true });
            ensureActive(snapshot);
            const own = ownGid();
            if (!own) throw businessError('YSHF_OWN_GID_UNKNOWN', '无法确定本人 GID');
            const target = friendGid == null || friendGid === '' ? own : positiveDecimal(friendGid, 'INVALID_YSHF_FRIEND_GID', '好友 GID');
            const balance = snapshot.sweetPotato.balance;
            if (balance === null) throw businessError('YSHF_BALANCE_UNKNOWN', '蜜薯数量未知，读取背包后再试');
            if (BigInt(balance) <= 0n) throw businessError('INSUFFICIENT_YSHF_SWEET_POTATO', '背包里没有可出售的蜜薯');
            if (!snapshot.shop.priceKnown) throw businessError('YSHF_QUOTE_NOT_READY', '今日收购价尚未生成');
            const count = countInput == null || countInput === '' ? balance : positiveDecimal(countInput, 'INVALID_YSHF_SELL_COUNT', '出售数量');
            if (BigInt(count) > BigInt(balance)) throw businessError('INSUFFICIENT_YSHF_SWEET_POTATO', `背包只有 ${balance} 个蜜薯`);
            if (target !== own) {
                const quote = await queryShop(target);
                if (quote.gid !== target) throw businessError('YSHF_SHOP_UNKNOWN', '无法确认好友铺子');
                if (quote.canSell === false) throw businessError('YSHF_SHOP_CLOSED', `${quote.name} 的铺子当前不收蜜薯`);
                if (BigInt(count) > BigInt(quote.quota)) throw businessError('YSHF_SHOP_QUOTA_INSUFFICIENT', `${quote.name} 的剩余额度不足`);
            }
            const reply = await operate(types.YshfSellRequest, { activity_id: ACTIVITY_ID, cmd: 93, params: { shop_gid: target, count } });
            const result = reply.yshf_sell;
            friendScanCache = null;
            if (!result) throw businessError('YSHF_RESULT_UNKNOWN', '出售回包无法确认，请刷新核对，勿重复提交');
            const sold = int64String(result.count);
            const price = int64String(result.price);
            const total = int64String(result.total);
            if (sold !== count || BigInt(total) !== BigInt(price) * BigInt(sold)) {
                throw businessError('YSHF_RESULT_UNKNOWN', '出售回包数量或金额不一致，请刷新核对，勿重复提交');
            }
            return {
                targetGid: target,
                own: target === own,
                count: sold,
                price,
                income: total,
                quota: int64String(result.quota || '0'),
                balance: int64String(result.balance || '0'),
            };
        });
    }

    async function claimCommission() {
        return serializeMutation(async () => {
            const snapshot = await readActivity({ freshBalances: true });
            ensureActive(snapshot);
            if (!snapshot.commission.claimable) throw businessError('YSHF_NO_COMMISSION', '当前没有可领取的收购提成');
            const reply = await operate(types.YshfClaimCommissionRequest, { activity_id: ACTIVITY_ID, cmd: 99, params: {} });
            const result = reply.yshf_commission;
            if (!result) throw businessError('YSHF_RESULT_UNKNOWN', '提成回包无法确认，请刷新核对，勿重复提交');
            return { amount: int64String(result.amount), balance: int64String(result.balance || '0') };
        });
    }

    async function exchangeGoods(indexInput, countInput = 1) {
        return serializeMutation(async () => {
            const snapshot = await readActivity({ freshBalances: true });
            ensureActive(snapshot);
            const index = positiveDecimal(indexInput, 'INVALID_YSHF_CATALOG_INDEX', '商品档位');
            const count = positiveDecimal(countInput, 'INVALID_YSHF_EXCHANGE_COUNT', '兑换数量');
            const catalog = await getCatalog();
            const goods = catalog.find(entry => String(entry.index) === index);
            if (!goods) throw businessError('YSHF_CATALOG_ENTRY_NOT_FOUND', '兑换目录中没有该商品');
            if (BigInt(goods.limit) > 0n && BigInt(count) > BigInt(goods.limit)) throw businessError('YSHF_EXCEED_LIMIT', `本档剩余可兑换 ${goods.limit} 次`);
            const cost = BigInt(goods.price) * BigInt(count);
            if (snapshot.luckCoin.balance === null || BigInt(snapshot.luckCoin.balance) < cost) throw businessError('INSUFFICIENT_YSHF_LUCK_COIN', '福气币余额不足或暂时未知');
            const reply = await operate(types.YshfExchangeRequest, { activity_id: ACTIVITY_ID, cmd: 96, params: { index, count } });
            const result = reply.yshf_exchange;
            if (!result?.grant) throw businessError('YSHF_RESULT_UNKNOWN', '兑换回包无法确认，请刷新核对，勿重复提交');
            balanceCache = null;
            return {
                index: Number(index),
                itemId: int64String(result.grant.item_id),
                count: int64String(result.grant.count),
                price: int64String(result.price),
                balance: int64String(result.balance),
                reward: itemDto(int64String(result.grant.item_id), int64String(result.grant.count)),
            };
        });
    }

    function autoLog(action, result, message) {
        const key = `${currentDateKey()}:${action}:${message}`;
        if (result === 'skip' && skipLogged.has(key)) return;
        if (result === 'skip') skipLogged.add(key);
        log('活动', message, { module: 'activity', event: '以薯换福自动', result, action });
    }

    async function runAutomation(automation = {}) {
        const enabled = automation.yishu_claim_seed === true
            || automation.yishu_share === true
            || automation.yishu_auto_sell === true
            || automation.yishu_claim_commission === true;
        if (!enabled) return false;
        const snapshot = await readActivity({ freshBalances: true });
        if (!snapshot.active) return false;
        let wrote = false;
        let lastWriteAt = 0;
        const waitForWriteSlot = async () => {
            const elapsed = Date.now() - lastWriteAt;
            if (wrote && elapsed < WRITE_SPACING_MS) await new Promise(resolve => setTimeout(resolve, WRITE_SPACING_MS - elapsed));
        };
        const unknown = error => error?.code === 'YSHF_RESULT_UNKNOWN';

        if (automation.yishu_claim_seed === true) {
            if (snapshot.daily.seedClaimed) autoLog('claimSeed', 'skip', '今日红薯种子已领取');
            else {
                await waitForWriteSlot();
                try {
                    const result = await claimSeed();
                    wrote = true; lastWriteAt = Date.now();
                    autoLog('claimSeed', 'success', `领取红薯种子 ${result.count} 个`);
                } catch (error) {
                    if (unknown(error)) { autoLog('claimSeed', 'error', error.message); return wrote; }
                    autoLog('claimSeed', error?.code === 'YSHF_SEED_ALREADY_CLAIMED' ? 'skip' : 'error', error.message);
                }
            }
        }

        if (automation.yishu_share === true) {
            if (snapshot.daily.shared) autoLog('share', 'skip', '今日铺子已分享');
            else {
                await waitForWriteSlot();
                try {
                    const result = await shareShop();
                    wrote = true; lastWriteAt = Date.now();
                    autoLog('share', 'success', `铺子分享完成${result.count !== '0' ? `，获得 ${result.count} 个红薯种子` : ''}${result.shareReported ? '' : '，分享上报未完成'}`);
                } catch (error) {
                    if (unknown(error)) { autoLog('share', 'error', error.message); return wrote; }
                    autoLog('share', error?.code === 'YSHF_SHARE_ALREADY_DONE' ? 'skip' : 'error', error.message);
                }
            }
        }

        if (automation.yishu_auto_sell === true) {
            const limit = Math.max(1, Math.min(100, Number(automation.yishu_scan_friend_limit) || 20));
            const minCount = Math.max(1, Math.min(10000, Number(automation.yishu_sell_min_count) || 1));
            let remaining = snapshot.sweetPotato.balance === null ? null : BigInt(snapshot.sweetPotato.balance);
            if (remaining === null) autoLog('sell', 'skip', '蜜薯数量未知，本轮不出售');
            else if (remaining < BigInt(minCount)) autoLog('sell', 'skip', `蜜薯数量未达到起卖数量 ${minCount}`);
            else if (!snapshot.shop.priceKnown) autoLog('sell', 'skip', '今日收购价尚未生成，暂不出售');
            else {
                let scan;
                try {
                    if (autoScanCache && autoScanCache.limit === limit
                        && Date.now() - autoScanCache.at < (Number(automation.yishu_scan_interval_minutes) || 30) * 60000) {
                        scan = autoScanCache.result;
                    } else {
                        scan = await scanFriendShops({ limit, force: true });
                        autoScanCache = { at: Date.now(), limit, result: scan };
                    }
                } catch (error) {
                    autoLog('scan', 'error', `好友铺子比价失败：${error.message}`);
                    scan = null;
                }
                if (scan) {
                    const candidates = automation.yishu_sell_fallback_own === false
                        ? scan.shops.filter(shop => !shop.own)
                        : scan.shops;
                    let visited = 0;
                    for (const shop of candidates) {
                        if (remaining < BigInt(minCount) || visited >= MAX_SHOPS_PER_RUN) break;
                        const quota = shop.own ? remaining : BigInt(shop.quota || '0');
                        if (shop.canSell === false || quota <= 0n) continue;
                        const count = quota < remaining ? quota : remaining;
                        await waitForWriteSlot();
                        try {
                            const result = await sellSweetPotatoes(shop.own ? null : shop.gid, count.toString());
                            wrote = true; lastWriteAt = Date.now(); visited += 1;
                            remaining -= BigInt(result.count);
                            autoLog('sell', 'success', `向${shop.own ? '自己的铺子' : `${shop.name} 的铺子`}卖出 ${result.count} 个蜜薯，获得 ${result.income} 福气币`);
                        } catch (error) {
                            if (['YSHF_SHOP_QUOTA_INSUFFICIENT', 'YSHF_SHOP_CLOSED', 'YSHF_SHOP_UNKNOWN'].includes(error?.code)) continue;
                            autoLog('sell', 'error', error.message || '自动卖薯失败');
                            if (unknown(error)) return wrote;
                            break;
                        }
                    }
                    if (remaining > 0n) autoLog('sell', 'skip', `还有 ${remaining} 个蜜薯未售出，留到下一轮`);
                }
            }
        }

        if (automation.yishu_claim_commission === true) {
            if (!snapshot.commission.claimable) autoLog('commission', 'skip', '当前没有可领取的收购提成');
            else {
                await waitForWriteSlot();
                try {
                    const result = await claimCommission();
                    wrote = true; lastWriteAt = Date.now();
                    autoLog('commission', 'success', `领取收购提成 ${result.amount} 福气币`);
                } catch (error) {
                    if (unknown(error)) { autoLog('commission', 'error', error.message); return wrote; }
                    autoLog('commission', error?.code === 'YSHF_NO_COMMISSION' ? 'skip' : 'error', error.message);
                }
            }
        }
        return wrote;
    }

    return { readActivity, queryShop, scanFriendShops, getCatalog, getRecords, claimSeed, shareShop, sellSweetPotatoes, claimCommission, exchangeGoods, runAutomation };
}

let service;
function getService() {
    if (service) return service;
    const { types } = require('../utils/proto');
    const { sendMsgAsync, getUserState } = require('../utils/network');
    const { getBag, getBagItems } = require('./warehouse');
    const { getServerTimeSec, log } = require('../utils/utils');
    const { getItemById, getItemImageById } = require('../config/gameConfig');
    const { getAllFriends } = require('./friend');
    service = createYishuHuanfuService({ types, sendMsgAsync, getUserState, getBag, getBagItems, getServerTimeSec, getAllFriends, getItemById, getItemImageById, log });
    return service;
}

module.exports = {
    createYishuHuanfuService,
    getYishuHuanfuActivity: (...args) => getService().readActivity(...args),
    queryYishuHuanfuShop: (...args) => getService().queryShop(...args),
    scanYishuHuanfuFriendShops: (...args) => getService().scanFriendShops(...args),
    queryYishuHuanfuCatalog: (...args) => getService().getCatalog(...args),
    queryYishuHuanfuRecords: (...args) => getService().getRecords(...args),
    claimYishuHuanfuSeeds: (...args) => getService().claimSeed(...args),
    shareYishuHuanfuShop: (...args) => getService().shareShop(...args),
    sellYishuHuanfuSweetPotato: (...args) => getService().sellSweetPotatoes(...args),
    claimYishuHuanfuCommission: (...args) => getService().claimCommission(...args),
    exchangeYishuHuanfuGoods: (...args) => getService().exchangeGoods(...args),
    runYishuHuanfuAutomation: (...args) => getService().runAutomation(...args),
};
