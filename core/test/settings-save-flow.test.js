'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..', '..');

test('settings save submits automation in one request without an inline fertilizer RPC', () => {
    const store = fs.readFileSync(path.join(root, 'web/src/stores/setting.ts'), 'utf8');
    const settings = fs.readFileSync(path.join(root, 'web/src/composables/settings/useAppSettings.ts'), 'utf8');
    const provider = fs.readFileSync(path.join(root, 'core/src/runtime/data-provider.js'), 'utf8');

    assert.match(store, /automation:\s*newSettings\.automation/);
    assert.doesNotMatch(store, /api\.post\('\/api\/automation'/);
    assert.doesNotMatch(settings, /api\.post\('\/api\/fertilizer\/check-and-buy'/);
    assert.match(provider, /automation:\s*body\.automation/);
    assert.match(provider, /automation:\s*store\.getAutomation\(accountId\)/);
    assert.match(store, /landTypeFallbackStrategy:\s*newSettings\.landTypeFallbackStrategy/);
    assert.match(store, /landTypeSeedConfig:\s*newSettings\.landTypeSeedConfig/);
    assert.match(store, /bagPriorityLandTypes:\s*newSettings\.bagPriorityLandTypes/);
    assert.match(store, /bagSeedSeparateByLand:\s*newSettings\.bagSeedSeparateByLand/);
    assert.match(store, /bagSeedPriorityByLand:\s*newSettings\.bagSeedPriorityByLand/);
    assert.match(provider, /landTypeSeedConfig:\s*body\.landTypeSeedConfig/);
    assert.match(provider, /bagPriorityLandTypes:\s*body\.bagPriorityLandTypes/);
    assert.match(provider, /bagSeedSeparateByLand:\s*body\.bagSeedSeparateByLand/);
    assert.match(provider, /bagSeedPriorityByLand:\s*body\.bagSeedPriorityByLand/);
});
