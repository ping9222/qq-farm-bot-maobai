import ranchLimits from '../../gameConfig/ranch/MCRanchFacilityConfig.json';
import mutations from '../../gameConfig/ranch/MCAnimalMutation.json';
export {};

const { rpc, inScene } = require('./transport');
const network = require('../../utils/network');
const { error, positiveId, positiveCount, quantity, itemDto, sumItems, facilityMap } = require('./model');
const { isDeepStrictEqual } = require('node:util');
const { animalDto } = require('./state');
const reservations = require('./operation-state');
const { getAmbientSendContext, runWithSendContext } = require('./context');
const { logWarn } = require('../../utils/utils');
const { getTodayKey } = require('../../utils/date-utils');

type FriendTimes = { stroke?: number; putMosquito?: number };
const giantLootItemIds = new Set(mutations.flatMap(mutation => [
    mutation.giant_cub_item_id,
    mutation.giant_product_item,
    mutation.giant_byproduct_item,
].filter(Boolean).map(String)));
let quotaState: { socket: any; account: string; day: string; times: FriendTimes } | undefined;
function currentQuota() {
    const socket = network.getWs();
    const account = String(network.getUserState().gid);
    const day = getTodayKey();
    if (!quotaState || quotaState.socket !== socket || quotaState.account !== account || quotaState.day !== day) {
        quotaState = { socket, account, day, times: {} };
    }
    return quotaState;
}

function cachedPatrolInteractionTimes(): FriendTimes { return currentQuota().times; }

async function getPatrolInteractionTimes(enabled: Set<string>): Promise<FriendTimes> {
    const state = currentQuota();
    if ((enabled.has('stroke') && state.times.stroke === undefined)
        || (enabled.has('putMosquito') && state.times.putMosquito === undefined)) {
        await inScene(() => getInteractionTimes(false));
    }
    // Do not use a reply across midnight or a change of account/session.
    if (state !== currentQuota()) throw error('RANCH_STATE_CHANGED', '账号或游戏日期已变化，下轮重新查询互动次数');
    return state.times;
}

function targets(ranches: any[], giantOnly = false): any[] {
    const gid = quantity(network.getUserState().gid);
    return ranches.flatMap(ranch => ranch.shelves.flatMap((shelf: any) => {
        if (!shelf.can_steal) return [];
        const lots = shelf.lots.filter((lot: any) => lot.can_steal && BigInt(quantity(lot.remain_num)) > 0n
            && !lot.stealers.some((id: any) => quantity(id) === gid));
        if (!lots.length) return [];
        const selectedLots = giantOnly ? lots.filter((lot: any) => giantLootItemIds.has(quantity(lot.item_id))) : lots;
        if (!selectedLots.length || (giantOnly && selectedLots.length !== lots.length)) return [];
        return [{ ranchId: quantity(ranch.ranch_inst_id), slot: shelf.slot_index,
            itemIds: selectedLots.map((lot: any) => quantity(lot.item_id)) }];
    }));
}

type VisitReader = (entry: any, host: string) => Promise<any[]>;
const readDetail = async (_entry: any, host: string): Promise<any[]> => (await rpc('animals', { host_gid: host })).ranches;

