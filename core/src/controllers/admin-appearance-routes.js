"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// @ts-nocheck
function registerAppearanceRoutes(app, { provider, getAccId, checkAccountAccess, handleApiError }) {
    // API: 头像框 - 列表
    app.get('/api/avatar-frames', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        if (!provider.isAccountRunning(id)) {
            return res.json({ ok: false, error: '账号未运行' });
        }
        try {
            const result = await provider.getAvatarFrames(id);
            res.json({ ok: true, data: result });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 头像框 - 穿戴
    app.post('/api/avatar-frames/equip', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const frameId = Number(req.body?.frameId) || 0;
            const result = await provider.callWorkerApi(id, 'equipAvatarFrame', frameId, 1);
            if (result && result.ok === false) {
                return res.json({ ok: false, error: result.error || '穿戴失败' });
            }
            const frames = await provider.getAvatarFrames(id);
            res.json({ ok: true, data: frames });
        }
        catch (e) {
            console.error('[穿戴] 错误:', e.message);
            handleApiError(res, e);
        }
    });
    // API: 铭牌 - 佩戴
    app.post('/api/nameplates/equip', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const nameplateId = Number(req.body?.nameplateId) || 0;
            if (nameplateId < 401000 || nameplateId >= 402000) {
                return res.status(400).json({ ok: false, error: '无效的铭牌ID' });
            }
            const result = await provider.callWorkerApi(id, 'equipNameplate', nameplateId);
            if (result && result.ok === false) {
                return res.json({ ok: false, error: result.error || '佩戴失败' });
            }
            const appearances = await provider.getAvatarFrames(id);
            res.json({ ok: true, data: appearances });
        }
        catch (e) {
            console.error('[铭牌佩戴] 错误:', e.message);
            handleApiError(res, e);
        }
    });
    // API: 铭牌 - 取消佩戴
    app.post('/api/nameplates/unequip', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id)) {
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        }
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const nameplateId = Number(req.body?.nameplateId) || 0;
            if (nameplateId < 401000 || nameplateId >= 402000) {
                return res.status(400).json({ ok: false, error: '无效的铭牌ID' });
            }
            const result = await provider.callWorkerApi(id, 'unequipNameplate', nameplateId);
            if (result && result.ok === false) {
                return res.json({ ok: false, error: result.error || '取消佩戴失败' });
            }
            const appearances = await provider.getAvatarFrames(id);
            res.json({ ok: true, data: appearances });
        }
        catch (e) {
            console.error('[铭牌取消佩戴] 错误:', e.message);
            handleApiError(res, e);
        }
    });
    app.post('/api/avatar-frames/unequip', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!provider.isAccountRunning(id))
            return res.json({ ok: false, error: '账号未运行' });
        try {
            const frameId = Number(req.body?.frameId) || 0;
            const result = await provider.callWorkerApi(id, 'unequipAvatarFrame', frameId, 1);
            res.json(result?.ok === false ? result : { ok: true, data: result });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 装扮 - 列表
    app.get('/api/skins', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const skinService = require('../services/skin');
            let ownedIds = [];
            let equippedList = [];
            let serverOwnedIds = null;
            if (provider.isAccountRunning(id)) {
                try {
                    const r = await provider.getOwnedSkins(id);
                    if (r && Array.isArray(r.ownedIds) && (r.ownedLoaded === true || r.ownedIds.length > 0)) {
                        serverOwnedIds = r.ownedIds;
                        ownedIds = r.ownedIds;
                    }
                    equippedList = r && Array.isArray(r.equipped) ? r.equipped : [];
                }
                catch (_) { }
            }
            // 只有请求明确成功才更新对应缓存，避免一次超时把已拥有装扮清空。
            const skinSaveData = {};
            if (serverOwnedIds !== null) {
                skinSaveData.owned = serverOwnedIds;
            }
            if (equippedList.length > 0) {
                skinSaveData.equipped = equippedList.map(e => ({ slot: e.slot, skinId: e.skinId }));
            }
            if (Object.keys(skinSaveData).length > 0) {
                try {
                    skinService.saveSkinData(id, skinSaveData);
                }
                catch (_) { }
            }
            const result = await skinService.getSkinList(id, ownedIds);
            if (result.ok && result.data) {
                // 合并 equipped：服务器 + 本地非默认
                const defaultSkins = [{ slot: 1, skinId: 201001 }, { slot: 2, skinId: 202001 }, { slot: 3, skinId: 203001 }, { slot: 4, skinId: 204001 }, { slot: 5, skinId: 205001 }, { slot: 6, skinId: 206001 }, { slot: 7, skinId: 207001 }];
                const merged = [...equippedList];
                for (const localEq of (result.data.equipped || [])) {
                    const sid = localEq.skinId || localEq.skin_id;
                    if (!String(sid).endsWith('001')) {
                        const idx = merged.findIndex(e => e.slot === localEq.slot);
                        if (idx >= 0)
                            merged[idx] = { slot: localEq.slot, skinId: sid };
                        else
                            merged.push({ slot: localEq.slot, skinId: sid });
                    }
                }
                for (const def of defaultSkins) {
                    if (!merged.some(e => e.slot === def.slot))
                        merged.push(def);
                }
                result.data.skins.forEach(s => s.equipped = false);
                for (const eq of merged) {
                    const skin = result.data.skins.find(s => s.id === eq.skinId);
                    if (skin) {
                        skin.equipped = true;
                        skin.owned = true;
                    }
                }
                result.data.owned = result.data.skins.filter(s => s.owned).map(s => s.id);
                result.data.equipped = merged;
            }
            res.json(result);
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // API: 装扮 - 穿戴
    app.post('/api/skins/equip', async (req, res) => {
        const id = getAccId(req);
        if (!id)
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!checkAccountAccess(req, id))
            return res.status(403).json({ ok: false, error: '无权访问此账号' });
        try {
            const skinId = Number(req.body?.skinId) || 0;
            const slot = Number(req.body?.slot) || 0;
            const result = provider.isAccountRunning(id)
                ? await provider.equipSkin(id, skinId, slot)
                : await require('../services/skin').equipSkin(id, skinId, slot);
            res.json(result?.ok === false ? result : { ok: true, data: result });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
}
module.exports = { registerAppearanceRoutes };
