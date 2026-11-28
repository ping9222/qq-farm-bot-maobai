'use strict';
function registerRanchRoutes(app, { authRequired, provider, getAccId, checkAccountAccess, handleApiError }) {
    app.get('/api/ranch/automation-options', authRequired, (_req, res) => {
        const config = require('../config/ranch-automation');
        res.json({ ok: true, data: { animals: config.RANCH_ANIMAL_OPTIONS, cubs: config.RANCH_CUB_OPTIONS } });
    });
    function route(method, url, run) {
        app[method](url, authRequired, async (req, res) => {
            const id = getAccId(req);
            if (!id) return res.status(400).json({ ok: false, error: '请选择账号' });
            if (!checkAccountAccess(req, id)) return res.status(403).json({ ok: false, error: '无权访问此账号' });
            if (!provider.isAccountRunning(id)) return res.json({ ok: false, error: '账号未运行' });
            try { res.json({ ok: true, data: await run(id, req) }); }
            catch (error) {
                // Keep unknown writes distinguishable; the account ledger blocks replay.
                res.json({ ok: false, error: error.message, code: error.code, outcomeUnknown: error.outcomeUnknown === true });
            }
        });
    }
    route('get', '/api/ranch', (id, req) => provider.getRanchState(id, req.query.view || 'animals', req.query.shopId, req.query.hostGid));
    route('post', '/api/ranch/:action/quote', (id, req) => provider.prepareRanchAction(id, req.params.action, req.body || {}));
    route('post', '/api/ranch/:action', (id, req) => provider.operateRanch(id, req.params.action, req.body || {}));
}
module.exports = { registerRanchRoutes };
