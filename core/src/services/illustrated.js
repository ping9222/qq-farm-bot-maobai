const { getResourcePath } = require('../config/runtime-paths');
const {
    getCategorizedSeedImageById,
    getFruitPrice,
    getItemById,
    getItemImageById,
    getPlantByFruitId,
    getSeedImageBySeedId,
    loadConfigs,
} = require('../config/gameConfig');
const fs = require('fs');
const path = require('path');

const ATTRIBUTE_META = {
    1001: { name: '收获经验加成', order: 1, format: value => `${trimPercent(value / 100)}%`, sentence: value => `收获经验加成+${trimPercent(value / 100)}%` },
    1002: { name: '节省10%肥料触发率', order: 3, format: value => `${trimPercent(value / 100)}%`, sentence: value => `有${trimPercent(value / 100)}%概率节省10%肥料` },
    1003: { name: '黄金产量固增', order: 4, format: value => `+${value}`, sentence: value => `黄金果实产量+${value}个` },
    1004: { name: '偷菜额外翻倍触发率', order: 2, format: value => `${trimPercent(value / 100)}%`, sentence: value => `有${trimPercent(value / 100)}%概率偷菜数量*2倍` },
};

const ATTRIBUTE_NAME_TO_ID = {
    '收获经验加成': 1001,
    '节省10%肥料': 1002,
    '黄金产量固增': 1003,
    '偷菜额外翻倍': 1004,
};

function trimPercent(value) {
    return Number(Number(value || 0).toFixed(2)).toString();
}

let _illustratedStaticConfig = null;
function readIllustratedConfigFile(fileName, fallback) {
    try {
        const filePath = path.join(getResourcePath('gameConfig'), 'illustrated', fileName);
        if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    } catch (_) { }
    return fallback;
}

function loadIllustratedStaticConfig() {
    if (_illustratedStaticConfig) return _illustratedStaticConfig;
    const normal = readIllustratedConfigFile('normal-levels.json', {});
    const mutant = readIllustratedConfigFile('mutant-levels.json', {});
    const capturedMutantBonuses = readIllustratedConfigFile('mutant-bonuses.json', {});
    const buffs = readIllustratedConfigFile('buff-config.json', []);
    const catalog = readIllustratedConfigFile('catalog.json', []);
    const catalogByParam = new Map();
    for (const entry of (Array.isArray(catalog) ? catalog : [])) {
        const param = Number(entry && entry.param) || 0;
        if (param > 0) catalogByParam.set(param, entry);
    }
    _illustratedStaticConfig = {
        cropLevels: Array.isArray(normal.levels) ? normal.levels : [],
        mutantLevels: Array.isArray(mutant.levels) ? mutant.levels : [],
        capturedMutantBonuses,
        buffs: Array.isArray(buffs) ? buffs : [],
        catalogByParam,
    };
    return _illustratedStaticConfig;
}

function normalizeAttribute(raw) {
    const id = decodedNumber(decodedField(raw, 'id', 'id'));
    const value = decodedNumber(decodedField(raw, 'value', 'value'));
    const meta = ATTRIBUTE_META[id] || { name: `属性#${id}`, order: 99, format: v => String(v), sentence: v => `属性#${id} ${v}` };
    return {
        id,
        name: meta.name,
        rawValue: value,
        displayValue: meta.format(value),
        displayText: meta.sentence(value),
        order: meta.order,
    };
}

function normalizeAttributes(list) {
    return (Array.isArray(list) ? list : [])
        .map(normalizeAttribute)
        .filter(item => item.id > 0)
        .sort((a, b) => a.order - b.order);
}

function deriveMutantAttributes(level, onlyChanged = false) {
    const { buffs } = loadIllustratedStaticConfig();
    const targetLevel = Math.max(0, Number(level) || 0);
    const selected = new Map();
    for (const buff of buffs) {
        if (buff.source_type !== '超变升级') continue;
        const buffLevel = Number(buff.source_param) || 0;
        if ((onlyChanged && buffLevel !== targetLevel) || (!onlyChanged && buffLevel > targetLevel)) continue;
        const id = ATTRIBUTE_NAME_TO_ID[buff.attr_id];
        if (!id) continue;
        const previous = selected.get(id);
        if (!previous || previous.level <= buffLevel) {
            selected.set(id, { id, value: Number(buff.attr_value) || 0, level: buffLevel });
        }
    }
    return normalizeAttributes([...selected.values()]);
}

function parseGrowTimeSeconds(growPhases) {
    return String(growPhases || '')
        .split(';')
        .reduce((total, phase) => {
            const separator = phase.lastIndexOf(':');
            if (separator < 0) return total;
            const seconds = Number(phase.slice(separator + 1));
            return total + (Number.isFinite(seconds) && seconds > 0 ? seconds : 0);
        }, 0);
}