async function visit(hostGid: unknown, run: (entry: any, ranches: any[], host: string) => Promise<any>, read: VisitReader = readDetail): Promise<any> {
    const host = positiveId(hostGid, '好友GID');
    if (host === quantity(network.getUserState().gid)) throw error('INVALID_ARGUMENT', '请选择好友牧场');
    return inScene(async () => {
        const socket = network.getWs();
        let result: any;
        let entryRejected = false;
        try {
            const entry = await rpc('enterFriend', { host_gid: host, reason: 2 });
            if (quantity(entry.basic?.gid) !== host || !entry.homestead_cells) throw error('RANCH_RESPONSE_MISMATCH', '好友牧场回包与目标不匹配');
            const requireSameSocket = () => {
                if (network.getWs() !== socket) throw error('ACCOUNT_SESSION_CHANGED', '账号连接已变化，好友巡查暂停');
            };
            requireSameSocket();
            const ranches = await read(entry, host);
            requireSameSocket();
            const parent = getAmbientSendContext();
            result = await runWithSendContext({
                check: (service: string, method: string) => network.getWs() !== socket
                    ? error('ACCOUNT_SESSION_CHANGED', '账号连接已变化，好友巡查暂停') : parent?.check(service, method),
                onSent: (service: string, method: string) => parent?.onSent(service, method),
            }, () => run(entry, ranches, host));
            return result;
        } catch (error: any) {
            entryRejected = error.name === 'GatewayError' && error.serviceName === 'gamepb.visitpb.VisitService' && error.methodName === 'EnterHomestead';
            throw error;
        } finally {
            if (!entryRejected && network.getWs() === socket) {
                try {
                    await runWithSendContext({ check: () => null, onSent: () => {} }, () => rpc('leaveFriend', { host_gid: host }));
                } catch (error: any) {
                    logWarn('牧场', `离开好友牧场失败：${error.message}`, { module: 'ranch', event: 'ranch_friend_leave' });
                    if (network.getWs() !== socket) {
                        logWarn('牧场', '离开好友牧场期间账号连接已变化，跳过场景恢复', {
                            module: 'ranch', event: 'ranch_friend_leave_recovery', result: 'session_changed',
                        });
                    } else try {
                        await runWithSendContext({ check: () => null, onSent: () => {} }, () => network.loginGameScene(2));
                        const recovered = network.getWs() === socket;
                        logWarn('牧场', recovered
                            ? '离开好友牧场未确认，已重新加载自家牧场场景并继续巡查'
                            : '重新加载牧场期间账号连接已变化', {
                            module: 'ranch', event: 'ranch_friend_leave_recovered', result: recovered ? 'recovered' : 'session_changed',
                        });
                    } catch (recoveryError: any) {
                        logWarn('牧场', `重新加载自家牧场场景失败：${recoveryError.message}`, {
                            module: 'ranch', event: 'ranch_friend_leave_recovery', result: 'error',
                        });
                        const sameSession = network.getWs() === socket;
                        if (sameSession) network.invalidateGameScene('好友牧场离场及场景恢复均未确认，需要重新登录');
                        // A failed scene recovery must stop the batch even if an earlier RPC also failed.
                        // eslint-disable-next-line no-unsafe-finally
                        if (!result) throw error('RANCH_SCENE_UNKNOWN', '好友牧场离场及场景恢复均未确认，巡查已暂停');
                        if (result) Object.assign(result, { sceneRestored: false, refreshRequired: true,
                            notice: sameSession
                                ? '好友牧场离场及场景恢复均未确认，账号需重新登录；请核对操作结果'
                                : '好友牧场离场及场景恢复均未确认，账号连接已变化；请刷新核对操作结果' });
                    }
                }
            }
        }
    });
}

async function getFriend(hostGid: unknown): Promise<any> {
    return visit(hostGid, async (entry, ranches, host) => {
        const eligible = targets(ranches);
        const times = await getInteractionTimes();
        return { gid: host, name: entry.basic.name, level: Number(entry.basic.big_farm_level),
            canSteal: eligible.length > 0, stealableShelves: eligible.length,
            cleanableHazards: ranches.reduce((sum, ranch) => sum + cleanableHazards(ranch).length, 0),
            strokeRemaining: times.stroke, mosquitoRemaining: times.putMosquito,
            ranches: ranches.map(ranch => ({ id: quantity(ranch.ranch_inst_id),
                name: ranch.husbandry_type === 1 ? '窝' : '棚',
                ...mosquitoState(ranch),
                animals: ranch.animals.map((animal: any) => ({ ...animalDto(animal),
                    stroked: hasStroked(animal), canStroke: times.stroke > 0 && canStroke(animal) })),
                shelves: ranch.shelves.map((shelf: any) => ({ slot: shelf.slot_index,
                    canSteal: eligible.some(target => target.ranchId === quantity(ranch.ranch_inst_id) && target.slot === shelf.slot_index),
                    products: shelf.lots.map((lot: any) => itemDto({ id: lot.item_id, count: lot.remain_num })) })) })) };
    });
}

async function getInteractionTimes(requireRelease = true): Promise<any> {
    const state = currentQuota();
    const reply = await rpc('opTimes', { op_ids: [] });
    if (state !== currentQuota()) throw error('RANCH_STATE_CHANGED', '账号或游戏日期已变化，请重新查询互动次数');
    const remaining = (id: number) => {
        const op = reply.ops.find((row: any) => quantity(row.op_id) === String(id));
        if (op?.remaining_times == null) throw error('RANCH_RESPONSE_MISMATCH', '牧场互动剩余次数未返回');
        const count = Number(quantity(op.remaining_times));
        if (!Number.isSafeInteger(count) || count < 0) throw error('RANCH_RESPONSE_MISMATCH', '牧场互动剩余次数无效');
        return count;
    };
    const times = { stroke: remaining(11009), putMosquito: remaining(11003) };
    Object.assign(state.times, times);
    return requireRelease ? { ...times, release: remaining(11008) } : times;
}

function hasStroked(animal: any): boolean {
    const gid = quantity(network.getUserState().gid);
    return !!animal.mutation?.stroked_gids.some((id: any) => quantity(id) === gid);
}

