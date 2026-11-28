const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');

function encodeVarint(value) {
    const bytes = [];
    while (value > 0x7F) { bytes.push((value & 0x7F) | 0x80); value >>>= 7; }
    bytes.push(value & 0x7F);
    return bytes;
}

async function getDogInfo() {
    const { body: replyBody } = await sendMsgAsync('gamepb.dogpb.DogService', 'GetDogInfo', Buffer.alloc(0));
    return replyBody;
}

async function activateDog(dogId) {
    const id = Number(dogId) || 0;
    if (id <= 0) throw new Error('缺少宠物 ID');
    const warehouse = require('./warehouse');
    const beforeBody = await getDogInfo();
    const before = types.GetDogInfoReply.decode(beforeBody);
    const dog = (before.dogs || []).find(item => Number(item.id) === id);
    if (!dog) throw new Error('该宠物不在图鉴中');
    if (Number(dog.owned) === 1) throw new Error('该宠物已激活，无需重复操作');
    let available = Number(dog.field_6) === 1;
    if (!available) {
        try {
            const items = warehouse.getBagItems(await warehouse.getBag());
            available = items.some(item => Number(item?.id) === id && Number(item?.count) > 0 && item?.locked !== true);
        } catch (_) {}
    }
    if (!available) throw new Error('背包中没有该宠物卡，无法激活');
    const body = types.ActivateDogRequest.encode(types.ActivateDogRequest.create({ dog_id: id })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.dogpb.DogService', 'ActivateDog', body, 15000);
    const reply = types.ActivateDogReply.decode(replyBody);
    const after = types.GetDogInfoReply.decode(await getDogInfo());
    const activated = (after.dogs || []).find(item => Number(item.id) === id);
    if (!activated || Number(activated.owned) !== 1) throw new Error('宠物激活状态未更新，请稍后重试');
    return { ok: true, data: { reply, dogId: id } };
}

async function setDogCustomName(dogId, customName) {
    const id = Number(dogId) || 0;
    const name = String(customName || '').trim();
    if (id <= 0) throw new Error('缺少宠物 ID');
    if (!name) throw new Error('宠物名称不能为空');
    if (Array.from(name).length > 12) throw new Error('宠物名称不能超过 12 个字符');
    const body = types.SetDogCustomNameRequest.encode(types.SetDogCustomNameRequest.create({
        dog_id: id,
        custom_name: name,
    })).finish();
    const { meta } = await sendMsgAsync('gamepb.dogpb.DogService', 'SetDogCustomName', body, 15000);
    if (Number(meta?.error_code || 0) !== 0) throw new Error(meta?.error_message || '宠物改名失败');
    return { ok: true, data: { dogId: id, customName: name } };
}

async function equipDogSkin(dogId, skinId) {
    const id = Number(dogId) || 0;
    const skin = Math.max(0, Number(skinId) || 0);
    if (id <= 0) throw new Error('缺少宠物 ID');
    const request = { skin_id: skin, dog_id: id };
    if (skin === 0) request.field_2 = 1;
    const body = types.EquipDogSkinRequest.encode(types.EquipDogSkinRequest.create(request)).finish();
    const { meta } = await sendMsgAsync('gamepb.dogpb.DogService', 'EquipDogSkin', body, 15000);
    if (Number(meta?.error_code || 0) !== 0) throw new Error(meta?.error_message || '宠物装扮操作失败');
    return { ok: true, data: { dogId: id, skinId: skin } };
}

async function deployDog() {
    const { body: replyBody } = await sendMsgAsync('gamepb.dogpb.DogService', 'DeployDog', Buffer.alloc(0));
    return replyBody;
}

async function withdrawDog() {
    const { body: replyBody } = await sendMsgAsync('gamepb.dogpb.DogService', 'WithdrawDog', Buffer.alloc(0));
    return replyBody;
}

async function addFood(foodItemId, count) {
    const body = Buffer.concat([
        Buffer.from([0x08, ...encodeVarint(foodItemId)]),
        Buffer.from([0x10, ...encodeVarint(count)]),
    ]);
    const { body: replyBody, meta: replyMeta } = await sendMsgAsync('gamepb.dogpb.DogService', 'AddFood', body, 15000);
    return { ok: replyMeta.error_code === 0, body: replyBody, meta: replyMeta };
}

async function claimSkillGifts() {
    const { body: replyBody } = await sendMsgAsync('gamepb.dogpb.DogService', 'ClaimSkillGifts', Buffer.alloc(0));
    return replyBody;
}

async function getProtectLogs() {
    const { body: replyBody } = await sendMsgAsync('gamepb.dogpb.DogService', 'GetProtectLogs', Buffer.alloc(0));
    return replyBody;
}

module.exports = { getDogInfo, activateDog, setDogCustomName, equipDogSkin, deployDog, withdrawDog, addFood, claimSkillGifts, getProtectLogs, encodeVarint };
