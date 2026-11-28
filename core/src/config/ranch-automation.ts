import animals from '../gameConfig/ranch/MCAnimalConfig.json';
import mutations from '../gameConfig/ranch/MCAnimalMutation.json';

const animalById = new Map(animals.map(animal => [animal.id, animal]));
const ranchStrategies = ['level', 'preferred', 'bag_priority'];
const RANCH_FEED_STAGES = ['any', 'longest', 'to_production', 'near_harvest'] as const;
export type RanchFeedStage = typeof RANCH_FEED_STAGES[number];
export const RANCH_NEAR_HARVEST_MS = 10 * 60_000;
const ranchIntervalPrefixes = ['ranch_patrol', 'ranch_friend_clean', 'ranch_friend_steal'];
const pineconeRewardIds = new Set(['80011', '80012', '80013']);

export const RANCH_AUTOMATION_DEFAULTS = {
    ranch_patrol: true,
    ranch_auto_production: true,
    ranch_auto_tasks: true,
    ranch_harvest: true,
    ranch_produce: true,
    ranch_buy: true,
    ranch_upgrade: true,
    ranch_sell: false,
    ranch_grass: true,
    ranch_grass_buy: false,
    ranch_fill_cans: false,
    ranch_feed_normal: false,
    ranch_feed_normal_stage: 'any' as RanchFeedStage,
    ranch_feed_organic: false,
    ranch_feed_organic_stage: 'any' as RanchFeedStage,
    ranch_clean: false,
    ranch_stroke: false,
    ranch_friend_steal: false,
    ranch_friend_steal_giant_only: false,
    ranch_friend_clean: false,
    ranch_friend_exp_limit_poop: false,
    ranch_friend_produce: false,
    ranch_friend_mosquito: false,
    ranch_task: true,
    ranch_share: true,
    ranch_daily_benefit: true,
    ranch_claim_book_normal: true,
    ranch_claim_book_giant: true,
    ranch_market_organic: false,
    ranch_market_organic_reserve: 0,
    ranch_market_pinecone: false,
    ranch_grass_threshold_percent: 50,
    ranch_check_minutes: 5,
    ranch_check_interval_seconds: 300,
    ranch_patrol_min_seconds: 120,
    ranch_patrol_max_seconds: 180,
    ranch_friend_clean_min_seconds: 10,
    ranch_friend_clean_max_seconds: 20,
    ranch_friend_steal_min_seconds: 10,
    ranch_friend_steal_max_seconds: 20,
    ranch_coop_first_strategy: 'bag_priority' as 'level' | 'preferred' | 'bag_priority',
    ranch_coop_second_strategy: 'level' as 'level' | 'preferred' | 'bag_priority',
    ranch_shed_first_strategy: 'bag_priority' as 'level' | 'preferred' | 'bag_priority',
    ranch_shed_second_strategy: 'level' as 'level' | 'preferred' | 'bag_priority',
    ranch_coop_cub_priority: [] as number[],
    ranch_shed_cub_priority: [] as number[],
    ranch_strategy: 'level' as 'level' | 'preferred' | 'bag_priority',
    ranch_bag_fallback: 'level' as 'level' | 'preferred',
    ranch_coop_animal: 0,
    ranch_shed_animal: 0,
};

export type RanchAutomationConfig = typeof RANCH_AUTOMATION_DEFAULTS;
export const RANCH_SWITCH_KEYS = Object.keys(RANCH_AUTOMATION_DEFAULTS).filter(key => typeof RANCH_AUTOMATION_DEFAULTS[key as keyof RanchAutomationConfig] === 'boolean');
export const RANCH_ANIMAL_OPTIONS = animals.filter(animal => animal.enable_flag).map(animal => ({ value: animal.id, label: animal.name, kind: animal.husbandry_type }));
export const RANCH_CUB_OPTIONS = [
    ...animals.filter(animal => animal.enable_flag).map(animal => ({ value: animal.cub_item_id, animalId: animal.id, label: animal.name, kind: animal.husbandry_type })),
    ...mutations.flatMap(mutation => {
        const animal = animalById.get(mutation.animal_id);
        return animal?.enable_flag ? [{ value: mutation.giant_cub_item_id, animalId: animal.id, label: `巨大${animal.name}`, kind: animal.husbandry_type }] : [];
    }),
];