function canStroke(animal: any): boolean {
    return !!animal.mutation?.strokable && !hasStroked(animal);
}

function mosquitoState(ranch: any): any {
    const configId = { 1: 6001001, 2: 6002001 }[ranch.husbandry_type as 1 | 2];
    const mosquitoLimit = ranchLimits.find(row => row.id === configId)?.mosquito_max_count ?? 0;
    const mosquitoes = ranch.hazards.filter((hazard: any) => hazard.hazard_type === 1).length;
    return { mosquitoes, mosquitoLimit, mosquitoRoom: Math.max(0, mosquitoLimit - mosquitoes) };
}

function cleanableHazards(ranch: any, manureOnly = false): any[] {
    const gid = quantity(network.getUserState().gid);
    return ranch.hazards.filter((hazard: any) => manureOnly
        ? hazard.hazard_type === 2
        : hazard.hazard_type !== 1 || quantity(hazard.owner) !== gid);
}

function interactionPlan(action: string, input: any, ranches: any[], host: string, times: any): any {
    if (action === 'cleanFriend') {
        const manureOnly = input.onlyManure === true;
        const pens = ranches.filter(ranch => cleanableHazards(ranch, manureOnly).length);
        const hazards = pens.flatMap(ranch => cleanableHazards(ranch, manureOnly).map((hazard: any) => ({
            ranchId: quantity(ranch.ranch_inst_id), id: quantity(hazard.hazard_id), manure: hazard.hazard_type === 2,
        })));
        const payload = manureOnly
            ? { host_gid: host, hazard_ids: hazards.map((hazard: any) => hazard.id) }
            : { host_gid: host, ranch_inst_ids: pens.map(ranch => quantity(ranch.ranch_inst_id)) };
        return { action, label: manureOnly ? '只清理好友牧场便便' : '清理好友牧场', payload, count: hazards.length,
            target: manureOnly ? `ranch:cleanFriend:${host}:manure:${payload.hazard_ids.join(',')}` : `ranch:cleanFriend:${host}`,
            cleanManureOnly: manureOnly, hazardLocations: hazards,
            signature: JSON.stringify({ action, payload, hazards }) };
    }
    if (action === 'putMosquito' && input.all === true) {
        if (times.putMosquito <= 0) throw error('RANCH_INTERACTION_LIMIT', '今日互动次数已用完');
        let remaining = times.putMosquito;
        const batches: any[] = [];
        const pens = ranches.filter(ranch => [1, 2].includes(ranch.husbandry_type))
            .sort((a, b) => a.husbandry_type - b.husbandry_type);
        for (const ranch of pens) {
            const state = mosquitoState(ranch);
            if (!state.mosquitoLimit) throw error('RANCH_CONFIG_UNKNOWN', '该栏舍的蚊子上限尚未确认');
            const count = Math.min(state.mosquitoRoom, remaining);
            if (!count) continue;
            const plan = interactionPlan(action, { ranchId: quantity(ranch.ranch_inst_id) }, ranches, host, { ...times, putMosquito: remaining });
            batches.push({ plan, count, ranch });
            remaining -= count;
        }
        return { action, label: '向好友窝和棚放满蚊子', batches,
            count: batches.reduce((sum, batch) => sum + batch.count, 0),
            message: batches.map(batch => `${batch.ranch.husbandry_type === 1 ? '窝' : '棚'} ${batch.count} 只`).join('、'),
            signature: JSON.stringify(batches.map(batch => ({ signature: batch.plan.signature, count: batch.count }))) };
    }
    const ranchId = positiveId(input.ranchId, '牧场设施');
    const ranch = ranches.find(row => quantity(row.ranch_inst_id) === ranchId);
    if (!ranch) throw error('RANCH_STATE_CHANGED', '好友栏舍已变化，请刷新');
    if (times[action] <= 0) throw error('RANCH_INTERACTION_LIMIT', '今日互动次数已用完');
    let payload: any; let label: string; let marker: any;
    if (action === 'stroke') {
        const animalId = positiveCount(input.animalId);
        const animal = ranch.animals.find((row: any) => row.animal_inst_id === animalId);
        if (!animal || !canStroke(animal)) throw error('RANCH_STATE_CHANGED', '这只动物已抚摸或当前不能抚摸');
        payload = { host_gid: host, target: { ranch_inst_id: ranchId, animal_inst_id: animalId } };
        label = `抚摸${animalDto(animal).name}`;
        marker = quantity(animal.animal_id);
    } else {
        const state = mosquitoState(ranch);
        if (!state.mosquitoLimit) throw error('RANCH_CONFIG_UNKNOWN', '该栏舍的蚊子上限尚未确认');
        if (!state.mosquitoRoom) throw error('RANCH_HAZARD_FULL', `该栏舍已有 ${state.mosquitoLimit} 只蚊子`);
        payload = { host_gid: host, ranch_inst_id: ranchId, op_id: 11003, count: 1 };
        label = `向好友${ranch.husbandry_type === 1 ? '窝' : '棚'}放蚊子`;
        // 同一栏舍的未决投放始终共用目标，不因新污物而重复提交。
        marker = { mosquitoes: state.mosquitoes, limit: state.mosquitoLimit, hazards: ranch.hazards.map((hazard: any) => quantity(hazard.hazard_id)) };
    }
    return { action, label, payload, marker, remaining: times[action], count: 1,
        target: `ranch:${action}:${host}:${ranchId}${action === 'stroke' ? `:${payload.target.animal_inst_id}` : ''}`,
        signature: JSON.stringify({ action, payload, marker }) };
}