function getIllustratedItemDetails(ref, category) {
    const fruitId = Number(ref.fruitId || ref.id || ref.displayId) || 0;
    const seedId = Number(ref.seedId) || 0;
    const plant = (_plantBySeedMap && _plantBySeedMap[String(seedId)])
        || (_plantByIdMap && _plantByIdMap[String(seedId)])
        || getPlantByFruitId(fruitId)
        || (category === 'mutant' ? getMutantNormalPlantData(ref) : null);
    const fruitItem = getItemById(fruitId) || {};
    const fruitCount = Number(plant && plant.fruit && plant.fruit.count) || 0;
    const fruitPrice = getFruitPrice(fruitId) || Number(fruitItem.price) || 0;
    const seasons = Number(plant && plant.seasons) || 1;
    const itemType = Number(fruitItem.type) || 0;
    const { catalogByParam } = loadIllustratedStaticConfig();
    const catalogEntry = catalogByParam.get(fruitId)
        || catalogByParam.get(Number(ref.id) || 0)
        || catalogByParam.get(Number(ref.displayId) || 0);
    let fruitType = String(catalogEntry && catalogEntry.type) || (category === 'mutant' ? '活动果实' : '普通果实');
    if (category === 'mutant' && String(ref.name || fruitItem.name || '').startsWith('黄金·')) fruitType = '黄金果实';
    else if (category === 'mutant' && itemType === 18) fruitType = '装扮果实';
    return {
        fruitType,
        growTimeSeconds: parseGrowTimeSeconds(plant && plant.grow_phases),
        fruitPrice,
        seasons,
        fruitCount,
        incomePerSeason: fruitPrice * fruitCount,
        sort: Number(catalogEntry && catalogEntry.sort) || Number(ref.sort) || Number.MAX_SAFE_INTEGER,
    };
}

// 线上图鉴数据映射表
let _onlineSeedMap = null;
function loadOnlineSeedMap() {
    if (_onlineSeedMap) return;
    _onlineSeedMap = {};
    try {
        const mapPath = path.join(getResourcePath('gameConfig'), 'illustrated_seed_map.json');
        if (fs.existsSync(mapPath)) {
            const raw = fs.readFileSync(mapPath, 'utf-8');
            _onlineSeedMap = JSON.parse(raw);
        }
    } catch (e) {
        // ignore
    }
}

// 加载植物配置
let _plantBySeedMap = null;
let _plantByIdMap = null;
function loadPlantMap() {
    if (_plantBySeedMap && _plantByIdMap) return;
    _plantBySeedMap = {};
    _plantByIdMap = {};
    try {
        const plantPath = path.join(getResourcePath('gameConfig'), 'Plant.json');
        if (fs.existsSync(plantPath)) {
            const plants = JSON.parse(fs.readFileSync(plantPath, 'utf-8'));
            for (const p of plants) {
                if (p.id) {
                    _plantByIdMap[String(p.id)] = p;
                }
                if (p.seed_id) {
                    _plantBySeedMap[String(p.seed_id)] = p;
                }
            }
        }
    } catch (e) {
        // ignore
    }
}

// 从普通作物获取变异作物的经验/生长时间
function getMutantNormalPlantData(ref) {
    if (!_plantBySeedMap) return null;
    const direct = _plantBySeedMap[String(ref.seedId)];
    if (direct) return direct;
    const normalSeedId = ref.seedId >= 100000
        ? 20000 + (ref.seedId % 10000)
        : 20000 + (ref.id % 10000);
    return _plantBySeedMap[String(normalSeedId)] || null;
}

function getIllustratedCoverImage(ref, category) {
    const ids = [...new Set([
        Number(ref && ref.seedId) || 0,
        Number(ref && ref.id) || 0,
        Number(ref && ref.fruitId) || 0,
        Number(ref && ref.displayId) || 0,
        Number(ref && ref.rawId) || 0,
    ].filter(id => id > 0))];
    for (const id of ids) {
        const image = getCategorizedSeedImageById(id, category);
        if (image) return image;
    }
    for (const id of ids) {
        const image = getItemImageById(id);
        if (image) return image;
    }
    return getSeedImageBySeedId(ids[0], category) || '';
}

// 统一的图鉴 enrich：只保留封面、等级和经验，不再生成生长阶段数据。
function enrichMutantItem(ref, category = ref.category || 'mutant') {
    const tierNames = { 1: '普通', 2: '★稀有', 3: '★珍品', 4: '★天工' };
    const seedId = ref.seedId;
    const seedItem = getItemById(seedId) || {};
    let plantData = _plantBySeedMap ? _plantBySeedMap[String(seedId)] : null;
    if (!plantData) plantData = getMutantNormalPlantData(ref);
    const exp = plantData ? (plantData.exp || 0) : 0;
    const currentLevel = Number(seedItem.level)
        || Number(ref.seedLevel)
        || Number(ref.requiredLevel)
        || Number(ref.level)
        || 1;
    const base = {
        id: ref.id, rawId: ref.rawId || ref.id, fruitId: ref.fruitId || ref.id,
        seedId: ref.seedId, displayId: ref.displayId || ref.id,
        // 超变名称以图鉴映射为准；普通植物数据只用于补充等级和经验，不能覆盖“黄金·”等超变名称。
        name: ref.name || (plantData && plantData.name) || String(seedItem.name || '').replace(/种子$/, ''),
        image: getIllustratedCoverImage(ref, category),
        level: currentLevel, layer: Number(seedItem.layer) || ref.layer || 0,
        category, illustratedTier: ref.illustratedTier || 1,
        illustratedGrade: ref.illustratedGrade || ref.illustratedTier || 1,
        tierName: tierNames[ref.illustratedTier] || '普通',
        rewardScore: ref.rewardScore || 0, seedLevel: currentLevel,
        requiredLevel: currentLevel,
        exp,
    };
    return { ...base, ...getIllustratedItemDetails(base, category) };
}

