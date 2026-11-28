"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const { shouldRefillGrass, organicExchangeCount, pineconeExchangeCount, RANCH_NEAR_HARVEST_MS } = require('../../config/ranch-automation');
const { getAutomation } = require('../../models/store');
const { inScene, isUnlocked } = require('./transport');
const { loadRaw, snapshot, inventory, catalog, market, balance } = require('./state');
const { cubMap, quantity } = require('./model');
const { prepareAction, operate } = require('./actions');
const { getServerTimeSec, log } = require('../../utils/utils');
const { getShopGoodsById } = require('../../config/gameConfig');
const reservations = require('./operation-state');
const { getAmbientSendContext, runWithSendContext } = require('./context');
const daily = require('./daily');
let nextCheckAt = 0;
let cycleStartedAt = 0;
let cycleIntervalMs = 0;
let cycleChanged = false;
const completedPhases = new Set();
const completedSteps = new Set();
const SCENE_REENTRY_MS = 20_000;
const MARKET_CHECK_MS = 6 * 60 * 60 * 1000;
const MARKET_GOODS_PRIORITY = [80012, 80011];
let nextMarketCheckAt = 0;
let marketRunId = 0;
function resetCycle() {
    completedPhases.clear();
    completedSteps.clear();
    cycleStartedAt = 0;
    cycleIntervalMs = 0;
    cycleChanged = false;
}
const enabled = (key) => getAutomation()[key] === true;
const marketDue = () => (enabled('ranch_market_organic') || enabled('ranch_market_pinecone')) && Date.now() >= nextMarketCheckAt;
const due = (state) => !state.doneToday && Date.now() >= (state.nextCheckAt || 0);
function intervalMs(auto, prefix) {
    const shared = Number(auto.ranch_check_interval_seconds);
    if (Number.isInteger(shared) && shared >= 10 && shared <= 3600)
        return shared * 1000;
    const min = Math.max(1, Number(auto[`${prefix}_min_seconds`]) || 1);
    const max = Math.max(min, Number(auto[`${prefix}_max_seconds`]) || min);
    return (min + Math.floor(Math.random() * (max - min + 1))) * 1000;
}
function getRoutineState() {
    const auto = getAutomation();
    const homeWork = ['ranch_harvest', 'ranch_produce', 'ranch_buy', 'ranch_upgrade', 'ranch_sell', 'ranch_grass',
        'ranch_grass_buy', 'ranch_fill_cans', 'ranch_feed_normal', 'ranch_feed_organic', 'ranch_clean',
        'ranch_claim_book_normal', 'ranch_claim_book_giant', 'ranch_market_organic', 'ranch_market_pinecone']
        .some((key) => auto[key]);
    const routineDue = auto.ranch_patrol && (homeWork || auto.ranch_task && due(daily.getTaskRoutineState())
        || auto.ranch_share && due(daily.getShareRoutineState())
        || auto.ranch_daily_benefit && due(daily.getBenefitRoutineState())
        || auto.ranch_market_organic || auto.ranch_market_pinecone);
    return {
        doneToday: !isUnlocked() || !routineDue,
        nextCheckAt: routineDue ? nextCheckAt : Math.max(nextCheckAt, nextMarketCheckAt),
    };
}
function selectAnimal(goods, settings, kind, strategy) {
    const selectedStrategy = strategy || (settings.ranch_strategy === 'bag_priority' ? settings.ranch_bag_fallback : settings.ranch_strategy);
    const preferred = kind === 1 ? settings.ranch_coop_animal : settings.ranch_shed_animal;
    const candidates = goods.filter(good => good.animal?.enable_flag
        && good.animal.husbandry_type === (kind === 1 ? '窝' : '棚') && good.price.id === 1007 && BigInt(good.price.count) > 0n);
    if (selectedStrategy === 'preferred')
        return candidates.find(good => good.animal.id === preferred);
    if (selectedStrategy !== 'level')
        return undefined;
    const available = candidates.filter(good => good.available);
    const level = (good) => Number(getShopGoodsById(Number(good.id))?.conds?.match(/:(\d+)$/)?.[1] || good.requiredLevel || 0);
    return available.sort((a, b) => level(b) - level(a) || b.animal.id - a.animal.id)[0];
}
function orderedBagCubs(raw, kind, settings) {
    const priority = kind === 1 ? settings.ranch_coop_cub_priority : settings.ranch_shed_cub_priority;
    const candidates = inventory(raw).filter((item) => !item.locked && item.animalId && cubMap.get(item.id)?.husbandry_type === (kind === 1 ? '窝' : '棚'));
    const byId = new Map();
    for (const item of candidates) {
        const id = Number(item.id);
        const previous = byId.get(id);
        if (!previous || BigInt(item.count) > BigInt(previous.count))
            byId.set(id, item);
    }
    const order = priority;
    return order.map((id) => byId.get(Number(id))).filter(Boolean);
}
async function run(options = {}) {
    if (getRoutineState().doneToday)
        return;
    const auto = getAutomation();
    if (!cycleStartedAt) {
        cycleStartedAt = Date.now();
        cycleIntervalMs = intervalMs(auto, 'ranch_patrol');
    }
    try {
        await inScene(async (cells) => {
            let steps = 0;
            const shouldYield = () => Date.now() >= (options.farmDeadline?.() ?? Infinity);
            const checkpoint = () => {
                if (steps > 0 && shouldYield())
                    throw Object.assign(new Error('牧场巡查让路'), { code: 'RANCH_PATROL_YIELD' });
            };
            async function phase(name, work) {
                if (completedPhases.has(name))
                    return;
                await work();
                completedPhases.add(name);
            }
            let raw = await loadRaw(cells);
            let nextActionAt = Infinity;
            const available = (id) => {
                const funds = balance(raw.bag, id);
                return BigInt(funds.total) - BigInt(funds.locked) - BigInt(reservations.forCurrentAccount().reserved(`item:${id}`));
            };
            const updateDeadline = () => {
                const state = snapshot(raw);
                const normalStage = enabled('ranch_feed_normal') && available(7003) > 0n
                    ? (auto.ranch_feed_normal_stage || 'any') : undefined;
                const organicStage = enabled('ranch_feed_organic') && available(7004) > 0n
                    ? (auto.ranch_feed_organic_stage || 'any') : undefined;
                const timedFeed = !!(normalStage && normalStage !== 'any' || organicStage && organicStage !== 'any');
                const upcoming = state.facilities.flatMap((f) => [
                    ...(auto.ranch_harvest || auto.ranch_produce || timedFeed ? (f.ranch?.animals || []).map((a) => a.nextAtMs) : []),
                    auto.ranch_upgrade && f.upgradeState ? (f.upgradeEndTime < 100_000_000_000 ? f.upgradeEndTime * 1000 : f.upgradeEndTime) : 0,
                ]).filter((at) => at > state.serverTime);
                if (normalStage === 'near_harvest' || organicStage === 'near_harvest') {
                    for (const facility of raw.cells.facilities) {
                        for (const animal of facility.ranch?.animals || []) {
                            const normalCanFeed = normalStage === 'near_harvest' && !animal.limited_can_used;
                            if (animal.stage !== 4 || !animal.can_feed || !(normalCanFeed || organicStage === 'near_harvest'))
                                continue;
                            const harvestAt = Number(animal.mature_ready_at_ms);
                            if (harvestAt > state.serverTime) {
                                upcoming.push(Math.max(state.serverTime + 1000, harvestAt - RANCH_NEAR_HARVEST_MS));
                            }
                        }
                    }
                }
                nextActionAt = upcoming.length ? Date.now() + Math.min(...upcoming) - state.serverTime : Infinity;
                // 续跑期间出现新成熟动物时，先处理自家产出，再接着原来的进度。
                for (const [action, flag] of [['harvest', 'can_harvest'], ['produce', 'can_deliver']]) {
                    const ready = raw.cells.facilities.some((f) => f.ranch?.animals.some((a) => a[flag])
                        || action === 'harvest' && f.ranch?.shelves.some((s) => s.can_collect));
                    if (ready && enabled(action === 'harvest' ? 'ranch_harvest' : 'ranch_produce')) {
                        completedPhases.delete(action);
                        completedSteps.delete(`${action}:{"all":true}`);
                        nextActionAt = Math.min(nextActionAt, Date.now());
                    }
                }
            };
            updateDeadline();
            const affordable = (good, wanted) => {
                const money = available(good.price.id);
                const count = money > 0n ? money / BigInt(good.price.count) : 0n;
                return Number(count < BigInt(wanted) ? count : BigInt(wanted));
            };
            async function act(key, action, input = {}, currency) {
                const feedStageKey = action === 'feed'
                    ? input.bucketType === 2 ? 'ranch_feed_normal_stage' : 'ranch_feed_organic_stage'
                    : '';
                const feedStage = feedStageKey
                    ? (getAutomation()[feedStageKey] || 'any') : undefined;
                const isEnabled = () => enabled(key)
                    && (key !== 'ranch_grass_buy' || enabled('ranch_grass'))
                    && (key !== 'ranch_market_organic' || enabled('ranch_market_organic'))
                    && (!feedStageKey || getAutomation()[feedStageKey] === feedStage);
                if (!isEnabled())
                    return false;
                const step = `${action}:${JSON.stringify(input)}${feedStageKey ? `:${feedStage}` : ''}`;
                if (completedSteps.has(step))
                    return false;
                checkpoint();
                let label = action;
                try {
                    const quote = await prepareAction(action, input, feedStage);
                    label = quote.label;
                    if (quote.skipped || currency && quote.costItems.some((cost) => cost.id !== currency)) {
                        completedSteps.add(step);
                        steps++;
                        return false;
                    }
                    if (!isEnabled())
                        return false;
                    checkpoint();
                    const parent = getAmbientSendContext();
                    const result = await runWithSendContext({
                        check: (service, method) => parent?.check(service, method) || (isEnabled() ? null
                            : Object.assign(new Error('牧场操作开关已关闭'), { code: 'RANCH_AUTOMATION_DISABLED' })),
                        onSent: (service, method) => parent?.onSent(service, method),
                    }, () => operate(action, { ...input, expected: quote.expected }, feedStage));
                    completedSteps.add(step);
                    steps++;
                    if (result.status === 'skipped')
                        return false;
                    cycleChanged = true;
                    log('牧场', `${quote.label}${result.notice ? `：${result.notice}` : '完成'}`, { module: 'ranch', event: `ranch_${action}`, result: 'ok' });
                    raw = await loadRaw();
                    updateDeadline();
                    return true;
                }
                catch (error) {
                    // 状态或余额变化交给下一次巡查重新报价；已发出但结果未知的写入由持久账本保护。
                    if (['INSUFFICIENT_BALANCE', 'RESERVE_PROTECTED', 'PENDING_CONFIRMATION', 'RANCH_OFFER_CHANGED', 'GOODS_UNAVAILABLE', 'RANCH_STATE_CHANGED'].includes(error.code)) {
                        completedSteps.add(step);
                        steps++;
                        log('牧场', `${label} 暂未执行：${error.message}`, { module: 'ranch', event: `ranch_${action}`, result: 'skipped' });
                        return false;
                    }
                    throw error;
                }
            }
            await phase('harvest', () => act('ranch_harvest', 'harvest', { all: true }));
            await phase('produce', () => act('ranch_produce', 'produce', { all: true }));
            await phase('clean', () => act('ranch_clean', 'clean'));
            await phase('sell', () => act('ranch_sell', 'sell', { all: true }));
            await phase('market-exchange', async () => {
                if (!marketDue())
                    return;
                checkpoint();
                const runId = marketRunId;
                const current = await market(raw);
                if (current.opened && current.present) {
                    if (enabled('ranch_market_organic')) {
                        const reserve = BigInt(auto.ranch_market_organic_reserve || 0);
                        for (const rewardId of MARKET_GOODS_PRIORITY) {
                            const goods = current.goods.filter((entry) => entry.available
                                && Number(entry.reward.id) === rewardId && Number(entry.price.id) === 7002
                                && BigInt(entry.price.count) > 0n);
                            for (const good of goods) {
                                const count = organicExchangeCount(good, available(7002), reserve);
                                if (count <= 0)
                                    continue;
                                await act('ranch_market_organic', 'exchange', { goodsId: good.id, count }, 7002);
                            }
                        }
                    }
                    if (enabled('ranch_market_pinecone')) {
                        let spendable = available(1008);
                        for (const good of current.goods.filter((entry) => entry.available
                            && ['80011', '80012', '80013'].includes(String(entry.reward.id))
                            && Number(entry.price.id) === 1008 && /^\d+$/.test(String(entry.price.count || '')) && BigInt(entry.price.count) > 0n)) {
                            const count = pineconeExchangeCount(good, spendable);
                            if (count <= 0)
                                continue;
                            const exchanged = await act('ranch_market_pinecone', 'exchange', { goodsId: good.id, count }, 1008);
                            if (exchanged)
                                spendable -= BigInt(good.price.count) * BigInt(count);
                        }
                    }
                }
                if (runId === marketRunId)
                    nextMarketCheckAt = Date.now() + MARKET_CHECK_MS;
            });
            await phase('upgrade', async () => {
                if (enabled('ranch_upgrade')) {
                    for (const facility of snapshot(raw).facilities) {
                        const end = facility.upgradeEndTime < 100_000_000_000 ? facility.upgradeEndTime * 1000 : facility.upgradeEndTime;
                        if (facility.active && facility.upgradeState && (facility.upgradeState === 2 || end <= getServerTimeSec() * 1000)) {
                            await act('ranch_upgrade', 'completeUpgrade', { facilityId: facility.id });
                        }
                        else if (facility.next?.available) {
                            await act('ranch_upgrade', 'upgrade', { facilityId: facility.id }, 1007);
                        }
                    }
                }
            });
            await phase('buy', async () => {
                if (enabled('ranch_buy') && raw.cells.facilities.some((f) => f.state === 1 && f.ranch && f.ranch.animal_count < f.ranch.capacity)) {
                    const shop = await catalog(raw, 5);
                    for (const original of raw.cells.facilities.filter((f) => f.state === 1 && f.ranch)) {
                        const id = quantity(original.instance_id);
                        const kind = Number(original.ranch.husbandry_type);
                        const prefix = kind === 1 ? 'ranch_coop' : 'ranch_shed';
                        const strategies = [auto[`${prefix}_first_strategy`], auto[`${prefix}_second_strategy`]]
                            .filter((strategy, index, values) => strategy && values.indexOf(strategy) === index);
                        const room = () => {
                            const current = raw.cells.facilities.find((f) => quantity(f.instance_id) === id);
                            return current ? Math.max(0, current.ranch.capacity - current.ranch.animal_count) : 0;
                        };
                        for (const strategy of strategies) {
                            if (room() <= 0)
                                break;
                            if (strategy === 'bag_priority') {
                                for (const item of orderedBagCubs(raw, kind, auto)) {
                                    const stock = available(item.id);
                                    const count = Number(stock < BigInt(room()) ? stock : BigInt(room()));
                                    if (count > 0)
                                        await act('ranch_buy', 'place', { ranchId: id, itemId: item.id, count });
                                    if (room() <= 0)
                                        break;
                                }
                                continue;
                            }
                            const selected = selectAnimal(shop.goods, auto, kind, strategy);
                            if (!selected)
                                continue;
                            const matchingStock = inventory(raw).filter((item) => !item.locked && item.animalId === selected.animal.id
                                && cubMap.get(item.id)?.husbandry_type === (kind === 1 ? '窝' : '棚'));
                            for (const item of matchingStock) {
                                const stock = available(item.id);
                                const count = Number(stock < BigInt(room()) ? stock : BigInt(room()));
                                if (count > 0)
                                    await act('ranch_buy', 'place', { ranchId: id, itemId: item.id, count });
                                if (room() <= 0)
                                    break;
                            }
                            if (room() > 0 && selected.available) {
                                const count = affordable(selected, Math.min(room(), selected.maxCount, selected.remaining ?? Infinity));
                                if (count > 0)
                                    await act('ranch_buy', 'buy', { shopId: 5, goodsId: selected.id, count, autoPlace: true }, 1007);
                            }
                        }
                    }
                }
            });
            await phase('grass', async () => {
                if (enabled('ranch_grass')) {
                    for (const original of raw.cells.facilities.filter((f) => f.state === 1 && f.feed_machine)) {
                        const id = quantity(original.instance_id);
                        const room = original.capacity - original.feed_machine.feed_count;
                        if (room <= 0 || !shouldRefillGrass(original.feed_machine.feed_count, original.capacity, auto.ranch_grass_threshold_percent))
                            continue;
                        const stock = Math.max(0, Number(available(7001)));
                        if (stock < room && enabled('ranch_grass_buy')) {
                            const shop = await catalog(raw, 6);
                            const good = shop.goods.find((g) => g.available && g.reward.id === 7001 && g.reward.count === '1' && g.price.id === 1007 && BigInt(g.price.count) > 0n);
                            if (good) {
                                const count = affordable(good, Math.min(room - stock, good.maxCount, good.remaining ?? Infinity));
                                if (count > 0)
                                    await act('ranch_grass_buy', 'buy', { shopId: 6, goodsId: good.id, count }, 1007);
                            }
                        }
                        const count = Math.min(room, Number(available(7001)));
                        if (count > 0)
                            await act('ranch_grass', 'addGrass', { facilityId: id, count });
                    }
                }
            });
            await phase('cans', async () => {
                if (enabled('ranch_fill_cans')) {
                    for (const item of inventory(raw).filter((item) => item.can && !item.locked)) {
                        const count = Number(BigInt(item.count) < available(item.id) ? BigInt(item.count) : available(item.id));
                        if (count > 0)
                            await act('ranch_fill_cans', 'useCan', { uid: item.uid, count });
                    }
                }
            });
            await phase('feed-normal', async () => { if (enabled('ranch_feed_normal') && available(7003) > 0n)
                await act('ranch_feed_normal', 'feed', { all: true, bucketType: 2 }); });
            await phase('feed-organic', async () => { if (enabled('ranch_feed_organic') && available(7004) > 0n)
                await act('ranch_feed_organic', 'feed', { all: true, bucketType: 1 }); });
            await phase('illustrated-rewards', async () => {
                if (enabled('ranch_claim_book_normal'))
                    await act('ranch_claim_book_normal', 'claimIllustrated', { kind: 'normal' });
                if (enabled('ranch_claim_book_giant'))
                    await act('ranch_claim_book_giant', 'claimIllustrated', { kind: 'giant' });
            });
            if (cycleChanged)
                daily.markTasksChanged();
            await phase('tasks', async () => { if (enabled('ranch_task') && due(daily.getTaskRoutineState())) {
                checkpoint();
                await daily.claimTasks();
                steps++;
            } });
            await phase('share', async () => { if (enabled('ranch_share') && due(daily.getShareRoutineState())) {
                checkpoint();
                await daily.claimShare();
                steps++;
            } });
            await phase('benefit', async () => { if (enabled('ranch_daily_benefit') && due(daily.getBenefitRoutineState())) {
                checkpoint();
                await daily.claimBenefit();
                steps++;
            } });
            nextCheckAt = Math.max(Date.now() + 1000, Math.min(cycleStartedAt + cycleIntervalMs, nextActionAt));
            resetCycle();
        });
    }
    catch (error) {
        if (error.code === 'RANCH_PATROL_YIELD') {
            nextCheckAt = Date.now() + SCENE_REENTRY_MS;
            return;
        }
        resetCycle();
        if (error.code === 'RANCH_AUTOMATION_DISABLED')
            return;
        nextCheckAt = Date.now() + Math.max(intervalMs(auto, 'ranch_patrol'), 10 * 60_000);
        log('牧场', `日常牧场巡查失败：${error.message}`, { module: 'ranch', event: 'ranch_automation', result: 'error' });
    }
}
module.exports = {
    run, getRoutineState, selectAnimal, orderedBagCubs,
    getFriendTaskIntervalMs: (_task) => {
        const friendAutomation = require('./friend-automation');
        return friendAutomation.hasPendingContinuation()
            ? friendAutomation.continuationDelayMs()
            : intervalMs(getAutomation(), 'ranch_friend_clean');
    },
    resetSchedule: () => { nextCheckAt = 0; nextMarketCheckAt = 0; marketRunId++; resetCycle(); },
};
