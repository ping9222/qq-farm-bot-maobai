/**
 * 游戏配置数据模块
 * 从 gameConfig 目录加载配置数据
 */

const fs = require('node:fs');
const path = require('node:path');
const { getResourcePath } = require('./runtime-paths');
const { PlantPhase, PHASE_NAMES } = require('./config');
const { isSellConditionSatisfied } = require('./sell-conditions');

// ============ 等级经验表 ============
let roleLevelConfig = null;
let levelExpTable = null;  // 累计经验表，索引为等级

// ============ 植物配置 ============
let plantConfig = null;
const plantMap = new Map();  // id -> plant
const seedToPlant = new Map();  // seed_id -> plant
const fruitToPlant = new Map();  // fruit_id -> plant (果实ID -> 植物)
let itemInfoConfig = null;
const itemInfoMap = new Map();  // item_id -> item
const seedItemMap = new Map();  // seed_id -> item(type=5)
let mutantEffectConfig = null;
const mutantEffectMap = new Map(); // mutant_config_id -> normalized effect
const mutantEffectImageMap = new Map(); // mutant_config_id -> local image url
const seedAssetImageMap = new Map(); // ItemInfo.asset_name -> numeric image URL
const itemIconImageMap = new Map(); // seed_images 中按物品 ID 保存的统一图片

// A few server-issued items can arrive before they are published in ItemInfo.
// Keep their metadata and display fallback here so every inventory consumer resolves them consistently.
const itemInfoFallbacks = new Map([
    [101304, {
        id: 101304,
        name: '千星游记礼包',
        type: 11,
        icon_res: 'gui/texture/icon/pack_svip_SeasonLimited/spriteFrame',
        asset_name: '',
        price_id: 0,
        price: 0,
        level: 0,
    }],
]);

function parseSeedImageId(filename) {
    const match = String(filename || '').match(/^(\d+)(?:_.*)?\.(?:png|jpg|jpeg|webp|gif)$/i);
    return match ? (Number(match[1]) || 0) : 0;
}

function normalizeSeedImageCategory(category) {
    const value = String(category || '').trim().toLowerCase();
    if (value === 'mutant' || value === 'golden_mutant') return 'mutant';
    return value === 'crop' ? 'crop' : '';
}