// 旧配置的单位是分钟；仅在没有保存秒数时换算，避免重复放大。
export function migrateRanchIntervals(automation: Record<string, any>): Record<string, any> {
    const next = { ...automation };
    if (next.ranch_check_interval_seconds === undefined && automation.ranch_check_minutes !== undefined) {
        const previousMinutes = Number(automation.ranch_check_minutes);
        next.ranch_check_interval_seconds = Number.isInteger(previousMinutes) && previousMinutes >= 1 && previousMinutes <= 60
            ? previousMinutes * 60
            : 300;
    }
    for (const prefix of ranchIntervalPrefixes) {
        for (const bound of ['min', 'max']) {
            const key = `${prefix}_${bound}_seconds`;
            const previous = automation[`${prefix}_${bound}_minutes`]
                ?? (prefix === 'ranch_patrol' ? automation.ranch_check_minutes : undefined);
            if (next[key] === undefined && previous !== undefined) next[key] = Number(previous) * 60;
            delete next[`${prefix}_${bound}_minutes`];
        }
    }
    return next;
}

export function normalizeRanchStrategyFallbacks(automation: Record<string, any>): Record<string, any> {
    const next = { ...automation };
    for (const kind of ['coop', 'shed']) {
        if (next[`ranch_${kind}_first_strategy`] === 'bag_priority'
            && next[`ranch_${kind}_second_strategy`] === 'bag_priority') {
            next[`ranch_${kind}_second_strategy`] = 'level';
        }
    }
    return next;
}

// 合并开关是唯一设置来源，旧任务仍读取各自的兼容字段。
// 未保存过合并开关的账号按新默认值开启；已保存的关闭状态保持不变。
export function normalizeRanchControls(automation: Record<string, any>): Record<string, any> {
    const next = { ...automation };
    const groups = {
        ranch_auto_production: ['ranch_harvest', 'ranch_produce', 'ranch_buy'],
        ranch_auto_tasks: ['ranch_task', 'ranch_share', 'ranch_daily_benefit'],
    };
    for (const [key, members] of Object.entries(groups)) {
        const enabled = next[key] !== false;
        next[key] = enabled;
        for (const member of members) next[member] = enabled;
    }
    next.ranch_grass_threshold_percent = 50;
    next.ranch_market_organic_reserve = 0;
    const interval = Number(next.ranch_check_interval_seconds);
    next.ranch_check_interval_seconds = Number.isInteger(interval) && interval >= 10 && interval <= 3600
        ? interval
        : 300;
    return next;
}

export function validateRanchIntervalRanges(automation: Record<string, any>): void {
    for (const prefix of ranchIntervalPrefixes) {
        const min = Number(automation[`${prefix}_min_seconds`]);
        const max = Number(automation[`${prefix}_max_seconds`]);
        if (Number.isInteger(min) && Number.isInteger(max) && min > max) {
            throw Object.assign(new Error('巡查最小间隔不能大于最大间隔'), { code: 'INVALID_CONFIG' });
        }
    }
}

export function shouldRefillGrass(feedCount: number, capacity: number, thresholdPercent: number): boolean {
    const current = BigInt(Math.max(0, Math.trunc(Number(feedCount) || 0)));
    const max = BigInt(Math.max(0, Math.trunc(Number(capacity) || 0)));
    const threshold = BigInt(Math.min(99, Math.max(1, Math.trunc(Number(thresholdPercent) || 50))));
    return max > 0n && current < max && current * 100n < max * threshold;
}

export function organicExchangeCount(good: any, manureAvailable: bigint, reserve: bigint): number {
    if (!good?.available || !['80012', '80011'].includes(String(good.reward?.id))
        || Number(good.price?.id) !== 7002 || !/^\d+$/.test(String(good.price?.count || ''))
        || BigInt(good.price.count) <= 0n) return 0;
    const spendable = manureAvailable > reserve ? manureAvailable - reserve : 0n;
    const affordable = spendable / BigInt(good.price.count);
    const remaining = /^\d+$/.test(String(good.remaining ?? '')) ? BigInt(good.remaining) : 2147483647n;
    const limit = remaining < 2147483647n ? remaining : 2147483647n;
    return Number(affordable < limit ? affordable : limit);
}

