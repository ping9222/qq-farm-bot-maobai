'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const coreRoot = path.join(root, 'core');
const compiler = path.join(root, 'web', 'node_modules', 'typescript', 'bin', 'tsc');
const outputRoot = path.join(coreRoot, 'src', '.ts-build-runtime');

if (!fs.existsSync(compiler)) throw new Error(`TypeScript compiler not found: ${compiler}`);
fs.rmSync(outputRoot, { recursive: true, force: true });
const result = spawnSync(process.execPath, [compiler, '-p', path.join(coreRoot, 'tsconfig.migrated.json')], {
  cwd: coreRoot,
  stdio: 'inherit',
});
if (result.status !== 0) process.exit(result.status || 1);

function copyCompiled(relativePath) {
  fs.copyFileSync(path.join(outputRoot, relativePath), path.join(coreRoot, 'src', relativePath));
}

[
  'utils/network.js', 'utils/reconnect-policy.js', 'services/scheduler.js',
  'controllers/admin.js', 'controllers/admin-storage-routes.js',
  'controllers/admin-appearance-routes.js', 'controllers/admin-activity-routes.js',
  'runtime/worker-manager.js', 'core/worker.js',
  'services/farm.js', 'services/farm-api.js', 'services/farm-land-analyzer.js',
  'services/farm-fertilizer.js', 'services/farming-orchestrator.js',
  'services/planting-service.js', 'services/farm-scheduler.js',
  'services/friend.js', 'services/friend-summary-batching.js', 'services/friend-work-state.js',
  'services/milk-tea-work.js', 'services/milk-tea.js',
  'services/friend-protocol.js', 'services/friend-visit-planner.js',
  'services/friend-scan-scheduler.js', 'services/friend-pet-cache.js',
  'v4/network-scheduling.js', 'v4/connection-lifecycle.js', 'v4/protocol-gateway.js',
  'v4/protocol-gateway-runtime.js',
  'config/ranch-automation.js',
  'services/ranch/actions.js',
  'services/ranch/automation.js',
  'services/ranch/book.js',
  'services/ranch/context.js',
  'services/ranch/contract.js',
  'services/ranch/daily-share.js',
  'services/ranch/daily-benefit.js',
  'services/ranch/daily.js',
  'services/ranch/friends.js',
  'services/ranch/friend-automation.js',
  'services/ranch/index.js',
  'services/ranch/model.js',
  'services/ranch/operation-state.js',
  'services/ranch/state.js',
  'services/ranch/transport.js',
  'services/muge-activity.js',
].forEach(copyCompiled);
fs.rmSync(outputRoot, { recursive: true, force: true });
console.log('Core TypeScript runtime modules compiled and applied.');
