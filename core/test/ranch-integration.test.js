'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadWithMocks, flush, networkHarness } = require('./helpers/session-harness');
const { runSceneRpc, runSceneTransition } = require('../src/services/game-scene-gate');
const { runExclusiveAutomationTask } = require('../src/services/automation-lock');
const sendContext = require('../src/services/ranch/context');

test('farm queries remain concurrent; a scene transaction drains them and blocks later farm queries', async () => {
    const events = []; let releaseRead, releaseScene;
    const first = runSceneRpc(async () => { events.push('read1'); await new Promise(r => releaseRead = r); });
    const second = runSceneRpc(async () => events.push('read2'));
    await flush(); assert.deepEqual(events, ['read1','read2']);
    const scene = runSceneTransition(async () => { events.push('enter'); await runSceneRpc(async () => events.push('ranch')); await new Promise(r => releaseScene = r); events.push('leave'); });
    const third = runSceneRpc(async () => events.push('farm'));
    await flush(); assert.deepEqual(events, ['read1','read2']);
    releaseRead(); await flush(); assert.deepEqual(events, ['read1','read2','enter','ranch']);
    releaseScene(); await Promise.all([first,second,scene,third]);
    assert.deepEqual(events, ['read1','read2','enter','ranch','leave','farm']);
});

test('ranch restores the farm on failure and does not restore over a replacement connection', async () => {
    const transitions=[]; let socket={}, state={globalSceneId:1,unlockedSceneIds:[1,2]};
    const transport=loadWithMocks('services/ranch/transport.js',{
        '../../utils/network': { getUserState:()=>state,getWs:()=>socket, loginGameScene:async id=>{ transitions.push(id);state.globalSceneId=id;return {big_farm_scene_ext_data:Buffer.alloc(0)};},invalidateGameScene:()=>{} },
        '../../utils/proto':{types:{RanchSceneData:{decode:()=>({homestead_cells:{}})}}},
        '../automation-lock':{runExclusiveAutomationTask},'../game-scene-gate':{runSceneTransition},'./context':sendContext,
        '../../utils/utils':{logWarn(){}},'./model':{error:(code,message)=>Object.assign(new Error(message),{code})},
    });
    await assert.rejects(transport.inScene(async()=>{throw new Error('read failed');}),/read failed/);
    assert.deepEqual(transitions,[2,1]);
    await transport.inScene(async()=>{socket={};});
    assert.deepEqual(transitions,[2,1,2]);
});

test('ranch prepares friends in farm scene, rejects stale queued sessions and restores after uncertain entry', async () => {
    const events = []; let socket = {}, failEntry = false;
    const state = { globalSceneId: 2, unlockedSceneIds: [1,2] };
    const transport = loadWithMocks('services/ranch/transport.js', {
        '../../utils/network': { getUserState:()=>state, getWs:()=>socket, loginGameScene:async id=>{
            events.push(id);
            if (failEntry && id === 2) throw Error('entry timeout');
            state.globalSceneId=id; return {big_farm_scene_ext_data:Buffer.alloc(0)};
        }, invalidateGameScene:()=>{} },
        '../../utils/proto':{types:{RanchSceneData:{decode:()=>({homestead_cells:{}})}}},
        '../automation-lock':{runExclusiveAutomationTask}, '../game-scene-gate':{runSceneTransition}, './context':sendContext,
        '../../utils/utils':{logWarn(){}}, './model':{error:(code,message)=>Object.assign(new Error(message),{code})},
    });
    await transport.inScene(async (_cells, friends)=>{assert.equal(state.globalSceneId,2);assert.deepEqual(friends,['friend']);}, async()=>{
        assert.equal(state.globalSceneId,1); events.push('friends'); return ['friend'];
    });
    assert.deepEqual(events,[1,'friends',2,2]);
    let release; const held=runExclusiveAutomationTask('test-block',()=>new Promise(r=>release=r));
    await flush(); const queued=transport.inScene(async()=>assert.fail('old session must not run'));
    const rejected=assert.rejects(queued,e=>e.code==='ACCOUNT_SESSION_CHANGED');
    socket={};release();await Promise.all([held,rejected]);
    state.globalSceneId=1;events.length=0;failEntry=true;
    await assert.rejects(transport.inScene(async()=>assert.fail()),/entry timeout/);
    assert.deepEqual(events,[2,1]);
});