export function pineconeExchangeCount(good: any, spendable: bigint): number {
    if (!good?.available || !pineconeRewardIds.has(String(good.reward?.id)) || Number(good.price?.id) !== 1008
        || !/^\d+$/.test(String(good.price?.count || '')) || BigInt(good.price.count) <= 0n
        || spendable <= 0n) return 0;
    const unitPrice = BigInt(good.price.count);
    const affordableByStock = spendable / unitPrice;
    const remaining = good.remaining === null || good.remaining === undefined
        ? 2147483647n
        : /^\d+$/.test(String(good.remaining)) ? BigInt(good.remaining) : 0n;
    const count = [affordableByStock, remaining, 2147483647n]
        .reduce((min, value) => value < min ? value : min);
    return Number(count);
}

export function normalizeRanchSetting(key: string, value: unknown): boolean | number | string | number[] {
    if (key === 'ranch_feed_normal_stage' || key === 'ranch_feed_organic_stage') {
        if (typeof value !== 'string' || !RANCH_FEED_STAGES.includes(value as RanchFeedStage)) {
            throw Object.assign(new Error('请选择有效的罐头使用时机'), { code: 'INVALID_CONFIG' });
        }
        return value;
    }
    if (key === 'ranch_check_interval_seconds') {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 10 || number > 3600) {
            throw Object.assign(new Error('巡查间隔必须是 10–3600 的整数秒'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (key === 'ranch_strategy' || key === 'ranch_bag_fallback'
        || key.endsWith('_first_strategy') || key.endsWith('_second_strategy')) {
        const allowed = key === 'ranch_bag_fallback' ? ['level', 'preferred'] : ranchStrategies;
        if (!allowed.includes(String(value))) throw Object.assign(new Error('请选择有效的养殖策略'), { code: 'INVALID_CONFIG' });
        return String(value);
    }
    if (key === 'ranch_coop_animal' || key === 'ranch_shed_animal') {
        const id = Number(value);
        if (id !== 0 && !RANCH_ANIMAL_OPTIONS.some(animal => animal.value === id && animal.kind === (key === 'ranch_coop_animal' ? '窝' : '棚'))) {
            throw Object.assign(new Error('所选动物不适用于当前窝或棚'), { code: 'INVALID_CONFIG' });
        }
        return id;
    }
    if (key === 'ranch_coop_cub_priority' || key === 'ranch_shed_cub_priority') {
        if (!Array.isArray(value)) throw Object.assign(new Error('背包幼崽顺序格式无效'), { code: 'INVALID_CONFIG' });
        const kind = key === 'ranch_coop_cub_priority' ? '窝' : '棚';
        const allowed = new Set(RANCH_CUB_OPTIONS.filter(item => item.kind === kind).map(item => item.value));
        return [...new Set(value.map(Number).filter(id => Number.isSafeInteger(id) && allowed.has(id)))].slice(0, 200);
    }
    if (ranchIntervalPrefixes.some(prefix => key === `${prefix}_min_seconds` || key === `${prefix}_max_seconds`)) {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 1 || number > 3600) {
            throw Object.assign(new Error('巡查间隔必须是 1–3600 的整数秒'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (key === 'ranch_check_minutes') {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 1 || number > 60) {
            throw Object.assign(new Error('牧场巡查间隔必须是 1–60 的整数分钟'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (key === 'ranch_market_organic_reserve') {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 0 || number > 1_000_000) {
            throw Object.assign(new Error('有机化肥兑换保留便便数量必须是 0–1000000 的整数'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (key === 'ranch_grass_threshold_percent') {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 1 || number > 99) {
            throw Object.assign(new Error('牧草补充阈值必须是 1–99 的整数百分比'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (typeof value !== 'boolean') throw Object.assign(new Error('牧场开关必须为布尔值'), { code: 'INVALID_CONFIG' });
    return value;
}