function isImageReferenceAvailable(imageUrl) {
    const value = String(imageUrl || '').trim();
    if (!value) return false;
    if (/^https?:\/\//i.test(value)) return true;
    const prefix = '/game-config/';
    if (!value.startsWith(prefix)) return true;
    try {
        const baseDir = path.resolve(_gameConfigDir || getResourcePath('gameConfig'));
        const relative = decodeURIComponent(value.slice(prefix.length)).replace(/[\\/]+/g, path.sep);
        const candidate = path.resolve(baseDir, relative);
        const allowedPrefix = `${baseDir}${path.sep}`;
        return candidate.startsWith(allowedPrefix) && fs.existsSync(candidate);
    } catch (_) {
        return false;
    }
}

function getMutantEffectLabel(effect) {
    const effectType = Number(effect && effect.effect_type) || 0;
    const param = Number(effect && effect.param) || 0;
    const fruitName = String((effect && effect.fruit_name) || '').trim();
    if (effectType === 2 && param > 0) return `产量 x${param}`;
    if (effectType === 3 && param > 0) return `售价 x${param}`;
    if (effectType === 4 && fruitName) return `产出${fruitName}`;
    return String((effect && (effect.tips || effect.desc)) || '').trim();
}

/**
 * 加载配置文件
 */
let _gameConfigDir = '';

function loadConfigs() {
    const configDir = getResourcePath('gameConfig');
    _gameConfigDir = configDir;
    // 配置文件被替换后允许重新读取图鉴映射，避免进程继续使用旧缓存。
    _illustratedSeedMap = null;
    
    // 加载等级经验配置
    try {
        const roleLevelPath = path.join(configDir, 'RoleLevel.json');
        if (fs.existsSync(roleLevelPath)) {
            roleLevelConfig = JSON.parse(fs.readFileSync(roleLevelPath, 'utf8'));
            // 构建累计经验表
            levelExpTable = [];
            for (const item of roleLevelConfig) {
                levelExpTable[item.level] = item.exp;
            }
            console.warn(`[配置] 已加载等级经验表 (${roleLevelConfig.length} 级)`);
        }
    } catch (e) {
        console.warn('[配置] 加载 RoleLevel.json 失败:', e.message);
    }
    
    // 加载植物配置
    try {
        const plantPath = path.join(configDir, 'Plant.json');
        if (fs.existsSync(plantPath)) {
            plantConfig = JSON.parse(fs.readFileSync(plantPath, 'utf8'));
            plantMap.clear();
            seedToPlant.clear();
            fruitToPlant.clear();
            for (const plant of plantConfig) {
                plantMap.set(plant.id, plant);
                if (plant.seed_id) {
                    seedToPlant.set(plant.seed_id, plant);
                }
                if (plant.fruit && plant.fruit.id) {
                    fruitToPlant.set(plant.fruit.id, plant);
                }
            }
            console.warn(`[配置] 已加载植物配置 (${plantConfig.length} 种)`);
        }
    } catch (e) {
        console.warn('[配置] 加载 Plant.json 失败:', e.message);
    }

    // 加载土地变异效果及其本地图标。
    try {
        const mutantEffectPath = path.join(configDir, 'MutantEffect.json');
        const mutantImageDir = path.join(configDir, 'seed_images_named', 'mutant');
        mutantEffectConfig = fs.existsSync(mutantEffectPath)
            ? JSON.parse(fs.readFileSync(mutantEffectPath, 'utf8'))
            : [];
        mutantEffectMap.clear();
        mutantEffectImageMap.clear();

        if (fs.existsSync(mutantImageDir)) {
            for (const file of fs.readdirSync(mutantImageDir)) {
                const match = String(file || '').match(/^(\d+)\.png$/i);
                const id = match ? (Number(match[1]) || 0) : 0;
                if (id > 0) mutantEffectImageMap.set(id, `/game-config/seed_images_named/mutant/${file}`);
            }
        }

        for (const effect of Array.isArray(mutantEffectConfig) ? mutantEffectConfig : []) {
            const id = Number(effect && effect.id) || 0;
            if (id <= 0 || effect.hide_ui === true) continue;
            mutantEffectMap.set(id, {
                id,
                name: String(effect.effect_name || effect.name || `变异#${id}`),
                fruitName: String(effect.fruit_name || ''),
                effectType: Number(effect.effect_type) || 0,
                param: Number(effect.param) || 0,
                tips: String(effect.tips || ''),
                desc: String(effect.desc || effect.tips || ''),
                effectLabel: getMutantEffectLabel(effect),
                image: mutantEffectImageMap.get(id) || '',
            });
        }
        console.warn(`[配置] 已加载变异效果 (${mutantEffectMap.size} 种，图标 ${mutantEffectImageMap.size} 张)`);
    } catch (e) {
        mutantEffectConfig = [];
        mutantEffectMap.clear();
        mutantEffectImageMap.clear();
        console.warn('[配置] 加载 MutantEffect.json 失败:', e.message);
    }

    // 加载物品配置（含种子/果实价格）
    try {
        const itemInfoPath = path.join(configDir, 'ItemInfo.json');
        if (fs.existsSync(itemInfoPath)) {
            itemInfoConfig = JSON.parse(fs.readFileSync(itemInfoPath, 'utf8'));
            itemInfoMap.clear();
            seedItemMap.clear();
            for (const item of itemInfoConfig) {
                const id = Number(item && item.id) || 0;
                if (id <= 0) continue;
                itemInfoMap.set(id, item);
                if (Number(item.type) === 5) {
                    seedItemMap.set(id, item);
                }
            }
            console.warn(`[配置] 已加载物品配置 (${itemInfoConfig.length} 项)`);
        }
    } catch (e) {
        console.warn('[配置] 加载 ItemInfo.json 失败:', e.message);
    }
    for (const [id, fallback] of itemInfoFallbacks) {
        if (!itemInfoMap.has(id)) itemInfoMap.set(id, fallback);
    }

    // 加载种子图片映射（seed_images_named）
    try {
        seedAssetImageMap.clear();
        itemIconImageMap.clear();
        const iconDir = path.join(configDir, 'seed_images_named', 'seed_images');
        if (fs.existsSync(iconDir)) {
            for (const file of fs.readdirSync(iconDir)) {
                if (/^\d+\.png$/i.test(file)) {
                    itemIconImageMap.set(Number(file.slice(0, -4)), `/game-config/seed_images_named/seed_images/${file}`);
                }
            }
        }
        // Unlock cards can share explicitly configured assets. Seed icons take
        // precedence over fruit icons; legacy filenames are never consulted.
        const items = [...itemInfoMap.values()].sort((a, b) => Number(b.type === 5) - Number(a.type === 5));
        for (const item of items) {
            const asset = String(item.asset_name || '').trim();
            const image = itemIconImageMap.get(Number(item.id));
            if (asset && image && !seedAssetImageMap.has(asset)) seedAssetImageMap.set(asset, image);
        }
        console.warn(`[配置] 已加载编号图片 (${itemIconImageMap.size} 张)`);
    } catch (e) {
        console.warn('[配置] 加载 seed_images 失败:', e.message);
    }
}

// ============ 等级经验相关 ============

/**
 * 获取等级经验表
 */
function getLevelExpTable() {
    return levelExpTable;
}

/**
 * 计算当前等级的经验进度
 * @param {number} level - 当前等级
 * @param {number} totalExp - 累计总经验
 * @returns {{ current: number, needed: number }} 当前等级经验进度
 */
function getLevelExpProgress(level, totalExp) {
    if (!levelExpTable || level <= 0) return { current: 0, needed: 0 };
    
    const currentLevelStart = levelExpTable[level] || 0;
    const nextLevelStart = levelExpTable[level + 1] || (currentLevelStart + 100000);
    
    const currentExp = Math.max(0, totalExp - currentLevelStart);
    const neededExp = nextLevelStart - currentLevelStart;
    
    return { current: currentExp, needed: neededExp };
}

// ============ 植物配置相关 ============

/**
 * 根据植物ID获取植物信息
 * @param {number} plantId - 植物ID
 */
function getPlantById(plantId) {
    // 先按 id 查找
    const plant = plantMap.get(plantId);
    if (plant) return plant;
    // 后备：按 seed_id 查找（部分图鉴作物只有 seed_id 没有 id）
    return seedToPlant.get(plantId) || null;
}

/**
 * 根据种子ID获取植物信息
 * @param {number} seedId - 种子ID
 */
function getPlantBySeedId(seedId) {
    return seedToPlant.get(seedId);
}

/**
 * 获取植物名称
 * @param {number} plantId - 植物ID
 */
function getPlantName(plantId) {
    const plant = plantMap.get(plantId);
    if (plant) return plant.name;

    // 变异作物(102XXXX/104XXXX)：Plant.json 条目无 id 字段，尝试按 seed_id 查找
    if (plantId >= 100000) {
        // 先直接匹配（104XXXX 黄金变异种子ID）
        const bySeed = seedToPlant.get(plantId);
        if (bySeed) return bySeed.name;
        // 102XXXX → 普通种子 2XXXX
        const normalSeedId = 20000 + (plantId % 10000);
        const normalPlant = seedToPlant.get(normalSeedId);
        if (normalPlant) return normalPlant.name;

        // Plant.json 中没有该新作物时，反查 illustrated_seed_map
        // （key 为 fruitId，normalSeedId 通常对应某作物的 seedId）
        const seedMap = getIllustratedSeedMap();
        if (seedMap) {
            for (const key of Object.keys(seedMap)) {
                const e = seedMap[key];
                if (Number(e.seedId) === normalSeedId && e.name) return e.name;
            }
        }
    }

    // 尝试从 ItemInfo 查找
    const item = itemInfoMap.get(plantId);
    if (item && item.name) return item.name;

    // 从 illustrated_seed_map 查找名称
    const seedMap = getIllustratedSeedMap();
    if (seedMap) {
        const entry = seedMap[String(plantId)];
        if (entry && entry.name) return entry.name;
    }

    // 102xxxx 开头的变异作物兜底
    if (String(plantId).startsWith('102')) return `变异作物${plantId}`;
    return `植物${plantId}`;
}

/**
 * 根据种子ID获取植物名称
 * @param {number} seedId - 种子ID
 */
function getPlantNameBySeedId(seedId) {
    const plant = seedToPlant.get(seedId);
    return plant ? plant.name : `种子${seedId}`;
}

/**
 * 解析作物配置中的详细生长阶段。
 * @param {number} plantId - 植物ID
 * @returns {{ name: string, durationSec: number }[]}
 */
function getPlantGrowPhases(plantId) {
    const plant = getPlantById(Number(plantId) || 0);
    if (!plant || !plant.grow_phases) return [];

    return String(plant.grow_phases)
        .split(';')
        .map((entry) => {
            const value = entry.trim();
            const separator = value.lastIndexOf(':');
            if (separator <= 0) return null;
            const name = value.slice(0, separator).trim();
            const durationSec = Number(value.slice(separator + 1));
            if (!name || !Number.isFinite(durationSec) || durationSec < 0) return null;
            return { name, durationSec };
        })
        .filter(Boolean);
}

/**
 * 根据服务器实际生长时长和剩余成熟时间推算配置中的详细阶段。
 * 协议 phase=2 只表示正在生长，不能直接视为“发芽”。
 */
function resolvePlantPhaseName(plantId, matureInSec, actualGrowTime, protocolPhase) {
    const phase = Number(protocolPhase) || 0;
    if (phase === PlantPhase.DEAD) return PHASE_NAMES[PlantPhase.DEAD] || '枯死';

    const phases = getPlantGrowPhases(plantId);
    const finalPhaseName = phases.length > 0 ? phases[phases.length - 1].name : '';
    if (phase === PlantPhase.MATURE) {
        return finalPhaseName || PHASE_NAMES[PlantPhase.MATURE] || '成熟';
    }

    const remaining = Number(matureInSec);
    const actualTotal = Number(actualGrowTime);
    const staticTotal = phases.reduce((sum, item) => sum + item.durationSec, 0);
    const hasTiming = matureInSec !== null && matureInSec !== undefined &&
        Number.isFinite(remaining) && Number.isFinite(actualTotal) && actualTotal > 0;

    if (phases.length === 0 || staticTotal <= 0 || !hasTiming) {
        return PHASE_NAMES[phase] || '';
    }
    if (remaining <= 0) return finalPhaseName || PHASE_NAMES[PlantPhase.MATURE] || '成熟';

    const elapsed = Math.max(0, actualTotal - remaining);
    const scale = actualTotal / staticTotal;
    let cumulative = 0;
    for (const item of phases) {
        if (item.durationSec <= 0) continue;
        cumulative += item.durationSec * scale;
        // 使用严格小于，走到阶段边界时立即进入下一阶段。
        if (elapsed < cumulative) return item.name;
    }

    return finalPhaseName || PHASE_NAMES[phase] || '';
}

/**
 * 获取植物的生长时间（秒）
 * @param {number} plantId - 植物ID
 */
function getPlantGrowTime(plantId) {
    return getPlantGrowPhases(plantId)
        .reduce((total, phase) => total + phase.durationSec, 0);
}

/**
 * 格式化时间
 * @param {number} seconds - 秒数
 */
function formatGrowTime(seconds) {
    if (seconds < 60) return `${seconds}秒`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}分钟`;
    const hours = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    return mins > 0 ? `${hours}小时${mins}分` : `${hours}小时`;
}

/**
 * 获取植物的收获经验
 * @param {number} plantId - 植物ID
 */
function getPlantExp(plantId) {
    const plant = plantMap.get(plantId);
    return plant ? plant.exp : 0;
}

// 图鉴映射表缓存（用于黄金变异果实名称查询）
let _illustratedSeedMap = null;
function getIllustratedSeedMap() {
    if (_illustratedSeedMap) return _illustratedSeedMap;
    try {
        const mapPath = path.join(getResourcePath('gameConfig'), 'illustrated_seed_map.json');
        if (fs.existsSync(mapPath)) {
            _illustratedSeedMap = JSON.parse(fs.readFileSync(mapPath, 'utf-8'));
        }
    } catch (e) {}
    return _illustratedSeedMap;
}

/**
 * 根据果实ID获取植物名称
 * @param {number} fruitId - 果实ID
 */
function getFruitName(fruitId) {
    const nid = Number(fruitId) || 0;
    let plant = fruitToPlant.get(nid);
    // 超变果实 ID (104xxxx) 回退到种子ID (102xxxx)
    if (!plant && nid >= 100000) {
        plant = fruitToPlant.get(nid - 20000);
        if (!plant) plant = fruitToPlant.get(nid - 100000);
    }
    if (plant) return plant.name;

    // 从 illustrated_seed_map 查名称（不限 ID 范围）
    {
        const seedMap = getIllustratedSeedMap();
        if (seedMap) {
            const entry = seedMap[String(nid)];
            if (entry && entry.name) return entry.name;
            for (const key of Object.keys(seedMap)) {
                const e = seedMap[key];
                if (Number(e.fruitId) === nid && e.name) return e.name;
                if (Number(e.seedId) === nid && e.name) return e.name;
            }
        }
    }

    return `果实${nid}`;
}

/**
 * 根据果实ID获取植物信息
 * @param {number} fruitId - 果实ID
 */
function getPlantByFruitId(fruitId) {
    let plant = fruitToPlant.get(fruitId);
    // 超变果实 ID (104xxxx) 回退到种子ID (102xxxx)
    if (!plant && fruitId >= 100000) {
        // 1040167 → 1020167 (种子ID)
        plant = fruitToPlant.get(fruitId - 20000);
        if (!plant) {
            // 1040167 → 40167 (普通果实ID)
            plant = fruitToPlant.get(fruitId - 100000);
        }
    }
    return plant;
}

/**
 * 获取所有种子信息（用于备选）
 */
function getAllSeeds() {
    return Array.from(seedToPlant.values()).map(p => ({
        seedId: p.seed_id,
        name: p.name,
        requiredLevel: Number(p.land_level_need) || 0,
        price: getSeedPrice(p.seed_id),
        image: getSeedImageBySeedId(p.seed_id),
    }));
}

function getCategorizedSeedImageById(targetId, category) {
    const id = Number(targetId) || 0;
    if (id <= 0) return '';

    const normalizedCategory = normalizeSeedImageCategory(category);
    if (!normalizedCategory) return '';
    const direct = itemIconImageMap.get(id);
    if (direct) return direct;
    if (normalizedCategory === 'crop') {
        const plant = plantMap.get(id) || seedToPlant.get(id) || fruitToPlant.get(id);
        return itemIconImageMap.get(Number(plant?.seed_id)) || '';
    }
    // 超变图鉴由调用方继续尝试明确的果实/展示 ID，不按末四位猜测普通作物。
    return '';
}

function getMappedSeedImage(targetId, category = '') {
    const id = Number(targetId) || 0;
    if (id <= 0) return '';

    const direct = getCategorizedSeedImageById(id, category) || itemIconImageMap.get(id);
    if (direct) return direct;

    // Internal plant, seed and fruit IDs are linked explicitly in Plant.json.
    const plant = plantMap.get(id) || seedToPlant.get(id) || fruitToPlant.get(id);
    for (const candidateId of [plant?.seed_id, plant?.fruit?.id]) {
        const image = itemIconImageMap.get(Number(candidateId));
        if (image) return image;
    }

    // Use declared display IDs, never the legacy image URL or guessed suffixes.
    const seedMap = getIllustratedSeedMap();
    const entry = seedMap && (seedMap[String(id)] || Object.values(seedMap).find(row =>
        Number(row.seedId) === id || Number(row.fruitId) === id));
    if (entry) {
        const ids = entry.category === 'mutant'
            ? [entry.fruitId, entry.displayId, entry.id, entry.seedId]
            : [entry.seedId, entry.fruitId, entry.id, entry.displayId];
        for (const candidateId of ids) {
            const image = itemIconImageMap.get(Number(candidateId));
            if (image) return image;
        }
    }

    const asset = String(itemInfoMap.get(id)?.asset_name || '').trim();
    return seedAssetImageMap.get(asset) || '';
}

function getSeedImageBySeedId(seedId, category = '') {
    return getMappedSeedImage(seedId, category);
}

function getItemImageById(itemId) {
    return getMappedSeedImage(itemId);
}

// ============ 物品分类映射表 ============
let itemTypesMap = null;  // id -> { id, name, category }

function getItemCategoryById(itemId) {
    const id = Number(itemId) || 0;
    if (!itemTypesMap) {
        try {
            const mapPath = path.join(getResourcePath('gameConfig'), 'itemTypes.json');
            if (fs.existsSync(mapPath)) {
                itemTypesMap = JSON.parse(fs.readFileSync(mapPath, 'utf-8'));
                console.warn(`[配置] 已加载物品分类映射表 (${Object.keys(itemTypesMap).length} 项)`);
            }
        } catch (e) {
            console.warn('[配置] 加载 itemTypes.json 失败:', e.message);
        }
    }
    const entry = itemTypesMap && itemTypesMap[String(id)];
    if (entry && entry.category) return entry.category;

    // 新活动种子经常先进入 Plant/ItemInfo，静态 itemTypes.json 会晚一个版本。
    // 用当前配置动态兜底，避免真实背包种子因为旧分类表缺少 ID 而被过滤掉。
    const item = itemInfoMap.get(id);
    if (Number(item && item.type) === 5 || seedToPlant.has(id)) return 'seed';
    return null;
}

function reloadItemTypes() {
    itemTypesMap = null;  // 下次访问时重新加载
}

function getItemById(itemId) {
    return itemInfoMap.get(Number(itemId) || 0);
}

function parseSells(value) {
    return String(value || '')
        .split(';')
        .map(part => part.trim())
        .filter(Boolean)
        .map((part) => {
            const [currencyId, price] = part.split(':');
            return { currencyId: Number(currencyId) || 0, price: Number(price) || 0 };
        })
        .filter(item => item.currencyId > 0 && item.price > 0);
}

/**
 * 自动出售只使用无条件售价。带 sell_cond 的条件售价必须有服务端活动状态确认，
 * 本地状态不明确时保持不出售，避免误卖活动果实。
 */
function getEffectiveSellInfo(itemOrId, context = {}) {
    const item = typeof itemOrId === 'number' ? getItemById(itemOrId) : itemOrId;
    if (!item) return { sellable: false, status: 'unavailable', condition: null, sells: [] };
    const configured = parseSells(item.sells);
    const condition = String(item.sell_cond || '').trim();
    const conditional = parseSells(item.cond_sells);

    if (condition && conditional.length > 0 && isSellConditionSatisfied(condition, context)) {
        return { sellable: true, status: 'available', condition, sells: conditional };
    }
    if (configured.length > 0) {
        return { sellable: true, status: 'available', condition: condition || null, sells: configured };
    }
    if (condition && conditional.length > 0) {
        return { sellable: false, status: 'conditional', condition, sells: [] };
    }
    // 旧配置只有 price_id/price；没有条件字段时仍兼容普通果实出售。
    const itemType = Number(item.type) || 0;
    const configuredLegacyCurrency = Number(item.price_id) || 0;
    // Some newly published seed/fruit rows contain the correct sale price but
    // omit both `sells` and `price_id`. In the game these two item types are
    // still sold for gold, so keep the inventory UI and auto-sell compatible
    // with partially synchronized ItemInfo data. Conditional items are kept
    // fail-closed by the `!item.sell_cond` check below.
    const legacyCurrency = configuredLegacyCurrency > 0
        ? configuredLegacyCurrency
        : (itemType === 5 || itemType === 6 ? 1001 : 0);
    const legacyPrice = Number(item.price) || 0;
    if (!item.sell_cond && legacyCurrency > 0 && legacyPrice > 0) {
        return {
            sellable: true,
            status: 'legacy_available',
            sells: [{ currencyId: legacyCurrency, price: legacyPrice }],
        };
    }
    return { sellable: false, status: 'unavailable', condition: condition || null, sells: [] };
}

function getSeedPrice(seedId) {
    const item = seedItemMap.get(Number(seedId) || 0);
    return item ? (Number(item.price) || 0) : 0;
}

function getFruitPrice(fruitId) {
    const item = itemInfoMap.get(Number(fruitId) || 0);
    return item ? (Number(item.price) || 0) : 0;
}

function getAllPlants() {
    return Array.from(plantMap.values());
}

function getMutantEffectById(mutantConfigId) {
    const id = Number(mutantConfigId) || 0;
    if (id <= 0) return null;
    const canonicalId = id;
    const effect = mutantEffectMap.get(canonicalId);
    if (effect) return { ...effect, id, canonicalId };
    return {
        id,
        canonicalId,
        name: `变异#${id}`,
        fruitName: '',
        effectType: 0,
        param: 0,
        tips: '',
        desc: '',
        effectLabel: '',
        image: mutantEffectImageMap.get(id) || '',
    };
}

