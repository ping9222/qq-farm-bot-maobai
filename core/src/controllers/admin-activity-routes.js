"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// @ts-nocheck
const { getFeatureFlags, setFeatureFlags, isQingniangEnabled } = require('../services/feature-flags');
function registerActivityRoutes(app, { authRequired, adminRequired, provider, getAuthorizedAccountId, handleApiError }) {
    app.get('/api/activities/muge', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            res.json({ ok: true, data: await provider.getMugeActivity(id) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/activities/muge/:action', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        const action = String(req.params.action || '');
        if (!['claimCelebration', 'claimFriends', 'claimTask', 'claimHandbook', 'saveAnswers', 'settle', 'claimShare'].includes(action)) {
            return res.status(400).json({ ok: false, error: '牧歌初启操作无效' });
        }
        try {
            res.json({ ok: true, data: await provider.operateMugeActivity(id, action, req.body || {}) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get('/api/activity-center/overview', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        if (!provider || typeof provider.getActivityCenterOverview !== 'function') {
            res.status(503).json({ ok: false, error: '活动中心服务未加载' });
            return;
        }
        try {
            const data = await provider.getActivityCenterOverview(id);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get('/api/activity-center/yishuhuanfu', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            res.json({ ok: true, data: await provider.getYishuHuanfuActivity(id) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get('/api/activity-center/yishuhuanfu/friends', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            res.json({ ok: true, data: await provider.scanYishuHuanfuFriendShops(id, {
                    limit: req.query.limit,
                    force: req.query.force === '1' || req.query.force === 'true',
                }) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get('/api/activity-center/yishuhuanfu/shop', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            res.json({ ok: true, data: await provider.queryYishuHuanfuShop(id, req.query.friendGid ?? null) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get('/api/activity-center/yishuhuanfu/catalog', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            res.json({ ok: true, data: await provider.queryYishuHuanfuCatalog(id) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get('/api/activity-center/yishuhuanfu/records', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            res.json({ ok: true, data: await provider.queryYishuHuanfuRecords(id) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/activity-center/yishuhuanfu/seed/claim', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            res.json({ ok: true, data: await provider.claimYishuHuanfuSeeds(id) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/activity-center/yishuhuanfu/share', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            res.json({ ok: true, data: await provider.shareYishuHuanfuShop(id) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/activity-center/yishuhuanfu/sell', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            res.json({ ok: true, data: await provider.sellYishuHuanfuSweetPotato(id, req.body?.friendGid ?? null, req.body?.count ?? null) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/activity-center/yishuhuanfu/commission/claim', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            res.json({ ok: true, data: await provider.claimYishuHuanfuCommission(id) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/activity-center/yishuhuanfu/exchange', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            res.json({ ok: true, data: await provider.exchangeYishuHuanfuGoods(id, req.body?.index, req.body?.count ?? 1) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get(['/api/autumn-activity/:key', '/api/activities/autumn/:key'], authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        const key = String(req.params.key || '');
        if (key === 'happy')
            return res.status(410).json({ ok: false, error: '奶茶活动已移除，请刷新页面' });
        if (!['wish', 'happy'].includes(key))
            return res.status(400).json({ ok: false, error: '活动参数无效' });
        try {
            res.json({ ok: true, data: await provider.getAutumnActivity(id, key) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post(['/api/autumn-activity/:key/:action', '/api/activities/autumn/:key/:action'], authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        const key = String(req.params.key || '');
        const action = String(req.params.action || '');
        if (key === 'happy')
            return res.status(410).json({ ok: false, error: '奶茶活动已移除，请刷新页面' });
        const allowed = key === 'wish' ? ['draw', 'claim'] : ['daily', 'milestones', 'share', 'logs'];
        if (!['wish', 'happy'].includes(key) || !allowed.includes(action))
            return res.status(400).json({ ok: false, error: '活动操作无效' });
        try {
            res.json({ ok: true, data: await provider.operateAutumnActivity(id, key, action, req.body || {}) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // Give already-open older clients an explicit result without calling the game.
    app.all(['/api/activities/milk-tea', '/api/activities/milk-tea/:action'], authRequired, (_req, res) => {
        res.status(410).json({ ok: false, error: '奶茶活动已移除，请刷新页面' });
    });
    // ============ 粽香大比拼 API ============
    app.get('/api/zongxiang-competition/overview', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            const data = await provider.getZongxiangCompetitionOverview(id);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/zongxiang-competition/select-camp', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            const campId = Number(req.body && req.body.campId) || 0;
            const data = await provider.selectZongxiangCamp(id, campId);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/zongxiang-competition/cheer', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            const expectedLeafCount = Number(req.body && req.body.expectedLeafCount) || 0;
            const data = await provider.submitZongxiangCheer(id, expectedLeafCount);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/zongxiang-competition/claim', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            const tierIndex = Number(req.body && req.body.tierIndex);
            if (!Number.isInteger(tierIndex) || tierIndex < 0) {
                res.status(400).json({ ok: false, error: '奖励档位参数无效' });
                return;
            }
            const data = await provider.claimZongxiangReward(id, tierIndex);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // ============ 当前赛季活动 API ============
    app.get('/api/season-activity/overview', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            const data = await provider.getSeasonActivityOverview(id);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get('/api/season-activity/list', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            const data = await provider.getActivityListOverview(id);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get('/api/season-activity/solar-terms', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            const data = await provider.getSolarTermsOverview(id);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/season-activity/solar-terms/:termId/claim', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            const termId = Number(req.params.termId);
            if (!Number.isSafeInteger(termId) || termId <= 0)
                return res.status(400).json({ ok: false, error: '节气编号无效' });
            res.json({ ok: true, data: await provider.claimSolarTerm(id, termId) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get('/api/season-activity/solar-calendar-v2', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            res.json({ ok: true, data: await provider.getSolarCalendarV2(id) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/season-activity/solar-calendar-v2/:action', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        const action = String(req.params.action || '');
        if (!['claim', 'answer', 'season'].includes(action))
            return res.status(400).json({ ok: false, error: '节令操作无效' });
        try {
            res.json({ ok: true, data: await provider.operateSolarCalendarV2(id, action, req.body || {}) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get('/api/activity-center/pet-diary', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            res.json({ ok: true, data: await provider.getPetDiary(id) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get('/api/activity-center/pet-diary/records', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            res.json({ ok: true, data: await provider.getPetDiaryRecords(id, String(req.query.kind || 'interact')) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.get('/api/activity-center/pet-diary/friend', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            res.json({ ok: true, data: await provider.getPetDiaryFriend(id, req.query.gid) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/activity-center/pet-diary/operate', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            res.json({ ok: true, data: await provider.operatePetDiary(id, req.body?.action, req.body?.params || {}) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/season-activity/claim-season', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            const data = await provider.claimSeasonActivityRewards(id);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/season-activity/claim-stargazing', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            const data = await provider.claimStargazingRewards(id);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/season-activity/shop/buy', authRequired, async (req, res) => {
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        const goodsId = Number(req.body && req.body.goodsId);
        const count = Number(req.body && req.body.count);
        const expectedUnitCost = Number(req.body && req.body.expectedUnitCost);
        if (!Number.isInteger(goodsId) || goodsId <= 0) {
            res.status(400).json({ ok: false, error: '商品参数无效' });
            return;
        }
        if (!Number.isInteger(count) || count <= 0 || count > 999) {
            res.status(400).json({ ok: false, error: '兑换数量无效' });
            return;
        }
        if (!Number.isFinite(expectedUnitCost) || expectedUnitCost < 0) {
            res.status(400).json({ ok: false, error: '商品价格参数无效' });
            return;
        }
        try {
            const data = await provider.buyActivityShopGoods(id, goodsId, count, expectedUnitCost);
            res.json({ ok: true, data });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    // ============ 青酿换万金 API ============
    app.get('/api/feature-flags', authRequired, (_req, res) => {
        res.json({ ok: true, data: getFeatureFlags() });
    });
    app.get('/api/admin/feature-flags', authRequired, adminRequired, (_req, res) => {
        res.json({ ok: true, data: getFeatureFlags() });
    });
    app.post('/api/admin/feature-flags', authRequired, adminRequired, (req, res) => {
        const data = setFeatureFlags(req.body || {});
        res.json({ ok: true, data });
    });
    app.get('/api/qingniang/overview', authRequired, async (req, res) => {
        if (!isQingniangEnabled())
            return res.status(404).json({ ok: false, error: '青酿换万金功能已关闭' });
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            res.json({ ok: true, data: await provider.getQingniangOverview(id) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/qingniang/daily-seed/claim', authRequired, async (req, res) => {
        if (!isQingniangEnabled())
            return res.status(404).json({ ok: false, error: '青酿换万金功能已关闭' });
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            res.json({ ok: true, data: await provider.claimQingniangDailySeed(id) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/qingniang/brew', authRequired, async (req, res) => {
        if (!isQingniangEnabled())
            return res.status(404).json({ ok: false, error: '青酿换万金功能已关闭' });
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            const mode = String(req.body && req.body.mode || 'normal');
            if (!['normal', 'fine'].includes(mode)) {
                res.status(400).json({ ok: false, error: '酿造模式无效' });
                return;
            }
            res.json({ ok: true, data: await provider.performQingniangBrew(id, { mode }) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
    app.post('/api/qingniang/sell', authRequired, async (req, res) => {
        if (!isQingniangEnabled())
            return res.status(404).json({ ok: false, error: '青酿换万金功能已关闭' });
        const id = getAuthorizedAccountId(req, res);
        if (!id)
            return;
        try {
            res.json({ ok: true, data: await provider.sellQingniangBrew(id, { share: req.body && req.body.share === true }) });
        }
        catch (e) {
            handleApiError(res, e);
        }
    });
}
module.exports = { registerActivityRoutes };