// 用 ref + 服务端状态组装完整条目
function buildItemFromRef(ref, unlocked, plantedCount, harvestCount, hasReward, category, userLevel) {
    const enriched = enrichMutantItem(ref, category || ref.category || 'mutant');
    const tierNames = { 1: '普通', 2: '★稀有', 3: '★珍品', 4: '★天工' };
    return {
        ...enriched,
        category: category || enriched.category,
        unlocked: !!unlocked,
        plantedCount: Number(plantedCount) || 0,
        harvestCount: Number(harvestCount) || 0,
        hasReward: !!hasReward,
        canBuy: category === 'mutant'
            ? false
            : (!unlocked && enriched.requiredLevel <= userLevel && ref.price > 0 && ref.goodsId > 0),
        goodsId: ref.goodsId || 0,
        price: ref.price || 0,
        rewardScore: unlocked && !ref.rewardScore
            ? (ref.illustratedTier === 4 ? 200 : ref.illustratedTier === 3 ? 80 : ref.illustratedTier === 2 ? 40 : 10)
            : ref.rewardScore,
    };
}

function resolveIllustratedTier(value, rewardScore = 0) {
    const tier = Number(value) || 0;
    if (tier >= 1 && tier <= 4) return tier;

    const score = Number(rewardScore) || 0;
    if (score >= 200) return 4;
    if (score >= 80) return 3;
    if (score >= 40) return 2;
    return 1;
}

// 无 ref 时仍以服务器品级为准，避免新图鉴条目全部显示成 1 品。
function fallbackItem(protoSeedId, item, category = 'crop') {
    const seedPlant = _plantBySeedMap && _plantBySeedMap[String(protoSeedId)];
    const inputItem = getItemById(protoSeedId) || {};
    const plant = seedPlant
        || (_plantByIdMap && _plantByIdMap[String(protoSeedId)])
        || getPlantByFruitId(protoSeedId);
    const fruitId = Number(plant && plant.fruit && plant.fruit.id) || protoSeedId;
    // 新条目尚未进入静态映射时，也可使用 Plant 的明确编号关系。
    // 超变封面使用其果实编号，避免显示为普通种子。
    const seedId = category === 'mutant' ? fruitId : Number(plant && plant.seed_id) || protoSeedId;
    const seedItem = getItemById(seedId) || inputItem;
    const currentLevel = Number(seedItem.level)
        || Number(plant && plant.land_level_need)
        || 1;
    const name = String((seedPlant && seedPlant.name) || inputItem.name || (plant && plant.name) || seedItem.name || `种子 #${protoSeedId}`)
        .replace(/种子$/, '');
    const illustratedTier = resolveIllustratedTier(item.illustrated_tier, item.reward_score);
    const tierNames = { 1: '普通', 2: '★稀有', 3: '★珍品', 4: '★天工' };
    const base = {
        id: fruitId, rawId: protoSeedId, fruitId,
        seedId, displayId: fruitId,
        unlocked: !!item.unlocked, plantedCount: 0,
        harvestCount: 0,
        name,
        image: getIllustratedCoverImage({ seedId, fruitId }, category) || null,
        level: currentLevel, layer: Number(seedItem.layer) || 0, category, illustratedTier,
        illustratedGrade: Number(item.illustrated_grade) || illustratedTier,
        tierName: tierNames[illustratedTier], rewardScore: Number(item.reward_score) || 0, hasReward: !!item.has_reward,
        canBuy: false, goodsId: 0, price: Number(seedItem.price) || 0,
        seedLevel: currentLevel, requiredLevel: currentLevel,
        exp: plant ? plant.exp || 0 : 0,
    };
    return { ...base, ...getIllustratedItemDetails(base, category) };
}

// 从 seed_map 动态提取所有超变条目（优先使用 104XXXX 格式 key，去重）
function getMutantEntriesFromMap() {
    loadOnlineSeedMap();
    if (!_onlineSeedMap) return [];
    const result = [];
    const seenBaseIds = new Set();
    const allMutantKeys = Object.keys(_onlineSeedMap).filter(k => _onlineSeedMap[k].category === 'mutant');
    const goldenKeys = allMutantKeys.filter(k => Number(k) >= 100000);
    const specialIds = [204002, 204003, 40804];
    const specialKeys = allMutantKeys.filter(k => specialIds.includes(Number(k)));
    const restKeys = allMutantKeys.filter(k => !goldenKeys.includes(k) && !specialKeys.includes(k));
    for (const keys of [goldenKeys, specialKeys, restKeys]) {
        for (const key of keys) {
            const ref = _onlineSeedMap[key];
            const baseId = ref.seedId >= 100000 ? ref.seedId % 10000 : ref.id % 10000;
            if (!seenBaseIds.has(baseId)) {
                seenBaseIds.add(baseId);
                result.push(ref);
            }
        }
    }
    return result;
}

function decodedField(item, snakeName, camelName) {
    if (!item || typeof item !== 'object') return undefined;
    if (Object.prototype.hasOwnProperty.call(item, snakeName)) return item[snakeName];
    return item[camelName];
}

function decodedNumber(value) {
    if (value === undefined || value === null || value === '') return 0;
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (typeof value === 'bigint') return Number(value);
    if (value && typeof value.toNumber === 'function') return Number(value.toNumber()) || 0;
    if (value && typeof value.toString === 'function') return Number(value.toString()) || 0;
    return Number(value) || 0;
}

function decodedBoolean(value) {
    return value === true || decodedNumber(value) === 1;
}

