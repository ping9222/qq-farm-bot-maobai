'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('old milk-tea pages and happy buttons receive gone responses without calling the game', async () => {
    const routes = [];
    const app = new Proxy({}, { get: (_target, method) => (paths, ...handlers) => routes.push({method, paths:[paths].flat(), handler:handlers.at(-1)}) });
    const {registerActivityRoutes} = require('../src/controllers/admin-activity-routes');
    registerActivityRoutes(app, {authRequired(){},adminRequired(){},provider:new Proxy({}, {get(){assert.fail('removed activity must not reach provider');}}),getAuthorizedAccountId:()=> 'synthetic',handleApiError(_res,e){throw e;}});
    for (const [method,url,params] of [
        ['all','/api/activities/milk-tea',{}], ['all','/api/activities/milk-tea/:action',{action:'exchange'}],
        ['get','/api/activities/autumn/:key',{key:'happy'}], ['post','/api/activities/autumn/:key/:action',{key:'happy',action:'share'}],
    ]) {
        const route = routes.find(row=>row.method===method&&row.paths.includes(url));
        assert.ok(route,url);
        let code,body;const res={status(value){code=value;return this;},json(value){body=value;return this;}};
        await route.handler({params},res);
        assert.equal(code,410);assert.match(body.error,/已移除/);
    }
});

test('activity list hides the retired milk-tea group and children while preserving seasonal events', async () => {
    const filter = require('../src/services/season-activity/service')._test.filterRetiredActivities;
    const result=filter({activities:[
        {id:'2026110100',name:'奶茶热销中'}, {id:'2026110102',name:'兑换商店',parentId:'2026110100'},
        {id:'2026110104',name:'快乐不独享'}, {id:'other-child',name:'子活动',parentId:'2026110100'},
        {id:'solar',name:'节令日历'}, {id:'other-shop',name:'兑换商店'},
    ]});
    assert.deepEqual(Array.from(result.activities,a=>a.id),['solar','other-shop']);
});