test('heartbeat bypasses a ranch scene while farm RPC waits and hooks fire only at send time', async t => {
    const h=await networkHarness(t);const socket=await h.online();let release;
    const scene=runSceneTransition(()=>new Promise(r=>release=r)); await flush();
    let sent=0;
    const farm=h.network.sendMsgAsync('svc','GetRanchTest',Buffer.alloc(0),{onSent(){sent++;}});
    const heartbeat=h.network.sendMsgAsync('gamepb.userpb.UserService','Heartbeat',Buffer.alloc(0));
    await flush();assert.equal(sent,0);assert.equal(socket.sent.at(-1).meta.method_name,'Heartbeat');
    socket.reply(socket.sent.at(-1));await heartbeat;release();await scene;await flush();
    assert.equal(sent,1);socket.reply(socket.sent.at(-1));await farm;
    await assert.rejects(h.network.sendMsgAsync('svc','Cancelled',Buffer.alloc(0),{beforeSend:()=>new Error('disabled'),onSent(){sent++;}}),/disabled/);
    assert.equal(sent,1);
});

test('all ranch routes resolve request/reply types; mall and activity use isolated wire definitions', async () => {
    const {loadProto,types}=require('../src/utils/proto');await loadProto();
    const source=fs.readFileSync(path.join(__dirname,'../src/services/ranch/transport.js'),'utf8');
    const routes=[...source.matchAll(/\w+: \['[^']+', '[^']+', '([^']+)'(?:, '([^']+)')?\]/g)];
    assert.ok(routes.length>=41);
    for(const [,name,reply]of routes){assert.ok(types[name+'Request'],name);assert.ok(types[reply||name+'Reply'],name);}
    assert.equal(Buffer.from(types.RanchActivityListRequest.encode({game_scene_id:2}).finish()).toString('hex'),'0802');
    const type=types.RanchGetBagReply;
    const decoded=type.decode(type.encode(type.fromObject({global_scene_id:2,physical_items:[{id:80021,count:'2',uid:'9007199254740993',is_locked:true,show:{sells:[{id:1007,count:'10'}]}}]})).finish());
    assert.equal(decoded.physical_items[0].uid.toString(),'9007199254740993');
    assert.equal(decoded.physical_items[0].is_locked,true);
    assert.equal(decoded.physical_items[0].show.sells[0].count.toString(),'10');
});

test('ranch friend summaries encode packed GIDs with scene 2 and decode ranch status', async () => {
    const { loadProto, types } = require('../src/utils/proto');
    const { createFriendProtocolClient } = require('../src/services/friend-protocol');
    await loadProto();
    const calls = [];
    const client = createFriendProtocolClient({
        types,
        toLong: value => value,
        sendMsgAsync: async (service, method, body, timeoutMs, requestOptions) => {
            calls.push({ service, method, body: Buffer.from(body), timeoutMs, requestOptions });
            return {
                body: types.RanchGetGameFriendsReply.encode({
                    friends: [{ gid: '10', big_farm_status: { can_help: true, help_count: 1 } }],
                }).finish(),
            };
        },
    });

    const reply = await client.getRanchGameFriends([10, 20], {
        timeoutMs: 10000,
        requestOptions: { skipGlobalReconnect: true },
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].service, 'gamepb.friendpb.FriendService');
    assert.equal(calls[0].method, 'GetGameFriends');
    assert.equal(calls[0].body.toString('hex'), '0a020a141002');
    assert.equal(calls[0].timeoutMs, 10000);
    assert.deepEqual(calls[0].requestOptions, { skipGlobalReconnect: true });
    assert.equal(reply.friends[0].big_farm_status.can_help, true);
    assert.equal(reply.friends[0].big_farm_status.help_count, 1);
});

