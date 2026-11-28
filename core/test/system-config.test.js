const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const {
  getDefaultSystemConfig,
  normalizeSavedSystemConfig,
} = require('../src/config/config');

test('system config defaults match the current Android client', () => {
  assert.deepEqual(getDefaultSystemConfig(), {
    serverUrl: 'wss://gate-obt.nqf.qq.com/prod/ws',
    clientVersion: '1.17.0.4_20261117',
    clientVersionUpdatedAt: 1794888024122,
    wxClientVersion: '1.17.0.4_20261117',
    wxClientVersionUpdatedAt: 1794891946317,
    platform: 'qq',
    os: 'Android',
  });
});

test('legacy default system config migrates to the current Android client', () => {
  assert.deepEqual(normalizeSavedSystemConfig({
    serverUrl: 'wss://gate-obt.nqf.qq.com/prod/ws',
    clientVersion: '1.13.1.6_20260723',
    platform: 'qq',
    os: 'iOS',
  }), getDefaultSystemConfig());
});

test('previous QQ default migrates while preserving connection settings', () => {
  for (const platform of ['qq', 'QQ', ' QQ ']) {
    const saved = {
      serverUrl: 'wss://example.test/ws',
      clientVersion: '1.14.2.11_20260922',
      platform,
      os: 'iOS',
    };
    const normalized = normalizeSavedSystemConfig(saved);
    assert.equal(normalized.clientVersion, '1.17.0.4_20261117');
    assert.equal(normalized.wxClientVersion, '1.17.0.4_20261117');
    assert.equal(normalized.serverUrl, saved.serverUrl);
    assert.equal(normalized.platform, platform);
    assert.equal(normalized.os, saved.os);
    assert.equal(saved.clientVersion, '1.14.2.11_20260922');
  }
});

test('previous 1.14.2.15 defaults without timestamps migrate to the current version', () => {
  const saved = {
    ...getDefaultSystemConfig(),
    clientVersion: '1.14.2.15_20260922',
    clientVersionUpdatedAt: 0,
    wxClientVersion: '1.14.2.15_20260922',
    wxClientVersionUpdatedAt: 0,
  };
  const normalized = normalizeSavedSystemConfig(saved);
  assert.equal(normalized.clientVersion, '1.17.0.4_20261117');
  assert.equal(normalized.clientVersionUpdatedAt, 1794888024122);
  assert.equal(normalized.wxClientVersion, '1.17.0.4_20261117');
  assert.equal(normalized.wxClientVersionUpdatedAt, 1794891946317);
});

test('legacy single-version WeChat config migrates to the new independent platform defaults', () => {
  for (const platform of ['wx', 'wechat', ' WX ']) {
    const saved = {
      ...getDefaultSystemConfig(),
      platform,
      clientVersion: '1.14.2.11_20260922',
      os: 'Windows',
    };
    const normalized = normalizeSavedSystemConfig(saved);
    assert.equal(normalized.clientVersion, '1.17.0.4_20261117');
    assert.equal(normalized.wxClientVersion, '1.17.0.4_20261117');
    assert.equal(normalized.platform, platform);
    assert.equal(normalized.os, 'Windows');
  }
});

test('legacy custom QQ client versions without a save timestamp are preserved', () => {
  const saved = {
    ...getDefaultSystemConfig(),
    clientVersion: 'custom-qq-version',
    clientVersionUpdatedAt: 0,
  };
  const normalized = normalizeSavedSystemConfig(saved);
  assert.equal(normalized.clientVersion, 'custom-qq-version');
  assert.equal(normalized.clientVersionUpdatedAt, 0);
  assert.equal(normalized.wxClientVersion, '1.17.0.4_20261117');
});

test('platform custom versions saved after current official evidence timestamps remain independent', () => {
  const saved = {
    ...getDefaultSystemConfig(),
    clientVersion: 'custom-qq-version',
    clientVersionUpdatedAt: 1795000000000,
    wxClientVersion: 'custom-wx-version',
    wxClientVersionUpdatedAt: 1795000000001,
  };
  assert.deepEqual(normalizeSavedSystemConfig(saved), saved);
});

test('custom versions with evidence timestamps before the audited defaults migrate forward', () => {
  const normalized = normalizeSavedSystemConfig({
    ...getDefaultSystemConfig(),
    clientVersion: 'stale-qq-version',
    clientVersionUpdatedAt: 1792637519007,
    wxClientVersion: 'stale-wx-version',
    wxClientVersionUpdatedAt: 1792639106588,
  });
  assert.equal(normalized.clientVersion, '1.17.0.4_20261117');
  assert.equal(normalized.wxClientVersion, '1.17.0.4_20261117');
});

test('previous September 16 default migrates to the current client version', () => {
  assert.deepEqual(normalizeSavedSystemConfig({
    serverUrl: 'wss://gate-obt.nqf.qq.com/prod/ws',
    clientVersion: '1.14.1.10_20260916',
    platform: 'qq',
    os: 'Android',
  }), getDefaultSystemConfig());
});

test('previous Android default migrates to the current client version', () => {
  assert.deepEqual(normalizeSavedSystemConfig({
    serverUrl: 'wss://gate-obt.nqf.qq.com/prod/ws',
    clientVersion: '1.13.3.11_20260826',
    platform: 'qq',
    os: 'Android',
  }), getDefaultSystemConfig());
});

test('previous September Android default migrates to the current client version', () => {
  assert.deepEqual(normalizeSavedSystemConfig({
    serverUrl: 'wss://gate-obt.nqf.qq.com/prod/ws',
    clientVersion: '1.14.0.1_20260909',
    platform: 'qq',
    os: 'Android',
  }), getDefaultSystemConfig());
});

test('previous September 16 Android default migrates to the current client version', () => {
  assert.deepEqual(normalizeSavedSystemConfig({
    serverUrl: 'wss://gate-obt.nqf.qq.com/prod/ws',
    clientVersion: '1.14.0.4_20260911',
    platform: 'qq',
    os: 'Android',
  }), getDefaultSystemConfig());
});

test('custom system config is preserved', () => {
  const custom = {
    ...getDefaultSystemConfig(),
    serverUrl: 'wss://example.test/ws',
    clientVersion: 'custom-version',
    clientVersionUpdatedAt: 1795000000000,
    wxClientVersion: 'custom-wx-version',
    wxClientVersionUpdatedAt: 1795000000001,
    platform: 'wx',
    os: 'iOS',
  };
  assert.deepEqual(normalizeSavedSystemConfig(custom), custom);
});

test('stored system config defaults missing OS to Android', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-system-config-'));
  const script = `
    const store = require('./src/models/store');
    process.stdout.write(JSON.stringify(store.setSystemConfig({
      serverUrl: 'wss://example.test/ws',
      clientVersion: 'test-version',
      platform: 'qq',
    })));
  `;

  try {
    const result = spawnSync(process.execPath, ['-e', script], {
      cwd: path.resolve(__dirname, '..'),
      env: { ...process.env, FARM_DATA_DIR: dataDir },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).os, 'Android');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
