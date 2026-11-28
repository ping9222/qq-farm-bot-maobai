'use strict';

const { normalizeMilkTeaAutomation, isMilkTeaAutomationEnabled } = require('./milk-tea-automation-config');

const DOMAIN = 'activity.milk-tea.2026110101.automation';
const labels = { claim: '营业收益', upgrade: '店铺升级', wages: '工资', interact: '工作互动', fundClaim: '基金奖励', boost: '宣传喇叭', craft: '制作奶茶', hire: '雇佣员工', exchange: '兑换商品' };
const AUTO_EXCHANGE_CURRENCY_IDS = new Set([1001, 1041]);
const MILK_TICKET_EXCLUDED_REWARD_IDS = new Set([20522, 20523]);
const LEVEL_13_GOLD_SEED = { currencyId: 1001, level: 13, rewardId: 20529 };
const number = value => Number(value) || 0;
const hasRewards = values => (values || []).some(value => number(value.count) > 0);
const signature = values => (values || []).map(value => `${number(value.id)}:${number(value.count)}`).sort().join('|');
const supportedExchangeCosts = costs => Array.isArray(costs) && costs.length > 0
    && costs.every(value => AUTO_EXCHANGE_CURRENCY_IDS.has(number(value.id)) && number(value.count) > 0);
const isMilkTicketExcludedSeed = goods => (goods?.costs || []).some(value => number(value.id) === 1041)
    && (goods?.rewards || []).some(value => MILK_TICKET_EXCLUDED_REWARD_IDS.has(number(value.id)));
const maxExchangeCount = (goods, balances, cap = 9999) => {
    if (!goods || !supportedExchangeCosts(goods.costs)) return 0;
    const remaining = goods.remaining == null ? cap : Math.min(cap, Math.max(0, number(goods.remaining)));
    if (remaining <= 0) return 0;
    const affordable = goods.costs.reduce((limit, cost) => Math.min(limit,
        Math.floor(number(balances?.[String(cost.id)]) / number(cost.count))), cap);
    return Math.max(0, Math.min(remaining, affordable));
};
function exchangeCandidates(config, state) {
    const goods = Array.isArray(state.goods) ? state.goods : [];
    const byId = new Map(goods.map(value => [String(value.id), value]));
    const preferredIds = new Set(config.exchange.goods.map(value => String(value.id)));
    const priceChangedIds = new Set();
    const preferred = [];
    for (const rule of config.exchange.goods) {
        const current = byId.get(String(rule.id));
        if (!current || signature(current.costs) !== signature(rule.costs)) {
            if (current) priceChangedIds.add(String(rule.id));
            continue;
        }
        if (isMilkTicketExcludedSeed(current)) continue;
        preferred.push({ rule, goods: current });
    }
    if (!config.exchange.autoByLevel) return preferred;
    const level13Seeds = goods
        .filter(value => !priceChangedIds.has(String(value.id)) && isLevel13GoldSeed(value, state))
        .sort((a, b) => number(a.order) - number(b.order) || String(a.id).localeCompare(String(b.id)))
        .map(value => ({ rule: { id: String(value.id), name: value.name, count: 1, costs: value.costs }, goods: value }));
    const fallback = goods
        .filter(value => !preferredIds.has(String(value.id)) && !priceChangedIds.has(String(value.id)))
        .filter(value => !level13Seeds.some(candidate => candidate.goods.id === value.id))
        .filter(value => value.available && supportedExchangeCosts(value.costs) && !isMilkTicketExcludedSeed(value))
        .sort((a, b) => number(a.order) - number(b.order) || String(a.id).localeCompare(String(b.id)))
        .map(value => ({ rule: { id: String(value.id), name: value.name, count: 1, costs: value.costs }, goods: value }));
    return [...level13Seeds, ...preferred, ...fallback];
}