test('unknown ranch writes persist per account; definite rejection releases reservation', async t => {
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ranch-ledger-test-'));
    t.after(()=>{assert.equal(path.dirname(dir),os.tmpdir());assert.ok(path.basename(dir).startsWith('ranch-ledger-test-'));fs.rmSync(dir,{recursive:true,force:true});});
    const processStub={env:{FARM_ACCOUNT_ID:'qq:a'}};
    const reservations=loadWithMocks('services/ranch/operation-state.js',{
        '../../config/runtime-paths':{getDataDir:()=>dir},'./context':sendContext,
    },{process:processStub});
    const plan={target:'ranch:buy:1',label:'购买',costs:[{resourceKey:'item:1007',amount:'10'}],balances:[{resourceKey:'item:1007',state:'known',total:'100',locked:'0'}]};
    let ledger=reservations.forCurrentAccount();
    await assert.rejects(ledger.spend(plan,async()=>{sendContext.getAmbientSendContext().onSent('s','Buy');throw new Error('timeout');}),e=>e.outcomeUnknown===true);
    assert.equal(ledger.pending().length,1);assert.equal(ledger.reserved('item:1007'),'10');
    processStub.env.FARM_ACCOUNT_ID='wx:b';ledger=reservations.forCurrentAccount();assert.equal(ledger.pending().length,0);
    await assert.rejects(ledger.spend(plan,async()=>{sendContext.getAmbientSendContext().onSent('s','Buy');throw Object.assign(new Error('no stock'),{name:'GatewayError',serviceName:'s',methodName:'Buy'});}),/no stock/);
    assert.equal(ledger.pending().length,0);
    processStub.env.FARM_ACCOUNT_ID='qq:a';ledger=reservations.forCurrentAccount();assert.equal(ledger.pending().length,1);
    await assert.rejects(ledger.spend(plan,async()=>{assert.fail('must not replay');}),/上次结果未知/);
});