async function prepareInteraction(action: string, input: any): Promise<any> {
    return visit(input.hostGid, async (_entry, ranches, host) => {
        const plan = interactionPlan(action, input, ranches, host, action === 'cleanFriend' ? null : await getInteractionTimes());
        return { action, label: plan.label, costs: [], costItems: [], rewards: [], count: plan.count,
            expected: { signature: plan.signature }, skipped: plan.count === 0, message: plan.message };
    });
}

async function commitInteraction(plan: any, updateMosquito?: (hazards: any[]) => void): Promise<any> {
    if (!plan.count) return { action: plan.action, status: 'skipped', costs: [], rewards: [], completed: 0, snapshot: null };
    return reservations.forCurrentAccount().spend({ target: plan.target, label: plan.label, costs: [], balances: [] }, async () => {
        const quota = plan.action === 'cleanFriend' ? null : currentQuota();
        // A write may have reached the server even when its reply is lost. Only
        // put the balance back in the patrol cache after all checks succeed.
        if (quota) delete quota.times[plan.action as keyof FriendTimes];
        const route = plan.action === 'cleanFriend' ? (plan.cleanManureOnly ? 'cleanHazards' : 'clean') : plan.action;
        const reply = await rpc(route, plan.payload, true);
        const remaining = Number(quantity(reply.remaining_times));
        const invalid = () => { throw error('RANCH_RESULT_UNKNOWN', `${plan.label}结果未能确认，请刷新核对，勿重复提交`); };
        if (plan.action !== 'cleanFriend' && (reply.remaining_times == null || remaining !== plan.remaining - 1)) invalid();
        let rewards: any[];
        let completed = 1;
        if (plan.action === 'cleanFriend') {
            const keys = new Set<string>();
            const manureLocations = new Map((plan.hazardLocations || []).map((hazard: any) => [hazard.id, hazard.ranchId]));
            const manureTargets = new Set((plan.hazardLocations || []).filter((hazard: any) => hazard.manure)
                .map((hazard: any) => `${hazard.ranchId}:${hazard.id}`));
            let cleanManureCount = 0;
            for (const row of reply.op_results) {
                const key = `${quantity(row.facility_inst_id)}:${quantity(row.target_id)}`;
                const validTarget = plan.cleanManureOnly
                    ? manureLocations.get(quantity(row.target_id)) === quantity(row.facility_inst_id)
                    : plan.payload.ranch_inst_ids.includes(quantity(row.facility_inst_id)) && BigInt(quantity(row.target_id)) > 0n;
                if (row.kind !== 3 || !validTarget || keys.has(key) || row.costs.length) invalid();
                keys.add(key);
                if (manureTargets.has(key)) cleanManureCount++;
            }
            completed = reply.op_results.length;
            rewards = reply.op_results.flatMap((row: any) => row.rewards);
            plan.cleanManureCount = cleanManureCount;
        } else if (plan.action === 'stroke') {
            const target = plan.payload.target;
            const result = reply.op_result;
            const animal = reply.ranches.find((ranch: any) => quantity(ranch.ranch_inst_id) === target.ranch_inst_id)
                ?.animals.find((row: any) => row.animal_inst_id === target.animal_inst_id);
            if (!result || result.kind !== 1 || quantity(result.facility_inst_id) !== target.ranch_inst_id
                || quantity(result.target_id) !== String(target.animal_inst_id) || result.costs.length
                || !animal || quantity(animal.animal_id) !== plan.marker || !hasStroked(animal)
                || reply.triggered && !animal.mutation?.mutation_type) invalid();
            rewards = result.rewards;
        } else {
            const owned = reply.hazards.filter((hazard: any) => hazard.hazard_type === 1 && quantity(hazard.owner) === quantity(network.getUserState().gid));
            const mosquitoes = reply.hazards.filter((hazard: any) => hazard.hazard_type === 1);
            if (quantity(reply.actual_count) !== '1' || owned.filter((hazard: any) => !plan.marker.hazards.includes(quantity(hazard.hazard_id))).length !== 1 || mosquitoes.length > plan.marker.limit
                || new Set(reply.hazards.map((hazard: any) => quantity(hazard.hazard_id))).size !== reply.hazards.length) invalid();
            rewards = reply.rewards;
        }
        if (rewards.some((item: any) => BigInt(quantity(item.count)) <= 0n)) invalid();
        const items = sumItems(rewards);
        if (quota && quota === currentQuota()) quota.times[plan.action as keyof FriendTimes] = remaining;
        if (plan.action === 'putMosquito') updateMosquito?.(reply.hazards);
        return { action: plan.action, status: completed ? 'confirmed' : 'skipped', snapshot: null, costs: [], rewards: items, completed,
            remainingTimes: plan.action === 'cleanFriend' ? undefined : remaining, triggered: reply.triggered === true, refreshRequired: true,
            cleanManureCount: plan.action === 'cleanFriend' ? plan.cleanManureCount : undefined,
            notice: `${plan.label}${completed ? '完成' : '当前已无可清理项目'}${reply.triggered ? '，触发巨大变异' : ''}${items.length ? `，获得 ${items.map((item: any) => `${item.name} ×${item.count}`).join('、')}` : ''}` };
    });
}