// 当前线上协议：field 2 是图鉴品质，field 3 是账号解锁状态，field 5 是卡片显示的“几品”。
// protobufjs keepCase=true 时通常返回下划线字段，同时兼容测试或旧缓存里的 camelCase。
function normalizeIllustratedServerItem(item) {
    return {
        ...item,
        seed_id: decodedNumber(decodedField(item, 'seed_id', 'seedId')),
        illustrated_tier: decodedNumber(decodedField(item, 'illustrated_tier', 'illustratedTier')),
        illustrated_grade: decodedNumber(
            decodedField(item, 'illustrated_grade', 'illustratedGrade')
            ?? decodedField(item, 'harvest_count', 'harvestCount'),
        ),
        unlocked: decodedBoolean(decodedField(item, 'unlocked', 'unlocked')),
        reward_score: decodedNumber(decodedField(item, 'reward_score', 'rewardScore')),
        has_reward: decodedBoolean(decodedField(item, 'has_reward', 'hasReward')),
    };
}

function isSameIllustratedCategory(ref, category) {
    if (!category) return true;
    const refCategory = String(ref && ref.category || '');
    if (category === 'mutant') return refCategory === 'mutant' || refCategory === 'golden_mutant';
    return refCategory === category;
}

// 服务端有些特殊超变返回内部植物 ID（102/112xxxx），本地图鉴使用果实 ID（204/104xxxx）。
// 通过 Plant.json 的 fruit.id 建立别名，只用于定位展示资料，不参与解锁判断。
function findOnlineSeedRef(serverSeedId, category) {
    const id = Number(serverSeedId) || 0;
    if (!_onlineSeedMap || id <= 0) return null;

    const direct = _onlineSeedMap[String(id)];
    if (direct && isSameIllustratedCategory(direct, category)) return direct;

    const candidateIds = new Set([id]);
    const plant = (_plantByIdMap && _plantByIdMap[String(id)])
        || (_plantBySeedMap && _plantBySeedMap[String(id)]);
    if (plant) {
        if (plant.id) candidateIds.add(Number(plant.id));
        if (plant.seed_id) candidateIds.add(Number(plant.seed_id));
        if (plant.fruit && plant.fruit.id) candidateIds.add(Number(plant.fruit.id));
    }

    for (const ref of Object.values(_onlineSeedMap)) {
        if (!ref || !isSameIllustratedCategory(ref, category)) continue;
        const refIds = [ref.id, ref.rawId, ref.seedId, ref.fruitId, ref.displayId]
            .map(Number)
            .filter(value => value > 0);
        if (refIds.some(value => candidateIds.has(value))) return ref;
    }
    return null;
}

function buildServerIllustratedItem(rawItem, category, userLevel) {
    const item = normalizeIllustratedServerItem(rawItem);
    const seedId = item.seed_id;
    const ref = findOnlineSeedRef(seedId, category);
    if (ref) {
        const serverRef = {
            ...ref,
            illustratedTier: item.illustrated_tier || ref.illustratedTier,
            illustratedGrade: item.illustrated_grade || item.illustrated_tier || ref.illustratedTier,
            rewardScore: item.reward_score || ref.rewardScore,
        };
        return buildItemFromRef(
            serverRef,
            item.unlocked,
            0,
            0,
            item.has_reward,
            category,
            userLevel,
        );
    }
    return fallbackItem(seedId, item, category);
}

function normalizeReward(raw) {
    const id = decodedNumber(decodedField(raw, 'id', 'id'));
    const count = decodedNumber(decodedField(raw, 'count', 'count'));
    const info = getItemById(id) || {};
    return { id, count, name: info.name || (id === 1002 ? '点券' : `物品#${id}`) };
}

function getLevelSource(category, levelReply) {
    const config = loadIllustratedStaticConfig();
    const serverLevels = levelReply && Array.isArray(levelReply.levels) ? levelReply.levels : [];
    if (serverLevels.length > 0) {
        return serverLevels.map(level => ({
            level: decodedNumber(level.level),
            requiredPoints: decodedNumber(decodedField(level, 'required_points', 'requiredPoints')),
            rewards: (Array.isArray(level.rewards) ? level.rewards : []).map(normalizeReward),
            rewardClaimed: decodedBoolean(decodedField(level, 'reward_claimed', 'rewardClaimed')),
            fromServer: true,
        }));
    }
    const staticLevels = category === 'mutant' ? config.mutantLevels : config.cropLevels;
    return staticLevels.map(level => ({
        level: Number(level.level) || 0,
        requiredPoints: Number(level.requiredPoints) || 0,
        rewards: (Array.isArray(level.rewards) ? level.rewards : []).map(normalizeReward),
        rewardClaimed: false,
        fromServer: false,
    }));
}

function calculateIllustratedLevel(levels, points) {
    let level = 0;
    for (const entry of levels) {
        if (points >= entry.requiredPoints) level = Math.max(level, entry.level);
        else break;
    }
    return level;
}