test('ranch settings preserve numeric strategies and farm selections independently per account', t => {
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ranch-setting-test-'));
    t.after(()=>{assert.equal(path.dirname(dir),os.tmpdir());assert.ok(path.basename(dir).startsWith('ranch-setting-test-'));fs.rmSync(dir,{recursive:true,force:true});});
    const result=spawnSync(process.execPath,['-e',`
        const assert=require('node:assert/strict'), store=require('./src/models/store');
        const a=store.getConfigSnapshot('a'), b=store.getConfigSnapshot('b');
        assert.equal(a.automation.ranch_task,true);assert.equal(a.automation.ranch_harvest,true);
        assert.equal(a.automation.ranch_daily_benefit,true);assert.equal(a.automation.ranch_market_organic,false);
        assert.equal(a.automation.ranch_coop_first_strategy,'bag_priority');assert.equal(a.automation.ranch_coop_second_strategy,'level');
        assert.equal(a.automation.ranch_shed_first_strategy,'bag_priority');assert.equal(a.automation.ranch_shed_second_strategy,'level');
        assert.equal(a.automation.ranch_patrol_min_seconds,120);assert.equal(a.automation.ranch_patrol_max_seconds,180);
        assert.equal(a.automation.ranch_friend_clean_min_seconds,10);assert.equal(a.automation.ranch_friend_clean_max_seconds,20);
        assert.equal(a.automation.ranch_friend_steal_min_seconds,10);assert.equal(a.automation.ranch_friend_steal_max_seconds,20);
        const {RANCH_CUB_OPTIONS}=require('./src/config/ranch-automation');
        const coopCub=RANCH_CUB_OPTIONS.find(x=>x.kind==='窝').value;
        store.applyConfigSnapshot({automation:{ranch_harvest:true,ranch_check_minutes:30,ranch_strategy:'bag_priority',ranch_bag_fallback:'preferred',ranch_coop_first_strategy:'bag_priority',ranch_coop_second_strategy:'preferred',ranch_shed_first_strategy:'level',ranch_shed_second_strategy:'preferred',ranch_coop_cub_priority:[coopCub],ranch_patrol_min_minutes:3,ranch_patrol_max_minutes:7,ranch_friend_interaction:true,ranch_stroke:true,ranch_daily_benefit:true,ranch_market_organic:true,ranch_grass_threshold_percent:35}},{accountId:'a'});
        const next=store.getConfigSnapshot('a');assert.equal(next.automation.ranch_check_minutes,30);assert.equal(next.automation.ranch_strategy,'bag_priority');
        assert.equal(next.automation.ranch_coop_first_strategy,'bag_priority');assert.equal(next.automation.ranch_coop_second_strategy,'preferred');assert.equal(next.automation.ranch_patrol_min_seconds,180);assert.equal(next.automation.ranch_patrol_max_seconds,420);assert.deepEqual(next.automation.ranch_coop_cub_priority,[coopCub]);assert.equal(next.automation.ranch_friend_interaction,undefined);assert.equal(next.automation.ranch_stroke,true);
        assert.equal(next.automation.ranch_daily_benefit,true);assert.equal(next.automation.ranch_market_organic,true);assert.equal(next.automation.ranch_grass_threshold_percent,50);
        store.applyConfigSnapshot({automation:{ranch_friend_clean_min_seconds:1,ranch_friend_clean_max_seconds:2}},{accountId:'a'}); assert.equal(store.getConfigSnapshot('a').automation.ranch_friend_clean_min_seconds,1);
        store.applyConfigSnapshot({automation:{ranch_coop_first_strategy:'bag_priority',ranch_coop_second_strategy:'bag_priority'}},{accountId:'a'});
        assert.equal(store.getConfigSnapshot('a').automation.ranch_coop_second_strategy,'level');
        assert.equal(next.plantingStrategy,a.plantingStrategy);assert.deepEqual(store.getConfigSnapshot('b'),b);
        delete require.cache[require.resolve('./src/models/store')];
        const reloadedStore=require('./src/models/store'), persisted=reloadedStore.getConfigSnapshot('a').automation;
        assert.equal(persisted.ranch_coop_first_strategy,'bag_priority');assert.equal(persisted.ranch_coop_second_strategy,'level');
        assert.equal(persisted.ranch_patrol_min_seconds,180);assert.equal(persisted.ranch_friend_clean_min_seconds,1);
    `],{cwd:path.join(__dirname,'..'),env:{...process.env,FARM_DATA_DIR:dir},encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
});

test('merged ranch controls survive saves, account switching, worker snapshots and disk reload', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ranch-merged-controls-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.writeFileSync(path.join(dir, 'store.json'), JSON.stringify({ accountConfigs: {
        a: { automation: { ranch_harvest: false, ranch_produce: true, ranch_buy: false, ranch_task: false, ranch_share: true, ranch_daily_benefit: false, ranch_grass_threshold_percent: 20, ranch_market_organic_reserve: 100, ranch_market_pinecone_goods: [1], ranch_market_pinecone_daily_budget: 0, ranch_market_pinecone_reserve: 9999 } },
    } }));
    const result = spawnSync(process.execPath, ['-e', `
        const assert=require('node:assert/strict');
        const store=require('./src/models/store');
        const production=['ranch_harvest','ranch_produce','ranch_buy'];
        const tasks=['ranch_task','ranch_share','ranch_daily_benefit'];
        const read=id=>store.getConfigSnapshot(id).automation;
        const assertGroup=(auto,keys,value)=>keys.forEach(key=>assert.equal(auto[key],value,key));
        assertGroup(read('a'),[...production,...tasks],true);
        assert.equal(read('a').ranch_grass_threshold_percent,50);
        assert.equal(read('a').ranch_market_organic_reserve,0);
        for(const key of ['ranch_market_pinecone_goods','ranch_market_pinecone_daily_budget','ranch_market_pinecone_reserve']) assert.equal(read('a')[key],undefined,key);
        const b=store.getConfigSnapshot('b');
        store.applyConfigSnapshot({automation:{ranch_auto_production:false}},{accountId:'a'});
        assertGroup(read('a'),production,false);assertGroup(read('a'),tasks,true);
        store.applyConfigSnapshot({automation:{ranch_auto_tasks:false}},{accountId:'a'});
        // Unrelated settings and stale individual switches must not re-enable merged controls.
        store.applyConfigSnapshot({automation:{ranch_clean:true,ranch_harvest:true,ranch_share:true}},{accountId:'a'});
        assertGroup(read('a'),[...production,...tasks],false);
        assert.deepEqual(store.getConfigSnapshot('b'),b);
        // Worker receives a complete account snapshot through the same normalizer.
        store.applyConfigSnapshot(store.getConfigSnapshot('a'),{accountId:'worker',persist:false});
        assertGroup(read('worker'),[...production,...tasks],false);
        delete require.cache[require.resolve('./src/models/store')];
        const reloaded=require('./src/models/store');
        const auto=reloaded.getConfigSnapshot('a').automation;
        assert.equal(auto.ranch_auto_production,false);assert.equal(auto.ranch_auto_tasks,false);
        assertGroup(auto,[...production,...tasks],false);
        reloaded.applyConfigSnapshot({automation:{ranch_auto_production:true}},{accountId:'a'});
        assertGroup(reloaded.getAutomation('a'),production,true);
        assertGroup(reloaded.getAutomation('a'),tasks,false);
    `], { cwd: path.join(__dirname, '..'), env: { ...process.env, FARM_DATA_DIR: dir }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
});

test('confirmed ranch statistics cannot turn into a failed game operation when disk is unavailable', () => {
    const stats=loadWithMocks('services/ranch/statistics.js',{
        '../../config/runtime-paths':{getDataDir:()=>'/unused'},'../json-db':{readJsonFile:()=>null,writeJsonFileAtomic(){throw Error('disk full');}},
        '../../utils/utils':{getServerTimeSec:()=>1794898800,logWarn(){}},
    },{process:{env:{FARM_ACCOUNT_ID:'synthetic'}}});
    assert.doesNotThrow(()=>stats.record('harvest',{status:'confirmed',completed:2}));
    assert.equal(stats.snapshot().harvest,2);assert.equal(stats.getRevision(),1);
    stats.record('sell', { status:'confirmed', completed:3, rewards:[{id:1007,count:'400'}] });
    stats.record('sell', { status:'skipped', completed:3, rewards:[{id:1007,count:'400'}] });
    assert.equal(stats.snapshot().sell,3);assert.equal(stats.snapshot().income,'400');
});

test('friend patrol results update live counts without asking ranch pages to reread their own state', () => {
    const stats = loadWithMocks('services/ranch/statistics.js', {
        '../../utils/utils': { getServerTimeSec: () => 1794898800 },
    }, { process: { env: {} } });
    stats.record('cleanFriend', { status: 'confirmed', completed: 2 }, { inFriendPatrol: true });
    stats.record('steal', { status: 'confirmed', completed: 3 }, { inFriendPatrol: true });
    assert.equal(stats.getRevision(), 2);
    assert.equal(stats.getViewRevision(), 0);
    assert.equal(stats.snapshot().help, 2);
    assert.equal(stats.snapshot().steal, 3);
    stats.record('harvest', { status: 'confirmed' });
    stats.record('steal', { status: 'confirmed' });
    assert.equal(stats.getRevision(), 4);
    assert.equal(stats.getViewRevision(), 2);
});

test('clearing ranch logs from the panel preserves other account and farm memory logs', () => {
    const globalLogs = [
        {accountId:'a',meta:{module:'ranch'}}, {accountId:'a',tag:'牧场'},
        {accountId:'a',meta:{module:'farm'}}, {accountId:'b',meta:{module:'ranch'}},
    ];
    const persisted = [];
    const {createDataProvider} = require('../src/runtime/data-provider');
    const provider = createDataProvider({globalLogs,getAccounts:()=>({accounts:[{id:'a'},{id:'b'}]}),clearPersistedLogs:(...args)=>persisted.push(args)});
    assert.equal(provider.clearLogs('a',{module:'ranch'}).cleared,2);
    assert.deepEqual(globalLogs.map(l=>l.accountId+':'+l.meta.module),['a:farm','b:ranch']);
    assert.deepEqual(persisted,[['a','ranch']]);
});

test('ranch friend preparation does not wait for a shared farm query blocked by its scene', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/services/friend.js'), 'utf8');
    const body = source.slice(source.indexOf('async function getAllFriends('), source.indexOf('async function acceptFriends('));
    let direct = 0, shared = 0, timer;
    const friends = loadWithMocks('services/friend.js', {}, {
        waitForFriendConnection: async () => true, CONFIG: {platform:'qq'},
        syncKnownFriendGidsFromRecentVisitors: async () => {}, getEffectiveKnownQqFriendGids: () => [42],
        syncAllConfirmed: true, syncAllStartLogged: false, syncKnownFriendGidsFromFriends() {},
        friendRegistry: {replace(){}}, buildFriendReply: list => ({game_friends:list}),
        fetchSharedFriendSummaries: () => { shared++; return new Promise(() => {}); },
        friendOpenIdSync: {fetchSummaries: async () => { direct++; return {status:'success',friends:[{gid:42,name:'测试好友'}]}; }},
    }, body + '\nmodule.exports = {getAllFriends};');
    const farmRead = friends.getAllFriends(false,{syncSummary:true});
    void farmRead;
    await flush();
    const gate = loadWithMocks('services/game-scene-gate.js',{});
    try {
        const result = await Promise.race([
            gate.runSceneTransition(() => friends.getAllFriends(false,{syncSummary:true,shareSummary:false})),
            new Promise((_,reject) => {timer=setTimeout(()=>reject(Error('friend preparation deadlocked')),500);}),
        ]);
        assert.equal(result.game_friends[0].gid,42);
        assert.equal(shared,1);assert.equal(direct,1);
    } finally {clearTimeout(timer);}
});

test('partial ranch SyncAll neither touches farm state nor includes unresolved contacts; targeted reads use GIDs', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/services/friend.js'), 'utf8');
    const body = source.slice(source.indexOf('async function getAllFriends('), source.indexOf('async function acceptFriends('));
    const rows = [{ gid: 10, big_farm_status: {} }];
    let sends = 0;
    const friends = loadWithMocks('services/friend.js', {}, {
        waitForFriendConnection: async () => true, CONFIG: { platform: 'qq' },
        normalizeFriendGids: gids => gids, getEffectiveKnownQqFriendGids: () => [10, 20, 30],
        syncKnownFriendGidsFromFriends() {}, fetchQqFriendsByKnownGids: async options => options.gids.map(gid => ({ gid })),
        friendOpenIdSync: {
            fetchSummaries: async options => {
                sends++;
                assert.equal(options.globalSceneId, 2);
                return { status: 'incomplete', friends: rows, requested: 3, returned: 1 };
            }, markHydrationResult() {},
        },
        buildFriendReply: (list, status) => ({ list, status }),
    }, body + '\nmodule.exports = {getAllFriends};');
    const partial = await friends.getAllFriends(false, { ranchSummary: true, syncSummary: true, skipRecentVisitorsSync: true });
    assert.equal(partial.status.status, 'partial');
    assert.deepEqual(partial.list, rows);
    const targeted = await friends.getAllFriends(false, { syncSummary: true, gids: [20] });
    assert.deepEqual(targeted.list, [{ gid: 20 }]);
    assert.equal(sends, 1);
});

test('wechat ranch patrol reads scene-scoped summaries by GID without using OpenID SyncAll', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/services/friend.js'), 'utf8');
    const body = source.slice(source.indexOf('async function fetchWechatRanchFriendSummary()'), source.indexOf('async function acceptFriends('));
    const sourceFriends = [
        { gid: 10, open_id: 'WX-A', name: '好友甲', avatar_url: 'avatar-a' },
        { gid: 20, open_id: 'WX-B', remark: '好友乙', avatar_url: 'avatar-b' },
    ];
    let getAllCalls = 0, syncCalls = 0, syncOptions;
    const friends = loadWithMocks('services/friend.js', {}, {
        waitForFriendConnection: async () => true,
        isConnected: () => true,
        CONFIG: { platform: 'wx' },
        friendProtocol: {
            getAll: async () => { getAllCalls++; return { game_friends: sourceFriends }; },
            getRanchGameFriends: async (gids, options) => {
                syncCalls++;
                syncOptions = { gids, ...options };
                return { friends: [
                    { gid: 10, open_id: 'WX-A', big_farm_status: { can_help: true, help_count: 1 } },
                    { gid: 20, open_id: 'WX-B', big_farm_status: { can_steal: true, steal_lot_count: 2 } },
                ] };
            },
        },
        friendOpenIdSync: {
            recordFriends: () => assert.fail('WeChat ranch GID lookup must not persist unusable OpenID mappings'),
            fetchSummaries: async () => assert.fail('WeChat ranch GID lookup must not use SyncAll'),
        },
        dedupeFriendsByGid: rows => rows,
        extractReplyFriends: reply => reply.game_friends || [],
        normalizeFriendGids: gids => gids,
        toNum: Number,
        buildFriendReply: (rows, status = {}) => ({ game_friends: rows, _fetchStatus: status }),
    }, body + '\nmodule.exports = {getAllFriends};');

    const reply = await friends.getAllFriends(false, { ranchSummary: true });
    assert.equal(getAllCalls, 1);
    assert.equal(syncCalls, 1);
    assert.deepEqual(syncOptions.gids, [10, 20]);
    assert.equal(syncOptions.timeoutMs, 10000);
    assert.equal(syncOptions.requestOptions.skipGlobalReconnect, true);
    assert.equal(reply._fetchStatus.status, 'success');
    assert.equal(reply._fetchStatus.requested, 2);
    assert.equal(reply.game_friends[0].name, '好友甲');
    assert.equal(reply.game_friends[0].avatar_url, 'avatar-a');
    assert.equal(reply.game_friends[0].big_farm_status.can_help, true);
    assert.equal(reply.game_friends[1].remark, '好友乙');
    assert.equal(reply.game_friends[1].big_farm_status.steal_lot_count, 2);
});