function isLevel13GoldSeed(goods, state) {
    return number(state?.summary?.level) >= LEVEL_13_GOLD_SEED.level
        && goods?.available
        && goods.category === 'seed'
        && (goods.costs || []).some(value => number(value.id) === LEVEL_13_GOLD_SEED.currencyId)
        && (goods.rewards || []).some(value => number(value.id) === LEVEL_13_GOLD_SEED.rewardId)
        && (goods.conditions || []).some(value => number(value.target) === LEVEL_13_GOLD_SEED.level && value.satisfied)
        && supportedExchangeCosts(goods.costs)
        && !isMilkTicketExcludedSeed(goods);
}

function windowKey(state) { return `${state.startTime}:${state.endTime}`; }
function dayKey(state) { return new Date((number(state.serverTime) + 8 * 3600) * 1000).toISOString().slice(0, 10); }
function emptyUsage() { return { boost: 0, craft: 0, craftUids: [], hire: 0, exchange: 0, exchangeDone: false, level13GoldSeedDone: false }; }

function currentLedger(state, saved) {
    const ledger = saved?.window === windowKey(state) ? structuredClone(saved) : { window: windowKey(state), goods: {} };
    if (ledger.day !== dayKey(state)) {
        ledger.day = dayKey(state);
        ledger.daily = emptyUsage();
    } else {
        const needsExchangeMigration = typeof ledger.daily?.exchangeDone !== 'boolean';
        ledger.daily = { ...emptyUsage(), ...(ledger.daily || {}) };
        if (needsExchangeMigration && number(ledger.daily.exchange) > 0) ledger.daily.exchangeDone = true;
    }
    return ledger;
}

function selectFruits(state, rule, allowance) {
    const fruits = state.fruits || [];
    const totals = new Map();
    for (const fruit of fruits) totals.set(String(fruit.id), (totals.get(String(fruit.id)) || 0) + number(fruit.count));
    const selected = [];
    let remaining = allowance;
    for (const fruit of [...fruits].sort((a, b) => number(a.count) - number(b.count))) {
        const id = String(fruit.id);
        const count = number(fruit.count);
        if (!rule.fruitIds.includes(id) || (rule.excludeUids || []).includes(String(fruit.uid))
            || fruit.locked || (fruit.mutations || []).some(value => number(value) > 0)
            || !Number.isSafeInteger(count) || count <= 0 || count > remaining
            || (totals.get(id) || 0) - count < rule.reserve || selected.length >= 200) continue;
        selected.push({ uid: String(fruit.uid), count });
        remaining -= count;
        totals.set(id, totals.get(id) - count);
    }
    return selected;
}

function selectCraftableFruits(state, attemptedUids = []) {
    const fruitIds = [...new Set((state.recipes || [])
        .filter(recipe => recipe.unlocked && number(recipe.fruitId) > 0)
        .map(recipe => String(recipe.fruitId)))];
    return selectFruits(state, { fruitIds, reserve: 0, excludeUids: attemptedUids }, Number.MAX_SAFE_INTEGER);
}

