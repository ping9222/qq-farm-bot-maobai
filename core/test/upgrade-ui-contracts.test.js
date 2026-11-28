const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..', '..');

test('API response interceptor redirects 401 but does not create global error toasts', () => {
    const source = fs.readFileSync(path.join(root, 'web/src/api/index.ts'), 'utf8');
    const interceptor = source.match(/api\.interceptors\.response\.use\([\s\S]*?\n\}\)/)?.[0] || '';
    assert.match(interceptor, /status === 401/);
    assert.match(interceptor, /return Promise\.reject\(error\)/);
    assert.doesNotMatch(interceptor, /toast\.(?:error|warning|info)/);
});

test('activity page has no removed yellow unavailable-data warning strip', () => {
    const source = fs.readFileSync(path.join(root, 'web/src/views/SeasonActivity.vue'), 'utf8');
    assert.doesNotMatch(source, /activity-inline-warning/);
});

test('activity tabs place Muge second', () => {
    const source = fs.readFileSync(path.join(root, 'web/src/views/SeasonActivity.vue'), 'utf8');
    const list = source.indexOf("{ key: 'list'");
    const muge = source.indexOf("{ key: 'muge'");
    const mystery = source.indexOf("{ key: 'mystery'");
    const solar = source.indexOf("{ key: 'solar'");
    assert.ok(list >= 0 && list < muge && muge < mystery && mystery < solar);
});

test('ranch friend log event names match the automation settings', () => {
    const source = fs.readFileSync(path.join(root, 'web/src/views/RanchOverview.vue'), 'utf8');
    for (const [event, label] of [
        ['ranch_steal', '好友产物偷取'],
        ['ranch_cleanFriend', '清理好友牧场'],
        ['ranch_friendProduce', '催生好友动物'],
        ['ranch_stroke', '抚摸巨大动物'],
        ['ranch_putMosquito', '向好友放蚊子'],
    ]) {
        assert.ok(source.includes(`${event}: '${label}'`), `${event} should display as ${label}`);
    }
    assert.match(source, /const isFriend = .*ranch_friendProduce/);
});

test('successful friend steal logs do not include the runner icon or redundant 偷菜 label', () => {
    const source = fs.readFileSync(path.join(root, 'core/src/services/friend.ts'), 'utf8');
    const visibleLogs = source.split('\n').filter(line => line.includes("log('好友'") && line.includes('当前宠物：'));
    assert.ok(visibleLogs.length > 0, 'expected friend action logs with current pet');
    assert.ok(visibleLogs.every(line => !line.includes('🏃') && !line.includes('偷菜【')));
});