test('wechat ranch summary sends every known GID in one request and merges all confirmed replies', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/services/friend.js'), 'utf8');
    const body = source.slice(source.indexOf('async function fetchWechatRanchFriendSummary()'), source.indexOf('function inFriendQuietHours('));
    const sourceFriends = Array.from({ length: 205 }, (_, index) => ({
        gid: index + 1,
        open_id: `base64url-${index + 1}`,
        name: `好友${index + 1}`,
    }));
    const requests = [];
    const friends = loadWithMocks('services/friend.js', {}, {
        friendProtocol: {
            getAll: async () => ({ game_friends: sourceFriends }),
            getRanchGameFriends: async gids => {
                requests.push(gids);
                return { friends: gids.map(gid => ({ gid, big_farm_status: { can_help: true } })) };
            },
        },
        dedupeFriendsByGid: rows => rows,
        extractReplyFriends: reply => reply.game_friends || [],
        normalizeFriendGids: gids => gids,
        toNum: Number,
        buildFriendReply: (rows, status = {}) => ({ game_friends: rows, _fetchStatus: status }),
    }, body + '\nmodule.exports = { fetchWechatRanchFriendSummary };');

    const reply = await friends.fetchWechatRanchFriendSummary();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].length, 205);
    assert.deepEqual(requests[0], sourceFriends.map(friend => friend.gid));
    assert.equal(reply._fetchStatus.status, 'success');
    assert.equal(reply._fetchStatus.requested, 205);
    assert.equal(reply.game_friends.length, 205);
    assert.equal(reply.game_friends[204].name, '好友205');
    assert.equal(reply.game_friends[204].big_farm_status.can_help, true);
});