function buildBookPanel(category, listReply, levelReply, items) {
    const levelsSource = getLevelSource(category, levelReply);
    const listLevel = decodedNumber(listReply && listReply.level);
    const levelListLevel = decodedNumber(levelReply && decodedField(levelReply, 'current_level', 'currentLevel'));
    const listPoints = decodedNumber(listReply && decodedField(listReply, 'current_score', 'currentScore'));
    const levelListPoints = decodedNumber(levelReply && decodedField(levelReply, 'current_points', 'currentPoints'));
    const fallbackPoints = items.filter(item => item.unlocked).reduce((sum, item) => sum + (Number(item.rewardScore) || 0), 0);
    const currentPoints = listPoints || levelListPoints || fallbackPoints;
    const currentLevel = listLevel || levelListLevel || calculateIllustratedLevel(levelsSource, currentPoints);
    const nextEntry = levelsSource.find(entry => entry.level === currentLevel + 1);
    const directNextPoints = decodedNumber(listReply && decodedField(listReply, 'next_score', 'nextScore'));
    const nextLevelPoints = directNextPoints || (nextEntry ? nextEntry.requiredPoints : currentPoints);
    const currentAttributesRaw = listReply && decodedField(listReply, 'current_attributes', 'currentAttributes');
    const nextAttributesRaw = listReply && decodedField(listReply, 'next_level_attributes', 'nextLevelAttributes');
    const currentBonuses = category === 'mutant'
        ? (normalizeAttributes(currentAttributesRaw).length > 0 ? normalizeAttributes(currentAttributesRaw) : deriveMutantAttributes(currentLevel))
        : [];
    const nextLevelBonuses = category === 'mutant'
        ? (normalizeAttributes(nextAttributesRaw).length > 0 ? normalizeAttributes(nextAttributesRaw) : deriveMutantAttributes(currentLevel + 1, true))
        : [];
    const levels = levelsSource.map(entry => {
        const reached = currentPoints >= entry.requiredPoints;
        const claimed = !!entry.rewardClaimed;
        const attributes = category === 'mutant' ? deriveMutantAttributes(entry.level, true) : [];
        return {
            type: category,
            typeValue: category === 'mutant' ? 2 : 1,
            level: entry.level,
            score: entry.requiredPoints,
            reached,
            claimed,
            claimable: entry.rewards.length > 0 && reached && !claimed,
            status: claimed ? 1 : reached ? 2 : 0,
            rewards: entry.rewards,
            attributes,
            attributeText: attributes.map(item => item.displayText).join('、'),
        };
    });
    const unlocked = items.filter(item => item.unlocked).length;
    const canBuy = items.filter(item => item.canBuy).length;
    return {
        type: category,
        typeValue: category === 'mutant' ? 2 : 1,
        level: currentLevel,
        currentScore: currentPoints,
        nextScore: nextLevelPoints,
        progress: nextLevelPoints > 0 ? Math.min(100, Math.max(0, currentPoints / nextLevelPoints * 100)) : 100,
        maxLevel: levels.length > 0 ? levels[levels.length - 1].level : currentLevel,
        hasLevelReward: levels.some(entry => entry.claimable),
        currentBonuses,
        nextLevelBonuses,
        total: items.length,
        unlocked,
        locked: Math.max(0, items.length - unlocked),
        canBuy,
        levels,
    };
}

async function fetchIllustratedLevelList(sendMsgAsync, types, illustratedType) {
    if (!types.GetIllustratedLevelListV2Request || !types.GetIllustratedLevelListV2Reply) return null;
    try {
        const body = types.GetIllustratedLevelListV2Request.encode(
            types.GetIllustratedLevelListV2Request.create({ illustrated_type: illustratedType }),
        ).finish();
        const reply = await sendMsgAsync('gamepb.illustratedpb.IllustratedService', 'GetIllustratedLevelListV2', body);
        return types.GetIllustratedLevelListV2Reply.decode(reply.body);
    } catch (_) {
        return null;
    }
}

/**
 * 获取图鉴列表
 * @param {string} accountToken - 账号令牌
 * @param {boolean} refresh - 是否刷新缓存
 * @param {number} tabType - 标签页: 0=全部, 1=作物图鉴, 2=超变图鉴
 */