async function commitMosquitoBatches(plan: any, ranches: any[], host: string, times: any): Promise<any> {
    const results: any[] = [];
    let stopped = '';
    const placed: string[] = [];
    for (const batch of plan.batches) {
        let completed = 0;
        for (let index = 0; index < batch.count; index++) {
            try {
                const current = interactionPlan('putMosquito', { ranchId: quantity(batch.ranch.ranch_inst_id) }, ranches, host, times);
                const outcome = await commitInteraction(current, hazards => { batch.ranch.hazards = hazards; });
                times.putMosquito = outcome.remainingTimes;
                results.push(outcome);
                completed++;
            } catch (cause: any) {
                if (!results.length) throw cause;
                stopped = cause.message;
                break;
            }
        }
        if (completed) placed.push(`${batch.ranch.husbandry_type === 1 ? '窝' : '棚'} ${completed} 只`);
        // 保留每次写入的结果未知保护；任一投放失败后不继续，也不自动重发。
        if (stopped) break;
    }
    return { action: 'putMosquito', status: results.length ? 'confirmed' : 'skipped', snapshot: null,
        costs: [], rewards: sumItems(results.flatMap(result => result.rewards)), completed: results.length,
        remainingTimes: times.putMosquito, refreshRequired: true,
        notice: results.length ? `已放蚊子：${placed.join('、')}${stopped ? `；后续投放已停止：${stopped}，请刷新核对` : ''}` : '当前栏舍已无可投放位置' };
}

async function interact(action: string, input: any): Promise<any> {
    return visit(input.hostGid, async (_entry, ranches, host) => {
        const times = action === 'cleanFriend' ? null : await getInteractionTimes();
        const plan = interactionPlan(action, input, ranches, host, times);
        if (!plan.count) return commitInteraction(plan);
        if (input.expected?.signature !== plan.signature) throw error('RANCH_OFFER_CHANGED', '好友牧场状态已变化，请重新确认');
        if (plan.batches) return commitMosquitoBatches(plan, ranches, host, times);
        return commitInteraction(plan);
    });
}

function quote(host: string, ranches: any[], giantOnly = false): any {
    const eligible = targets(ranches, giantOnly);
    return { action: 'steal', label: '偷取好友牧场产物', costItems: [], costs: [], rewards: [], count: eligible.length,
        giantOnly, targets: eligible,
        expected: { signature: JSON.stringify({ host, giantOnly, targets: eligible }) }, skipped: eligible.length === 0 };
}

function friendProduceTargets(ranches: any[]): any[] {
    return ranches.flatMap(ranch => (ranch.animals || [])
        .filter((animal: any) => Number(animal.stage) === 3 && !animal.producing && animal.can_deliver === true)
        .map((animal: any) => ({ ranch_inst_id: quantity(ranch.ranch_inst_id), animal_inst_id: animal.animal_inst_id })));
}

function friendProducePlan(host: string, ranches: any[]): any {
    const targets = friendProduceTargets(ranches);
    return { action: 'friendProduce', label: '帮好友催生', payload: { host_gid: host, targets }, count: targets.length,
        expected: { signature: JSON.stringify(targets) }, skipped: targets.length === 0 };
}

