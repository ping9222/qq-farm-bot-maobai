'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const coreRoot = path.resolve(__dirname, '..');

test('admin, worker and production farm boundaries have TypeScript sources and CommonJS runtime output', () => {
    const modules = [
        'controllers/admin', 'controllers/admin-storage-routes',
        'controllers/admin-appearance-routes', 'controllers/admin-activity-routes',
        'runtime/worker-manager', 'core/worker',
        'services/farm', 'services/farm-api', 'services/farm-land-analyzer',
        'services/farm-fertilizer', 'services/farming-orchestrator',
        'services/planting-service', 'services/farm-scheduler',
    ];
    for (const name of modules) {
        assert.equal(fs.existsSync(path.join(coreRoot, 'src', `${name}.ts`)), true, `${name}.ts`);
        assert.equal(fs.existsSync(path.join(coreRoot, 'src', `${name}.js`)), true, `${name}.js`);
    }
});

test('compiled worker manager and farm barrel preserve their public entry points', () => {
    assert.equal(typeof require('../src/runtime/worker-manager').createWorkerManager, 'function');
    const farm = require('../src/services/farm');
    assert.equal(typeof farm.checkFarm, 'function');
    assert.equal(typeof farm.runFarmOperation, 'function');
    assert.equal(typeof farm.runFertilizerByConfig, 'function');
});

test('TypeScript build script applies every migrated runtime module', () => {
    const source = fs.readFileSync(path.resolve(coreRoot, '..', 'scripts', 'build-core-typescript.js'), 'utf8');
    for (const runtime of [
        'controllers/admin.js', 'runtime/worker-manager.js', 'core/worker.js',
        'services/farm.js', 'services/friend-protocol.js', 'services/friend-visit-planner.js',
        'services/friend-scan-scheduler.js', 'services/friend-pet-cache.js',
    ]) assert.match(source, new RegExp(runtime.replaceAll('.', '\\.')));
});
