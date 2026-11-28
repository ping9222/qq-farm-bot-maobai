const DOG_FOOD_DURATION_DAYS = Object.freeze({
    90004: 1,
    90005: 3,
    90006: 5,
});

const MAX_DOG_FOOD_DAYS = 30;

function normalizeDogFoodRequest(foodId, count) {
    const normalizedFoodId = Number(foodId);
    const normalizedCount = Number(count);
    const durationDays = DOG_FOOD_DURATION_DAYS[normalizedFoodId];

    if (!durationDays) {
        return { ok: false, error: '无效的狗粮类型' };
    }
    if (!Number.isInteger(normalizedCount) || normalizedCount < 1) {
        return { ok: false, error: '喂养数量必须是正整数' };
    }

    const maxCount = Math.floor(MAX_DOG_FOOD_DAYS / durationDays);
    if (normalizedCount > maxCount) {
        return { ok: false, error: `该狗粮单次最多使用 ${maxCount} 个` };
    }

    return {
        ok: true,
        foodId: normalizedFoodId,
        count: normalizedCount,
        durationDays,
        totalDays: normalizedCount * durationDays,
        maxCount,
    };
}

function encodeVarint(value) {
    let remaining = Number(value) >>> 0;
    const bytes = [];
    while (remaining > 0x7F) {
        bytes.push((remaining & 0x7F) | 0x80);
        remaining >>>= 7;
    }
    bytes.push(remaining & 0x7F);
    return bytes;
}

function encodeAddDogFoodRequest(foodId, count) {
    const request = normalizeDogFoodRequest(foodId, count);
    if (!request.ok) throw new RangeError(request.error);
    return Buffer.from([
        0x08,
        ...encodeVarint(request.foodId),
        0x10,
        ...encodeVarint(request.count),
    ]);
}

module.exports = {
    DOG_FOOD_DURATION_DAYS,
    MAX_DOG_FOOD_DAYS,
    normalizeDogFoodRequest,
    encodeAddDogFoodRequest,
};