async function commitFriendProduce(host: string, ranches: any[], plan: any): Promise<any> {
    if (!plan.count) return { action: 'friendProduce', status: 'skipped', ranches, rewards: [], completed: 0, refreshRequired: false };
    return reservations.forCurrentAccount().spend({ target: `ranch:friendProduce:${host}`, label: plan.label, costs: [], balances: [] }, async () => {
        const reply = await rpc('produce', plan.payload, true);
        const expected = new Set(plan.payload.targets.map((target: any) => `${target.ranch_inst_id}:${target.animal_inst_id}`));
        const seen = new Set<string>();
        for (const row of reply.op_results || []) {
            const key = `${quantity(row.facility_inst_id)}:${quantity(row.target_id)}`;
            if (row.kind !== 1 || !expected.has(key) || seen.has(key) || row.costs?.length) {
                throw error('RANCH_RESULT_UNKNOWN', '好友催生回包未能确认，请刷新核对，勿重复提交');
            }
            seen.add(key);
        }
        const completed = seen.size;
        return { action: 'friendProduce', status: completed ? 'confirmed' : 'skipped', ranches: reply.ranches || ranches,
            rewards: sumItems((reply.op_results || []).flatMap((row: any) => row.rewards || [])), completed,
            refreshRequired: true, notice: completed ? `已帮好友催生 ${completed} 只动物` : '当前没有可催生的动物' };
    });
}

async function prepareSteal(input: any): Promise<any> {
    return visit(input.hostGid, async (_entry, ranches, host) => quote(host, ranches));
}

async function steal(input: any): Promise<any> {
    return visit(input.hostGid, async (_entry, ranches, host) => {
        const plan = quote(host, ranches);
        if (plan.skipped) return { status: 'skipped', snapshot: null, costs: [], rewards: [], completed: 0, refreshRequired: true };
        if (input.expected?.signature !== plan.expected.signature) throw error('RANCH_OFFER_CHANGED', '好友牧场可偷产物已变化，请重新确认');
        return commitSteal(host, ranches, plan);
    });
}

async function commitSteal(host: string, ranches: any[], plan: any): Promise<any> {
    return reservations.forCurrentAccount().spend({ target: `ranch:steal:${host}`, label: plan.label, costs: [], balances: [] }, async () => {
        // 仅偷特定产物时必须传明确的货架，普通模式仍使用游戏原生一键偷取。
        const requestTargets = plan.giantOnly
            ? plan.targets.map((target: any) => ({ ranch_inst_id: target.ranchId, slot_index: target.slot }))
            : [];
        const reply = await rpc('steal', { host_gid: host, targets: requestTargets }, true);
        const eligible = targets(ranches, plan.giantOnly);
        const seen = new Set<string>();
        for (const row of reply.op_results) {
            const key = `${quantity(row.facility_inst_id)}:${quantity(row.target_id)}`;
            const target = eligible.find(target => target.ranchId === quantity(row.facility_inst_id) && String(target.slot) === quantity(row.target_id));
            if (!target || row.kind !== 2 || seen.has(key) || row.costs.length || !row.rewards.length
                || row.rewards.some((item: any) => !target.itemIds.includes(quantity(item.id)) || BigInt(quantity(item.count)) <= 0n)) {
                throw error('RANCH_RESULT_UNKNOWN', '偷取回包未能确认，请刷新核对，勿重复提交');
            }
            seen.add(key);
        }
        const completed = reply.op_results.length;
        const rewards = sumItems(reply.op_results.flatMap((row: any) => row.rewards));
        const notice = rewards.length ? `获得 ${rewards.map((item: any) => `${item.name} ×${item.count}`).join('、')}` : '当前没有可偷取的产物';
        return { action: 'steal', status: completed ? 'confirmed' : 'skipped', snapshot: null, costs: [],
            rewards, completed, refreshRequired: true,
            notice: completed < plan.count ? `${notice}；已完成 ${completed} / ${plan.count} 个货架，请刷新核对` : notice };
    });
}

type PatrolVisit = {
    summary: any;
    verifiedAt: Map<string, number>;
    readTimes: (actions: Set<string>) => Promise<FriendTimes>;
    cleanManureOnly?: boolean;
    stealGiantOnly?: boolean;
};

const ENTRY_VERIFICATION_TTL_MS = 5 * 60_000;