test('wechat ranch summary retries only missing GIDs in fallback batches after a partial full-list reply', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/services/friend.js'), 'utf8');
    const body = source.slice(source.indexOf('async function fetchWechatRanchFriendSummary()'), source.indexOf('function inFriendQuietHours('));
    const sourceFriends = Array.from({ length: 205 }, (_, index) => ({
        gid: index + 1,
        name: `好友${index + 1}`,
    }));
    const requests = [];
    const friends = loadWithMocks('services/friend.js', {}, {
        friendProtocol: {
            getAll: async () => ({ game_friends: sourceFriends }),
            getRanchGameFriends: async gids => {
                requests.push(gids);
                const returnedGids = requests.length === 1 ? gids.slice(0, 20) : gids;
                return { friends: returnedGids.map(gid => ({ gid, big_farm_status: { can_help: true } })) };
            },
        },
        dedupeFriendsByGid: rows => rows,
        extractReplyFriends: reply => reply.game_friends || [],
        normalizeFriendGids: gids => gids,
        toNum: Number,
        buildFriendReply: (rows, status = {}) => ({ game_friends: rows, _fetchStatus: status }),
    }, body + '\nmodule.exports = { fetchWechatRanchFriendSummary };');

    const reply = await friends.fetchWechatRanchFriendSummary();
    assert.deepEqual(requests.map(request => request.length), [205, 100, 85]);
    assert.deepEqual(requests[1], sourceFriends.slice(20, 120).map(friend => friend.gid));
    assert.deepEqual(requests[2], sourceFriends.slice(120).map(friend => friend.gid));
    assert.equal(reply._fetchStatus.status, 'success');
    assert.equal(reply._fetchStatus.requested, 205);
    assert.equal(reply.game_friends.length, 205);
    assert.equal(reply.game_friends[204].big_farm_status.can_help, true);
});