async function getIllustratedList(accountToken, refresh = false, tabType = 0) {
    const { sendMsgAsync } = require('../utils/network');
    const { types } = require('../utils/proto');
    const { log } = require('../utils/utils');

    try {
        if (refresh) {
            // 用户替换配置或新增图片后，刷新按钮必须重新扫描本地配置与图片目录。
            _onlineSeedMap = null;
            _plantBySeedMap = null;
            _plantByIdMap = null;
            _illustratedStaticConfig = null;
            loadConfigs();
        }
        loadOnlineSeedMap();
        loadPlantMap();

        const cropBody = types.GetIllustratedListV2Request.encode(
            types.GetIllustratedListV2Request.create({ refresh: !!refresh, illustrated_type: 1 }),
        ).finish();
        const cropReply = await sendMsgAsync('gamepb.illustratedpb.IllustratedService', 'GetIllustratedListV2', cropBody);
        const cropBuf = Buffer.isBuffer(cropReply.body) ? cropReply.body : Buffer.from(cropReply.body);
        let cropDecoded;
        try { cropDecoded = types.GetIllustratedListV2Reply.decode(cropBuf); }
        catch (_) { cropDecoded = manuallyDecodeIllustratedList(cropBuf); }

        const mutantBody = types.GetIllustratedListV2Request.encode(
            types.GetIllustratedListV2Request.create({ refresh: !!refresh, illustrated_type: 2 }),
        ).finish();
        const mutantReply = await sendMsgAsync('gamepb.illustratedpb.IllustratedService', 'GetIllustratedListV2', mutantBody);
        const mutantBuf = Buffer.isBuffer(mutantReply.body) ? mutantReply.body : Buffer.from(mutantReply.body);
        let mutantDecoded;
        try { mutantDecoded = types.GetIllustratedListV2Reply.decode(mutantBuf); }
        catch (_) { mutantDecoded = manuallyDecodeIllustratedList(mutantBuf); }

        const rawItems = Array.isArray(cropDecoded.items) ? cropDecoded.items : [];
        const rawMutantItems = Array.isArray(mutantDecoded.items) ? mutantDecoded.items : [];

        // 获取用户等级
        let userLevel = 80;
        try {
            const { statusData } = require('../services/status');
            if (statusData && statusData.level) {
                userLevel = Number(statusData.level) || 80;
            }
        } catch (e) { }

        const goldenMutantIds = [204002, 1040258, 49001, 1040257, 1040121, 1040261, 1040046, 1040256, 1040112, 1040416, 1041135, 1049001, 1040304, 1040109, 1040224, 204003, 1040184, 1040025, 1040249, 1040193, 1040167, 40804];
        const cropItems = rawItems
            .map(item => buildServerIllustratedItem(item, 'crop', userLevel));
        const mutantItems = rawMutantItems
            .map(item => buildServerIllustratedItem(item, 'mutant', userLevel))
            // 49002 不是超变条目，避免旧缓存误混入。
            .filter(item => Number(item.id) !== 49002);

        // 补充未在服务端返回的黄金变异（未解锁）
        const existIds = new Set(mutantItems.map(i => i.id));
        if (_onlineSeedMap) {
            for (const gid of goldenMutantIds) {
                const ref = _onlineSeedMap[String(gid)];
                if (ref && !existIds.has(gid)) {
                    const enriched = buildItemFromRef(ref, false, 0, 0, false, 'mutant', userLevel);
                    if (enriched) mutantItems.push({ ...enriched, unlocked: false, hasReward: false });
                }
            }
        }

        const items = [...cropItems, ...mutantItems];

        const [cropLevelReply, mutantLevelReply] = await Promise.all([
            fetchIllustratedLevelList(sendMsgAsync, types, 1),
            fetchIllustratedLevelList(sendMsgAsync, types, 2),
        ]);
        const cropPanel = buildBookPanel('crop', cropDecoded, cropLevelReply, cropItems);
        const mutantPanel = buildBookPanel('mutant', mutantDecoded, mutantLevelReply, mutantItems);
        const bookPanels = { crop: cropPanel, mutant: mutantPanel };
        const levelLists = {
            crop: { type: 'crop', typeValue: 1, levels: cropPanel.levels },
            mutant: { type: 'mutant', typeValue: 2, levels: mutantPanel.levels },
        };
        const tabItems = { crop: cropItems, mutant: mutantItems };
        const unlocked = items.filter(item => item.unlocked).length;
        const locked = items.length - unlocked;
        const canBuy = items.filter(item => item.canBuy).length;
        const planted = items.filter(item => item.plantedCount > 0).length;
        const claimable = items.filter(item => item.unlocked && item.hasReward).length;

        return {
            ok: true,
            data: {
                tabItems,
                items,
                summary: {
                    total: items.length,
                    unlocked,
                    locked,
                    planted,
                    claimable,
                    canBuy,
                    illustratedExp: cropPanel.currentScore,
                    illustratedLevel: cropPanel.level,
                    nextLevelExp: cropPanel.nextScore,
                },
                tabSummary: {
                    crop: { total: cropPanel.total, unlocked: cropPanel.unlocked, locked: cropPanel.locked, canBuy: cropPanel.canBuy },
                    mutant: { total: mutantPanel.total, unlocked: mutantPanel.unlocked, locked: mutantPanel.locked, canBuy: mutantPanel.canBuy },
                },
                bookPanels,
                levelLists,
                userLevel,
            },
        };
    } catch (e) {
        const msg = e.message || '';
        if (msg.includes('连接未打开') || msg.includes('账号未运行')) { return { ok: false, error: '账号未运行' }; }
        const friendlyMsg = msg.includes('1013002') || msg.includes('图鉴未解锁') ? '账号等级不足，无法显示图鉴' : (msg || '获取图鉴列表失败');
        return { ok: false, error: friendlyMsg };
    }
}

async function buyIllustratedSeed(accountToken, goodsId, price) {
    const { buyShopGoods } = require('./shop');
    return await buyShopGoods(goodsId, 1);
}

async function buyAllIllustratedSeeds(accountToken) {
    const result = await getIllustratedList(accountToken);
    if (!result.ok) return result;
    const buyable = (result.data?.items || []).filter(i => i.canBuy);
    if (buyable.length === 0) { return { ok: true, data: { successCount: 0, failCount: 0 } }; }
    let successCount = 0; let failCount = 0;
    for (const item of buyable) {
        try { const r = await buyIllustratedSeed(accountToken, item.goodsId, item.price); if (r.ok) successCount++; else failCount++; } catch (e) { failCount++; }
    }
    return { ok: true, data: { successCount, failCount } };
}

// XOR 密钥（2 字节循环），decodeF6NestedMsg 中用 firstByte 检测
// 作物图鉴响应用 [0xB9, 0x17]，超变图鉴响应用 [0xBA, 0x17]
const XOR_KEY_KEYS = [[0xB9, 0x17], [0xBA, 0x17]];

