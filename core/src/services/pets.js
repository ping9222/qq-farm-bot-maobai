'use strict';

const { types } = require('../utils/proto');
const { getBag, getBagItems } = require('./warehouse');
const { getDogInfo: requestDogInfo } = require('./dog');
const { getItemById, getItemImageById } = require('../config/gameConfig');
const { toNum } = require('../utils/utils');

const PET_IDS = Object.freeze([90001, 90002, 90003, 90011, 90021, 90031]);
const PET_SKIN_IDS = Object.freeze([90032, 90033, 90034, 90035, 90041, 90042]);
const DOG_FOOD_DURATIONS = Object.freeze({ 90004: 86400, 90005: 3 * 86400, 90006: 5 * 86400 });
const MAX_PROTECT_SECONDS = 30 * 86400;
const RARITY_LABELS = Object.freeze({ 1: '普通', 2: '稀有', 3: '珍品', 4: '天工', 5: '传说' });
const PET_OBTAIN_CONDITIONS = Object.freeze({
    90001: '参与分享任务可获得',
    90002: '商店购买：100 点券',
    90003: '商店购买：200 点券',
    90011: '商店购买：200 点券',
    90021: '限时活动获得',
    90031: '萌宠成长日记：培育比熊幼崽至成年后获得',
});
const PET_SKILLS = Object.freeze({
    90001: [{ name: '忠心护主', description: '作物被偷时，有10%概率触发看护。', triggerRate: 10 }],
    90002: [{ name: '忠心护主', description: '作物被偷时，有30%概率触发看护。', triggerRate: 30 }],
    90003: [{ name: '忠心护主', description: '作物被偷时，有50%概率触发看护。', triggerRate: 50 }],
    90011: [{ name: '忠心护主', description: '作物被偷时，有50%概率触发看护。', triggerRate: 50 }],
    90021: [
        { name: '忠心护主', description: '作物被偷时，有50%概率触发看护。', triggerRate: 50 },
        { skillId: 2001, name: '同气连枝', description: '好友互助时有概率掉落同气连枝礼包，每日最多30次。', dailyLimit: 30 },
    ],
    90031: [
        { name: '忠心护主', description: '作物被偷时，有50%概率触发看护。', triggerRate: 50 },
        { skillId: 3001, name: '比熊润田', description: '看护状态下有概率触发比熊变异。' },
    ],
});

function id(value) { return Math.max(0, toNum(value)); }

function getBagCount(bag, itemId) {
    return getBagItems(bag).filter((item) => id(item?.id) === itemId)
        .filter((item) => item?.locked !== true && item?.locked !== 1 && item?.is_locked !== true && item?.is_locked !== 1)
        .reduce((sum, item) => sum + id(item?.count), 0);
}

function skillsForPet(petId, info, usages) {
    const definitions = PET_SKILLS[petId] || [{ name: '看护', description: String(info?.desc || info?.effectDesc || '暂无技能说明') }];
    return definitions.map((skill) => {
        if (!skill.skillId) return { ...skill };
        const usage = usages.find((entry) => id(entry?.skill_id ?? entry?.skillId) === skill.skillId
            && id(entry?.dog_id ?? entry?.dogId) === petId);
        const usedCount = id(usage?.used_count ?? usage?.usedCount);
        const dailyLimit = id(usage?.daily_limit ?? usage?.dailyLimit) || id(skill.dailyLimit);
        return { ...skill, dailyLimit, usedCount, remainingCount: Math.max(0, dailyLimit - usedCount) };
    });
}

function skinSnapshot(skin, bag) {
    const skinId = id(skin?.id ?? skin?.skin_id ?? skin?.skinId);
    const info = getItemById(skinId) || {};
    return {
        id: skinId,
        name: String(info?.name || `装扮#${skinId}`),
        image: getItemImageById(skinId),
        owned: true,
        equipped: id(skin?.equipped ?? skin?.is_using ?? skin?.isUsing) === 1,
        rarity: id(info?.rarity),
        desc: String(info?.desc || info?.effectDesc || ''),
    };
}