async function runMilkTeaAutomation({ read, perform, getSettings, canContinue, accountId, database }) {
    const config = normalizeMilkTeaAutomation(getSettings());
    const version = JSON.stringify(config);
    const result = { actions: [], errors: [], stopped: false };
    let activityWindow = '';
    let saved;
    let loaded = false;
    function guard(state) {
        if (!canContinue() || JSON.stringify(normalizeMilkTeaAutomation(getSettings())) !== version) {
            const error = new Error('自动化设置或连接状态已变化');
            error.stopped = true;
            throw error;
        }
        if (state && (!state.active || !number(state.summary?.shop_open_at) || windowKey(state) !== activityWindow)) {
            const error = new Error('活动已结束或店铺状态已变化');
            error.stopped = true;
            throw error;
        }
    }
    function ledger(state) {
        if (!accountId || !database) throw new Error('无法保存账号消耗记录，已暂停消耗类自动操作');
        if (!loaded) {
            saved = database.getState(accountId, DOMAIN)?.value;
            loaded = true;
        }
        return currentLedger(state, saved);
    }
    function reserve(state, kind, amount, extra) {
        const next = ledger(state);
        next.daily[kind] = number(next.daily[kind]) + amount;
        if (kind === 'exchange' && extra) {
            next.daily.exchangeDone = true;
            if (extra.level13GoldSeed) next.daily.level13GoldSeedDone = true;
        }
        if (kind === 'craft' && Array.isArray(extra)) {
            next.daily.craftUids = [...new Set([...(next.daily.craftUids || []), ...extra.map(String)])].slice(-2000);
        }
        // Persist before sending: a lost response or worker restart must not restore the spending allowance.
        const persisted = database.putState(accountId, DOMAIN, next, { source: 'milk-tea-auto' });
        if (!persisted?.accepted) throw new Error('消耗记录保存失败，已暂停自动操作');
        saved = next;
    }
    async function view(page, input = {}) {
        guard();
        const state = await read(page, input);
        guard(state);
        return state;
    }
    async function execute(action, input = {}, check) {
        guard();
        const response = await perform(action, input, { beforeWrite(state, params) {
            guard(state);
            if (check) check(state, params);
        } });
        result.actions.push({ action, label: labels[action] });
        if (response.refreshRequired) {
            const error = new Error(`${labels[action]}已完成，状态刷新失败，本轮已停止`);
            throw error;
        }
        guard();
        return response.activity;
    }
    if (!isMilkTeaAutomationEnabled(config) || !canContinue()) return result;
    try {
        guard();
        let shop = await read('shop');
        activityWindow = windowKey(shop);
        guard(shop);
        if (config.manage) {
            if (hasRewards(shop.shop?.pending_rewards)) shop = await execute('claim');
            for (let step = 0; step < 3 && shop.summary?.can_upgrade; step++) {
                const level = number(shop.summary.level);
                shop = await execute('upgrade', { expectedLevel: level });
                if (number(shop.summary?.level) <= level) break;
            }
        }
        if (config.manage || (config.work && !shop.settling)) {
            let work = await view('work');
            if (config.manage && (work.work?.slips || []).some(slip => number(slip.wage_status) === 1)) work = await execute('wages');
            const shift = work.work?.my_shift;
            if (config.work && !work.settling && shift && !work.work.interact_done
                && number(shift.end_at) > number(work.serverTime) && number(shift.interact_count) < number(shift.interact_limit)
                && work.interactions?.some(value => value.interaction_id === config.interactionType && value.ready)) {
                await execute('interact', { interactionType: config.interactionType, expectedShiftId: String(shift.shift_id) });
            }
        }
        if (config.manage) {
            const fund = await view('fund');
            if (fund.fund?.unlocked && fund.fund.tiers?.some(tier => tier.state === 2)) await execute('fundClaim');
        }
        if (config.craft.enabled && !shop.settling) {
            const state = await view('workshop');
            const fruits = selectCraftableFruits(state, ledger(state).daily.craftUids || []);
            if (fruits.length) await execute('craft', { fruits }, fresh => {
                const latest = ledger(fresh);
                const allowed = selectCraftableFruits(fresh, latest.daily.craftUids || []);
                if (!fruits.every(fruit => allowed.some(value => value.uid === fruit.uid && value.count === fruit.count))) {
                    throw new Error('制作材料状态已变化，本轮已停止');
                }
                reserve(fresh, 'craft', fruits.reduce((total, fruit) => total + fruit.count, 0), fruits.map(fruit => fruit.uid));
            });
        }
        if (config.boost.enabled && config.boost.dailyLimit > 0 && !shop.settling) {
            const state = await view('shop');
            const id = number(state.shop?.sales_item_id);
            const count = Math.min(config.boost.dailyLimit - number(ledger(state).daily.boost),
                number(state.balances?.[id]) - config.boost.reserve, 9999);
            if (id === 1042 && count > 0) await execute('boost', { count, expectedCosts: [{ id, count: 1 }] }, fresh => {
                if (count + number(ledger(fresh).daily.boost) > config.boost.dailyLimit
                    || number(fresh.balances?.[1042]) - count < config.boost.reserve) throw new Error('喇叭预算或保留数量不足');
                reserve(fresh, 'boost', count);
            });
        }
        if (config.hire.enabled && !shop.settling) {
            const input = { durationId: config.hire.durationId };
            const state = await view('hireList', input);
            const slots = number(state.levels?.find(value => value.level === number(state.summary.level))?.employee_slot_count);
            const free = Array.from({ length: slots }, (_, index) => index)
                .some(index => !(state.shop?.slots || []).some(slot => number(slot.slot_index) === index && number(slot.end_at) > number(state.serverTime)));
            const candidates = config.hire.source === 'friends'
                ? config.hire.friendGids.map(gid => (state.hire?.friends || []).find(value => String(value.friend?.gid) === gid)).filter(Boolean)
                : config.hire.source === 'all_friends' ? state.hire?.friends || [] : state.hire?.robots || [];
            const candidate = candidates.find(value => number(value.state) === 0 && number(value.rehire_available_at) <= number(state.serverTime));
            const cost = number(state.hire?.wage_total);
            if (free && candidate && cost > 0 && state.settleStartTime - state.serverTime >= number(state.hire?.min_remain_biz_sec)
                && number(state.balances?.[1041]) >= cost) {
                await execute('hire', { ...input, targetGid: String(candidate.friend.gid), expectedCosts: [{ id: 1041, count: cost }] }, fresh => {
                    if (number(fresh.balances?.[1041]) < cost) throw new Error('奶茶券余额不足');
                    reserve(fresh, 'hire', cost);
                });
            }
        }
        if (config.exchange.enabled) {
            const exchangeState = await view('exchange');
            for (const candidate of exchangeCandidates(config, exchangeState).slice(0, 100)) {
                const rule = candidate.rule;
                if (result.actions.filter(value => value.action === 'exchange').length >= 3) break;
                const state = exchangeState;
                const goods = state.goods?.find(value => value.id === rule.id);
                if (!goods?.available || !supportedExchangeCosts(goods.costs)
                    || signature(goods.costs) !== signature(rule.costs)) continue;
                const usage = ledger(state);
                const level13GoldSeed = isLevel13GoldSeed(goods, state);
                if (usage.daily.exchangeDone && (!level13GoldSeed || usage.daily.level13GoldSeedDone)) break;
                const count = maxExchangeCount(goods, state.balances);
                if (count <= 0) continue;
                const unitCost = goods.costs.reduce((total, value) => total + number(value.count), 0);
                await execute('exchange', { goodsId: goods.id, count, expectedCosts: rule.costs }, (fresh, params) => {
                    const current = fresh.goods.find(value => value.id === rule.id);
                    const latest = ledger(fresh);
                    const isPrioritySeed = isLevel13GoldSeed(current, fresh);
                    if (!current?.available || isMilkTicketExcludedSeed(current)
                        || (current.remaining != null && number(current.remaining) <= 0)
                        || (latest.daily.exchangeDone && (!isPrioritySeed || latest.daily.level13GoldSeedDone))
                        || signature(current.costs) !== signature(rule.costs)) throw new Error('商品库存、金币或奶茶券余额、价格已变化');
                    const safeCount = maxExchangeCount(current, fresh.balances);
                    if (safeCount <= 0) throw new Error('商品库存或兑换所需货币余额不足');
                    params.count = Math.min(count, safeCount);
                    reserve(fresh, 'exchange', unitCost * params.count, { level13GoldSeed: isPrioritySeed });
                });
                break;
            }
        }
    } catch (error) {
        if (error.stopped) result.stopped = true;
        else result.errors.push(String(error.message || error));
    }
    return result;
}

module.exports = { runMilkTeaAutomation, selectFruits, selectCraftableFruits, DOMAIN };