// 检测响应 body 使用的 XOR 密钥：看第一个 item 的 extra 字段第一字节
function detectXorKey(buf) {
    // 找到第一个 item (field 1, wt 2)
    let pos = 0;
    while (pos < buf.length) {
        const tag = buf[pos];
        const fn = tag >> 3;
        const wt = tag & 0x07;
        pos++;
        if (fn === 1 && wt === 2) {
            const r = readVarint(buf, pos);
            pos = r.nextPos;
            const itemBuf = buf.slice(pos, pos + r.value);
            // 在 item 中找 field 6 (extra)
            let ip = 0;
            while (ip < itemBuf.length) {
                const itag = itemBuf[ip];
                const ifn = itag >> 3;
                const iwt = itag & 0x07;
                ip++;
                if (ifn === 6 && iwt === 2) {
                    const ir = readVarint(itemBuf, ip);
                    ip = ir.nextPos;
                    // extra 内容的第一个字节即是加密后的 varint 首字节
                    if (ip < itemBuf.length) {
                        const fb = itemBuf[ip];
                        // 检查匹配哪个 XOR key
                        for (const k of XOR_KEY_KEYS) {
                            if (fb === k[0]) return [...k];
                        }
                    }
                    break;
                } else if (iwt === 0) {
                    const vr = readVarint(itemBuf, ip);
                    ip = vr.nextPos;
                } else if (iwt === 2) {
                    const vr = readVarint(itemBuf, ip);
                    ip = vr.nextPos + vr.value;
                } else break;
            }
            break;
        } else if (wt === 2) {
            const r = readVarint(buf, pos);
            pos = r.nextPos + r.value;
        } else break;
    }
    return [0xB9, 0x17]; // 默认
}

// 动态 XOR 读 varint
function xorReadVarint(buf, pos, xorKey, xorOffset = 0) {
    const startPos = pos;
    let scanPos = pos;
    while (scanPos < buf.length) {
        const b = buf[scanPos];
        scanPos++;
        if (!(b & 0x80)) break;
    }
    const byteCount = scanPos - startPos;
    const xorBytes = [];
    for (let i = 0; i < byteCount; i++) {
        xorBytes.push(buf[startPos + i] ^ xorKey[(xorOffset + i) % 2]);
    }
    let val = 0;
    for (let i = 0; i < byteCount; i++) {
        val |= (xorBytes[i] & 0x7F) << (i * 7);
    }
    return { value: val, nextPos: scanPos, byteCount };
}

// 普通 varint 读取（不解密，用于结构字段如 length）
function readVarint(buf, pos) {
    let val = 0; let shift = 0;
    while (pos < buf.length) {
        const b = buf[pos];
        val |= (b & 0x7F) << shift;
        shift += 7;
        pos++;
        if (!(b & 0x80)) break;
    }
    return { value: val, nextPos: pos };
}

function manuallyDecodeIllustratedList(buf) {
    const items = [];
    let pos = 0;
    // 检测 XOR 密钥
    const xorKey = detectXorKey(buf);
    // XOR 偏移计数器（在 body 范围内全局计数 value 字节）
    let xorOff = 0;
    while (pos < buf.length) {
        if (pos >= buf.length) break;
        const key = buf[pos];
        const fieldNum = key >> 3;
        const wireType = key & 0x07;
        pos += 1;
        if (wireType === 2) {
            const lenInfo = readVarint(buf, pos);
            const length = lenInfo.value;
            pos = lenInfo.nextPos;
            const inner = buf.slice(pos, pos + length);
            pos += length;
            if (fieldNum === 1) {
                const item = decodeIllustratedItem(inner, xorKey, xorOff);
                if (item) {
                    // 更新 xorOff 为 item 内部消耗的字节数
                    xorOff = item._xorEnd || xorOff;
                    items.push(item);
                }
            }
        } else { break; }
    }
    return { items };
}

// 解码单个 IllustratedItem
// xorKey: [key1, key2] 密钥
// xorOffset: 密钥在 item 内的起始偏移
function decodeIllustratedItem(buf, xorKey, xorOffset = 0) {
    const item = {
        seed_id: 0,
        illustrated_tier: 0,
        illustrated_grade: 0,
        unlocked: false,
        reward_score: 0,
        reward_info: null,
        has_reward: false,
        _extra: {},
    };
    let pos = 0;
    const xOff = xorOffset;
    while (pos < buf.length) {
        const key = buf[pos];
        const fieldNum = key >> 3;
        const wireType = key & 0x07;
        pos += 1;
        if (wireType === 0) {
            // 外层 item varint 不解密（raw 值直接匹配 seed_map）
            const r = readVarint(buf, pos);
            const val = r.value;
            pos = r.nextPos;
            item[`_f${  fieldNum}`] = val;
            switch (fieldNum) {
                case 1: item.seed_id = val; break;
                case 2: item.illustrated_tier = val; break;
                case 3: item.unlocked = val === 1; break;
                case 4: item.reward_score = val; break;
                case 5: item.illustrated_grade = val; break;
                case 7: item.has_reward = val === 1; break;
            }
        } else if (wireType === 2) {
            const lenInfo = readVarint(buf, pos);
            const length = lenInfo.value;
            pos = lenInfo.nextPos;
            const inner = buf.slice(pos, pos + length);
            pos += length;
            if (fieldNum === 6) item.reward_info = inner;
        } else { break; }
    }
    item._xorEnd = xOff;
    return item;
}