function getMutantEffectsByIds(mutantConfigIds) {
    const uniqueIds = [...new Set(
        (Array.isArray(mutantConfigIds) ? mutantConfigIds : [])
            .map(id => Number(id) || 0)
            .filter(id => id > 0),
    )];
    return uniqueIds.map(getMutantEffectById).filter(Boolean);
}

// 启动时加载配置
loadConfigs();

const shopGoodsMap = new Map(require('../gameConfig/Goods.json').map(row => [row.id, row]));
function getShopGoodsById(id) { return shopGoodsMap.get(Number(id)); }

module.exports = {
    getShopGoodsById,
    loadConfigs,
    getAllPlants,
    getAllSeeds,
    // 等级经验
    getLevelExpTable,
    getLevelExpProgress,
    // 植物配置
    getPlantById,
    getPlantBySeedId,
    getPlantName,
    getPlantNameBySeedId,
    getPlantGrowPhases,
    resolvePlantPhaseName,
    getPlantGrowTime,
    getPlantExp,
    formatGrowTime,
    // 果实配置
    getFruitName,
    getPlantByFruitId,
    getItemById,
    parseSells,
    getEffectiveSellInfo,
    getItemImageById,
    getSeedPrice,
    getFruitPrice,
    getMutantEffectById,
    getMutantEffectsByIds,
    getSeedImageBySeedId,
    getCategorizedSeedImageById,
    getIllustratedSeedMap,
    // 物品分类映射表
    getItemCategoryById,
    reloadItemTypes,
    _test: {
        isImageReferenceAvailable,
        normalizeSeedImageCategory,
        parseSeedImageId,
    },
};