test('wechat ranch summary does not log a warning for normal partial server replies', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/services/friend.js'), 'utf8');
    const body = source.slice(source.indexOf('async function fetchWechatRanchFriendSummary()'), source.indexOf('function inFriendQuietHours('));
    const sourceFriends = Array.from({ length: 205 }, (_, index) => ({ gid: index + 1, name: `好友${index + 1}` }));
    const warnings = [];
    let requestCount = 0;
    const friends = loadWithMocks('services/friend.js', {}, {
        friendProtocol: {
            getAll: async () => ({ game_friends: sourceFriends }),
            getRanchGameFriends: async gids => {
                requestCount++;
                return { friends: gids.slice(0, requestCount === 1 ? 20 : 45).map(gid => ({ gid })) };
            },
        },
        dedupeFriendsByGid: rows => rows,
        extractReplyFriends: reply => reply.game_friends || [],
        normalizeFriendGids: gids => gids,
        toNum: Number,
        logWarn: (...args) => warnings.push(args),
        buildFriendReply: (rows, status = {}) => ({ game_friends: rows, _fetchStatus: status }),
    }, body + '\nmodule.exports = { fetchWechatRanchFriendSummary };');

    const reply = await friends.fetchWechatRanchFriendSummary();
    assert.equal(reply._fetchStatus.status, 'partial');
    assert.equal(reply.game_friends.length, 110);
    assert.equal(warnings.length, 0);
});