function buildPetSnapshot(reply, bag) {
    const currentDogId = id(reply?.current_dog_id ?? reply?.currentDogId);
    const rawDogs = Array.isArray(reply?.dogs) ? reply.dogs : [];
    const rawById = new Map(rawDogs.map((dog) => [id(dog?.id), dog]));
    const allIds = [...PET_IDS, ...rawDogs.map((dog) => id(dog?.id)).filter((value) => value > 0 && !PET_IDS.includes(value))];
    const usages = Array.isArray(reply?.skill_usages) ? reply.skill_usages : (Array.isArray(reply?.skillUsages) ? reply.skillUsages : []);
    const dogs = allIds.map((petId) => {
        const raw = rawById.get(petId) || {};
        const info = getItemById(petId) || {};
        const owned = id(raw?.owned ?? raw?.field_7) === 1 || petId === currentDogId;
        const skills = skillsForPet(petId, info, usages);
        const rawSkins = Array.isArray(raw?.skins) ? raw.skins : [];
        const ownedSkins = rawSkins.map((skin) => skinSnapshot(skin, bag)).filter((skin) => skin.id > 0);
        const ownedById = new Map(ownedSkins.map((skin) => [skin.id, skin]));
        const skins = petId === 90031
            ? PET_SKIN_IDS.map((skinId) => ownedById.get(skinId) || {
                id: skinId,
                name: String(getItemById(skinId)?.name || `装扮#${skinId}`),
                image: getItemImageById(skinId),
                owned: false,
                equipped: false,
                rarity: id(getItemById(skinId)?.rarity),
                desc: String(getItemById(skinId)?.desc || getItemById(skinId)?.effectDesc || ''),
            })
            : ownedSkins;
        const equippedSkinId = skins.find((skin) => skin.equipped)?.id || 0;
        return {
            id: petId,
            name: String(raw?.name || info?.name || `宠物#${petId}`),
            image: getItemImageById(petId),
            level: id(raw?.level),
            status: id(raw?.status),
            field_6: id(raw?.field_6),
            owned,
            activatable: !owned && (id(raw?.field_6) === 1 || getBagCount(bag, petId) > 0),
            active: petId === currentDogId,
            price: id(raw?.price) || id(info?.price),
            rarity: id(info?.rarity),
            rarityLabel: RARITY_LABELS[id(info?.rarity)] || '未知',
            desc: String(info?.desc || ''),
            effectDesc: String(info?.effectDesc || ''),
            skillDescription: skills[0]?.description || '暂无技能说明',
            skills,
            skins,
            equippedSkinId,
            obtainCondition: PET_OBTAIN_CONDITIONS[petId] || '游戏内活动或购买获得',
        };
    });

    const foods = Object.entries(DOG_FOOD_DURATIONS).map(([foodId, duration]) => {
        const numericId = Number(foodId);
        const info = getItemById(numericId) || {};
        return {
            id: numericId,
            name: String(info?.name || `狗粮#${numericId}`),
            image: getItemImageById(numericId),
            duration,
            durationDays: Math.round(duration / 86400),
            count: getBagCount(bag, numericId),
        };
    });
    const foodSeconds = id(reply?.protect_time ?? reply?.protectTime);
    const declaredMaxProtectSeconds = id(reply?.max_protect_time ?? reply?.maxProtectTime);
    const maxProtectSeconds = Math.max(declaredMaxProtectSeconds || MAX_PROTECT_SECONDS, foodSeconds);
    const skillStates = usages.map((entry) => ({
        skillId: id(entry?.skill_id ?? entry?.skillId),
        dailyTriggeredCount: id(entry?.used_count ?? entry?.usedCount),
        dailyLimit: id(entry?.daily_limit ?? entry?.dailyLimit),
        dailyRemaining: Math.max(0, id(entry?.daily_limit ?? entry?.dailyLimit) - id(entry?.used_count ?? entry?.usedCount)),
        dogId: id(entry?.dog_id ?? entry?.dogId),
    })).filter((entry) => entry.skillId > 0);
    return {
        dogs,
        foods,
        foodSeconds,
        protectSeconds: maxProtectSeconds,
        protectDuration: foodSeconds,
        maxProtectSeconds,
        remainingDuration: foodSeconds,
        activeDogId: currentDogId,
        deployedId: currentDogId,
        skillStates,
        pendingGiftCount: id(reply?.pending_gift_count ?? reply?.pendingGiftCount),
        claimableGifts: id(reply?.pending_gift_count ?? reply?.pendingGiftCount),
        skillCatalog: { source: 'client-static', requestVerified: true, skillsByPetId: PET_SKILLS },
        activeControlSupported: true,
        guardianRecordsSupported: true,
    };
}

async function getPetInfo() {
    const body = await requestDogInfo();
    const reply = types.GetDogInfoReply.decode(body);
    // The dog RPC is authoritative. A temporary bag timeout should not make
    // the whole dog page unavailable; the next refresh can fill inventories.
    let bag = { items: [] };
    try { bag = await getBag(); } catch (_) {}
    return buildPetSnapshot(reply, bag);
}

module.exports = { PET_IDS, DOG_FOOD_DURATIONS, buildPetSnapshot, getPetSkillCatalog: () => ({ source: 'client-static', skillsByPetId: PET_SKILLS }), getPetInfo };