// 解码 f6 嵌套消息 (线上 IllustratedExtra { id=1, flag=2 })
// 规则：varint 第一字节匹配 xorKey[0] 则需要字节级 XOR 解密
function decodeF6NestedMsg(inner, xorKey, xorOffset = 0) {
    const extra = {};
    let pos = 0;
    let xOff = xorOffset;
    while (pos < inner.length) {
        const key = inner[pos];
        const fieldNum = key >> 3;
        const wireType = key & 0x07;
        pos += 1;
        if (wireType === 0) {
            // 判断是否需要 XOR：第一字节匹配 xorKey[0] 则 XOR
            const firstByte = inner[pos];
            const needsXor = (firstByte === xorKey[0]);
            let val;
            if (needsXor) {
                const r = xorReadVarint(inner, pos, xorKey, xOff);
                val = r.value;
                xOff += r.byteCount;
                pos = r.nextPos;
            } else {
                const r = readVarint(inner, pos);
                val = r.value;
                pos = r.nextPos;
            }
            if (fieldNum === 1) extra.id = val;
            else if (fieldNum === 2) extra.flag = val;
        } else {
            break;
        }
    }
    extra._xorEnd = xOff;
    return extra;
}

function decodeIllustratedExtra(buf) {
    if (!buf || buf.length === 0) return { panels: {}, levelLists: [] };
    const panels = {};
    const levelLists = [];
    let pos = 0;
    while (pos < buf.length) {
        const key = buf[pos];
        const fieldNum = key >> 3;
        const wireType = key & 0x07;
        pos += 1;
        if (wireType === 2) {
            let length = 0; let shift = 0;
            while (pos < buf.length) { const byte = buf[pos]; length |= (byte & 0x7F) << shift; shift += 7; pos += 1; if (!(byte & 0x80)) break; }
            const inner = buf.slice(pos, pos + length);
            pos += length;
            if (fieldNum === 1) continue;
            if (fieldNum >= 2) {
                try {
                    const panelInfo = tryDecodePanelField(fieldNum, inner);
                    if (panelInfo) {
                        if (panelInfo.type === 'panel') { const key = panelInfo.panelType || 'crop'; panels[key] = panelInfo.data; }
                        else if (panelInfo.type === 'levelList') { levelLists.push(panelInfo.data); }
                    }
                } catch (e) { }
            }
        } else {
            if (wireType === 0) { while (pos < buf.length && (buf[pos] & 0x80)) pos++; pos++; }
            else if (wireType === 5) pos += 4;
            else if (wireType === 1) pos += 8;
            else break;
        }
    }
    return { panels, levelLists };
}

function tryDecodePanelField(fieldNum, buf) {
    const fields = {};
    let pos = 0;
    let hasDecodableContent = false;
    while (pos < buf.length) {
        const key = buf[pos];
        const fNum = key >> 3;
        const wireType = key & 0x07;
        pos += 1;
        if (wireType === 0) {
            let val = 0; let shift = 0;
            while (pos < buf.length) { const byte = buf[pos]; val |= (byte & 0x7F) << shift; shift += 7; pos += 1; if (!(byte & 0x80)) break; }
            fields[fNum] = val;
            hasDecodableContent = true;
        } else if (wireType === 2) {
            let length = 0; let shift = 0;
            while (pos < buf.length) { const byte = buf[pos]; length |= (byte & 0x7F) << shift; shift += 7; pos += 1; if (!(byte & 0x80)) break; }
            const inner = buf.slice(pos, pos + length);
            pos += length;
            fields[`s${fNum}`] = inner.toString('utf8').replace(/[^\x20-\x7E\u4E00-\u9FFF]/g, '');
            hasDecodableContent = true;
        } else break;
    }
    if (!hasDecodableContent) return null;
    if (fields[1] !== undefined || fields[2] !== undefined) {
        return { type: 'panel', panelType: fieldNum === 2 ? 'crop' : fieldNum === 3 ? 'mutant' : { 4: '超级变异', 5: '传说', 6: '?' }[fieldNum] || null, data: { level: fields[1] || 0, currentScore: fields[2] || 0, nextScore: fields[3] || 0 } };
    }
    if (fieldNum === 4 || fieldNum === 5) { return { type: 'levelList', data: fields }; }
    return null;
}

async function claimIllustratedRewards() {
    const { sendMsgAsync } = require('../utils/network');
    const { types } = require('../utils/proto');
    try {
        if (!types.ClaimAllRewardsV2Request || !types.ClaimAllRewardsV2Reply) {
            return { ok: false, error: '图鉴奖励协议未加载' };
        }
        const claimBody = types.ClaimAllRewardsV2Request.encode(types.ClaimAllRewardsV2Request.create({ only_claimable: false })).finish();
        const { body: claimReply } = await sendMsgAsync('gamepb.illustratedpb.IllustratedService', 'ClaimAllRewardsV2', claimBody);
        return { ok: true, data: types.ClaimAllRewardsV2Reply.decode(claimReply) };
    } catch (e) {
        const { log } = require('../utils/utils');
        const msg = e.message || '';
        log('图鉴-claim', `领取失败: ${msg}`);
        return { ok: false, error: msg.includes('1013002') ? '账号等级不足，无法领取' : (msg || '领取失败') };
    }
}

module.exports = {
    getIllustratedList,
    buyIllustratedSeed,
    buyAllIllustratedSeeds,
    claimIllustratedRewards,
    _test: {
        fallbackItem,
        loadPlantMap,
        resetLocalCaches() {
            _onlineSeedMap = null;
            _plantBySeedMap = null;
            _plantByIdMap = null;
            _illustratedStaticConfig = null;
            loadConfigs();
            loadOnlineSeedMap();
            loadPlantMap();
        },
        buildServerIllustratedItem,
        decodeIllustratedItem,
        findOnlineSeedRef,
        normalizeIllustratedServerItem,
        buildBookPanel,
        calculateIllustratedLevel,
        deriveMutantAttributes,
        getLevelSource,
    },
};