test('wechat ranch patrol reports unavailable when the full request and fallback fail', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/services/friend.js'), 'utf8');
    const body = source.slice(source.indexOf('async function fetchWechatRanchFriendSummary()'), source.indexOf('async function acceptFriends('));
    let getAllCalls = 0, syncCalls = 0;
    const syncFailureLogs = [];
    const friends = loadWithMocks('services/friend.js', {}, {
        waitForFriendConnection: async () => true,
        isConnected: () => true,
        CONFIG: { platform: 'wx' },
        friendProtocol: {
            getAll: async () => { getAllCalls++; return { game_friends: [{ gid: 10, name: '好友', open_id: 'WX-A' }] }; },
            getRanchGameFriends: async () => { syncCalls++; throw new Error('RPC timeout'); },
        },
        friendOpenIdSync: {
            recordFriends: () => assert.fail('WeChat ranch GID lookup must not persist OpenID mappings'),
            fetchSummaries: async () => assert.fail('WeChat ranch GID lookup must not use SyncAll'),
        },
        logWarn: (_tag, _message, detail) => syncFailureLogs.push(detail),
        dedupeFriendsByGid: rows => rows,
        extractReplyFriends: reply => reply.game_friends || [],
        normalizeFriendGids: gids => gids,
        toNum: Number,
        buildFriendReply: (rows, status = {}) => ({ game_friends: rows, _fetchStatus: status }),
    }, body + '\nmodule.exports = {getAllFriends};');

    const unavailable = await friends.getAllFriends(false, { ranchSummary: true });
    assert.equal(unavailable._fetchStatus.status, 'unavailable');
    assert.equal(syncFailureLogs[0].reason, 'request_failed');
    assert.equal(syncFailureLogs[0].method, 'GetGameFriends');
    assert.equal(syncFailureLogs[0].error, 'RPC timeout');
    assert.equal(syncFailureLogs[0].timeoutMs, 10000);
    assert.equal(unavailable.game_friends.length, 0);
    const ordinary = await friends.getAllFriends(false);
    assert.equal(ordinary.game_friends[0].gid, 10);
    assert.equal(getAllCalls, 2);
    assert.equal(syncCalls, 2);
});

test('farm entry refusal suspends only that contact and expires without editing any friend lists', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/services/friend.js'), 'utf8');
    const handler = source.slice(source.indexOf('function handleFriendEnterError('), source.indexOf('function enterFastSummaryProtection('));
    const steal = source.slice(source.indexOf('async function visitFriendForSteal('), source.indexOf('async function visitFriendForImmersiveHelp('));
    const { createVisitDenials } = require('../src/services/friend-visit-denials');
    let clock = 10000, failuresLogged = 0;
    const calls = [];
    const farm = loadWithMocks('services/friend.js', {}, {
        toNum: Number, farmVisitDenials: createVisitDenials(() => clock), logWarn: () => { failuresLogged++; },
        enterFriendFarm: async gid => {
            calls.push(gid);
            if (gid === 1) throw Object.assign(new Error('不是好友无法拜访'), { code: 1002002 });
            return { lands: [] };
        },
        leaveFriendFarm: async () => {},
    }, handler + steal + '\nmodule.exports = { visitFriendForSteal };');
    const visit = gid => farm.visitFriendForSteal({ gid, name: String(gid) }, {}, 9, 'test');
    await visit(1); await visit(1);
    assert.equal((await visit(2)).entered, true);
    clock += 600000;
    await visit(1);
    assert.deepEqual(calls, [1, 2, 1]);
    assert.equal(failuresLogged, 2);
});