function embeddedPens(entry: any): any[] | null {
    const pens: any[] = [];
    const ids = new Set<string>();
    for (const facility of entry.homestead_cells.facilities || []) {
        const type = facilityMap.get(facility.facility_id)?.module_type;
        if (!type) return null;
        const kind = type === 'MODULE_TYPE_RANCH_COOP' ? 1 : type === 'MODULE_TYPE_RANCH_SHED' ? 2 : 0;
        const pen = facility.ranch;
        if (!kind && !pen) continue;
        const id = quantity(facility.instance_id);
        if (!pen || !kind || pen.husbandry_type !== kind || id !== quantity(pen.ranch_inst_id)
            || !/^[1-9]\d*$/.test(id) || ids.has(id) || !(pen.capacity > 0)
            || !Array.isArray(pen.animals) || pen.animals.length !== pen.animal_count
            || !Array.isArray(pen.shelves) || !Array.isArray(pen.hazards)) return null;
        if (pen.animals.some((a: any) => !(a.animal_inst_id > 0) || !(Number(a.animal_id) > 0) || !(a.stage > 0))
            || pen.hazards.some((h: any) => !(Number(h.hazard_id) > 0) || !(h.hazard_type > 0)
                || (h.hazard_type === 1 && !(Number(h.owner) > 0)))) return null;
        ids.add(id);
        pens.push(pen);
    }
    return pens.length ? pens : null;
}

function matchesPatrolDetail(pens: any[], authoritative: any[], host: string, enabled: (action: string) => boolean, patrol: PatrolVisit): boolean {
    const byId = new Map(authoritative.map(pen => [quantity(pen.ranch_inst_id), pen]));
    if (pens.length !== authoritative.length || !pens.every(pen => {
        const detail = byId.get(quantity(pen.ranch_inst_id));
        return detail && pen.husbandry_type === detail.husbandry_type;
    })) return false;

    // Stroke and mosquito eligibility has no matching summary field.
    if (enabled('stroke') || enabled('putMosquito')) {
        return pens.every(pen => isDeepStrictEqual(pen, byId.get(quantity(pen.ranch_inst_id))));
    }
    const orderedDetails = pens.map(pen => byId.get(quantity(pen.ranch_inst_id)));
    return (!enabled('cleanFriend') || interactionPlan('cleanFriend', { onlyManure: patrol.cleanManureOnly }, pens, host, null).signature
        === interactionPlan('cleanFriend', { onlyManure: patrol.cleanManureOnly }, orderedDetails, host, null).signature)
        && (!enabled('friendProduce') || isDeepStrictEqual(friendProduceTargets(pens), friendProduceTargets(orderedDetails)))
        && (!enabled('steal') || isDeepStrictEqual(targets(pens, patrol.stealGiantOnly), targets(orderedDetails, patrol.stealGiantOnly)));
}

async function patrolDetail(entry: any, host: string, enabled: (action: string) => boolean, patrol: PatrolVisit): Promise<any[]> {
    const { platform, gid } = network.getUserState();
    if (!['qq', 'wx', 'wechat'].includes(platform) || entry.is_tourist || !patrol.summary) return readDetail(entry, host);
    const pens = embeddedPens(entry);
    if (!pens) return readDetail(entry, host);
    // Empty repeated fields have no wire presence. Cross-check every enabled
    // summary action, including negative summaries, before trusting the entry.
    const status = patrol.summary;
    const matches = (count: number, reported: number, flag: boolean) => count === reported && (count > 0) === flag;
    const clean = enabled('cleanFriend');
    const produce = enabled('friendProduce');
    const steal = enabled('steal');
    const stroke = enabled('stroke');
    const mosquito = enabled('putMosquito');
    const eligible = steal ? targets(pens, patrol.stealGiantOnly) : [];
    const summaryEligible = steal ? targets(pens) : [];
    if (eligible.some(target => target.itemIds.some((id: string) => !/^[1-9]\d*$/.test(id)))) return readDetail(entry, host);
    const lots = eligible.reduce((sum, target) => sum + target.itemIds.length, 0);
    const summaryLots = summaryEligible.reduce((sum, target) => sum + target.itemIds.length, 0);
    const cleanTargets = clean ? pens.reduce((sum, pen) => sum + cleanableHazards(pen, patrol.cleanManureOnly).length, 0) : 0;
    const hazards = clean && !patrol.cleanManureOnly ? cleanTargets : 0;
    const deliver = produce ? friendProduceTargets(pens).length : 0;
    if ((clean && !patrol.cleanManureOnly && !matches(hazards, status.helpCount, status.canHelp))
        || (steal && !matches(summaryLots, status.stealLotCount, status.canSteal))
        || (produce && !matches(deliver, status.midwifeCount, status.canMidwife))
        || (stroke && !pens.some(pen => pen.animals.some(canStroke)))
        || (mosquito && pens.some(pen => !pen.hazards.length))) return readDetail(entry, host);
    if (!lots && !cleanTargets && !deliver && !stroke && !mosquito) return readDetail(entry, host);
    // Cache only the check, never the friend's data. Every entry still has to match its own summary.
    const key = JSON.stringify([
        platform, quantity(gid), pens.map(pen => pen.husbandry_type).sort(),
        [clean, produce, steal, stroke, mosquito, patrol.cleanManureOnly === true, patrol.stealGiantOnly === true],
        [cleanTargets > 0, deliver > 0, lots > 0, summaryLots > 0],
    ]);
    const verifiedAt = patrol.verifiedAt.get(key);
    if (verifiedAt !== undefined && Date.now() - verifiedAt < ENTRY_VERIFICATION_TTL_MS) return pens;
    patrol.verifiedAt.delete(key);
    const authoritative = await readDetail(entry, host);
    if (matchesPatrolDetail(pens, authoritative, host, enabled, patrol)) patrol.verifiedAt.set(key, Date.now());
    return authoritative;
}

// 同一好友共享一次访问，每项操作分别确认和记账。
async function automateFriend(hostGid: unknown, isEnabled: (action: string) => boolean, onConfirmed: (outcome: any) => void = () => {}, patrol?: PatrolVisit): Promise<any> {
    const requested = new Set(['cleanFriend', 'friendProduce', 'steal', 'stroke', 'putMosquito'].filter(isEnabled));
    const enabled = (action: string) => requested.has(action) && isEnabled(action);
    return visit(hostGid, async (_entry, ranches, host) => {
        const results: any[] = [];
        let times: any = {};
        async function act(action: string, run: () => Promise<any>): Promise<any> {
            if (!enabled(action)) return null;
            const parent = getAmbientSendContext();
            const outcome = await runWithSendContext({ ...parent,
                check: (service: string, method: string) => parent?.check(service, method) || (enabled(action) ? null
                    : error('RANCH_AUTOMATION_DISABLED', '该好友操作已关闭')),
                onSent: (service: string, method: string) => parent?.onSent(service, method),
            }, run);
            if (outcome.status === 'confirmed') {
                results.push(outcome);
                // 每项回包确认后立即记账，后续互动失败也不能丢失已完成的统计。
                onConfirmed(outcome);
            }
            return outcome;
        }
        if (enabled('cleanFriend')) {
            await act('cleanFriend', () => commitInteraction(interactionPlan('cleanFriend', { onlyManure: patrol?.cleanManureOnly }, ranches, host, null)));
        }
        if (enabled('friendProduce')) {
            const producePlan = friendProducePlan(host, ranches);
            if (!producePlan.skipped) {
                const produced = await act('friendProduce', () => commitFriendProduce(host, ranches, producePlan));
                if (produced?.status === 'confirmed' && produced.ranches?.length) ranches = produced.ranches;
            }
        }
        if (enabled('steal')) {
            const stealPlan = quote(host, ranches, patrol?.stealGiantOnly);
            if (!stealPlan.skipped) await act('steal', () => commitSteal(host, ranches, stealPlan));
        }
        const interactive = new Set<string>();
        if (enabled('stroke') && ranches.some(ranch => ranch.animals.some(canStroke))) interactive.add('stroke');
        if (enabled('putMosquito') && ranches.some(ranch => mosquitoState(ranch).mosquitoRoom > 0)) interactive.add('putMosquito');
        if (interactive.size) {
            times = { ...await (patrol?.readTimes || getPatrolInteractionTimes)(interactive) };
        }
        for (const ranch of ranches) {
            for (const animal of ranch.animals) {
                if (!enabled('stroke') || !(times.stroke > 0)) break;
                if (!canStroke(animal)) continue;
                const input = { ranchId: quantity(ranch.ranch_inst_id), animalId: animal.animal_inst_id };
                const outcome = await act('stroke', () => commitInteraction(interactionPlan('stroke', input, ranches, host, times)));
                if (outcome) times.stroke = outcome.remainingTimes;
            }
            const toPlace = Math.min(times.putMosquito || 0, mosquitoState(ranch).mosquitoRoom);
            for (let count = 0; count < toPlace && enabled('putMosquito') && times.putMosquito > 0 && mosquitoState(ranch).mosquitoRoom > 0; count++) {
                const input = { ranchId: quantity(ranch.ranch_inst_id) };
                const outcome = await act('putMosquito', () => commitInteraction(
                    interactionPlan('putMosquito', input, ranches, host, times),
                    hazards => { ranch.hazards = hazards; },
                ));
                if (!outcome) break;
                times.putMosquito = outcome.remainingTimes;
            }
        }
        return { results, times };
    }, patrol ? (entry, host) => patrolDetail(entry, host, action => requested.has(action), patrol) : readDetail);
}

module.exports = { getFriend, prepareSteal, steal, getInteractionTimes, getPatrolInteractionTimes, cachedPatrolInteractionTimes, prepareInteraction, interact, automateFriend, friendProducePlan };
