const assert = require('node:assert/strict');
const test = require('node:test');

const {
  WX_CLIENT_VERSION,
  resolvePlatformClientVersion,
  getClientVersion,
  getLoginDeviceInfo,
} = require('../src/utils/client-profile');
const { CONFIG, getDefaultSystemConfig } = require('../src/config/config');
const { networkHarness, flush } = require('./helpers/session-harness');

test('QQ and WeChat resolve independently configured client versions', () => {
  assert.equal(WX_CLIENT_VERSION, '1.17.0.4_20261117');
  assert.equal(resolvePlatformClientVersion('wx', WX_CLIENT_VERSION), WX_CLIENT_VERSION);
  assert.equal(resolvePlatformClientVersion('wechat', 'custom-wx-version'), 'custom-wx-version');
  assert.equal(resolvePlatformClientVersion('wx', ''), WX_CLIENT_VERSION);
  assert.equal(resolvePlatformClientVersion('qq', 'custom-qq-version'), 'custom-qq-version');
  assert.equal(resolvePlatformClientVersion('qq', getDefaultSystemConfig().clientVersion), '1.17.0.4_20261117');
});

test('微信登录设备信息 does not reuse the QQ launch scene/device vector', () => {
  const saved = { platform: CONFIG.platform, clientVersion: CONFIG.clientVersion, wxClientVersion: CONFIG.wxClientVersion, deviceInfo: CONFIG.deviceInfo };
  try {
    CONFIG.platform = 'wx';
    CONFIG.clientVersion = getDefaultSystemConfig().clientVersion;
    CONFIG.wxClientVersion = getDefaultSystemConfig().wxClientVersion;
    CONFIG.deviceInfo = { sysSoftware: 'Windows test', network: 'wifi', memory: '8192', deviceId: 'wx-device' };
    assert.deepEqual(getLoginDeviceInfo(), {
      client_version: '1.17.0.4_20261117',
      sys_software: 'Windows test',
      network: 'wifi',
      memory: 8192,
      device_id: 'wx-device',
    });
  } finally {
    Object.assign(CONFIG, saved);
  }
});

test('QQ login device info and protocol client version use the upgraded default', () => {
  const saved = { platform: CONFIG.platform, clientVersion: CONFIG.clientVersion, wxClientVersion: CONFIG.wxClientVersion };
  try {
    CONFIG.platform = 'qq';
    CONFIG.clientVersion = getDefaultSystemConfig().clientVersion;
    assert.equal(getClientVersion(), '1.17.0.4_20261117');
    assert.deepEqual(getLoginDeviceInfo(), {
      client_version: '1.17.0.4_20261117',
      sys_software: 'iOS 26.2.1',
      network: 'wifi',
      memory: '7672',
      device_id: 'iPhone X<iPhone18,3>',
    });
  } finally {
    Object.assign(CONFIG, saved);
  }
});

for (const [platform, expectedVersion] of [['qq', '1.17.0.4_20261117'], ['wx', WX_CLIENT_VERSION]]) {
  test(`${platform} gateway, Login and Heartbeat carry the matching platform client version`, async (t) => {
    const saved = { platform: CONFIG.platform, clientVersion: CONFIG.clientVersion, wxClientVersion: CONFIG.wxClientVersion };
    CONFIG.platform = platform;
    CONFIG.clientVersion = getDefaultSystemConfig().clientVersion;
    CONFIG.wxClientVersion = getDefaultSystemConfig().wxClientVersion;
    t.after(() => Object.assign(CONFIG, saved));
    const h = await networkHarness(t, {
      config: { platform, clientVersion: CONFIG.clientVersion },
      clientProfile: require('../src/utils/client-profile'),
    });
    const socket = await h.online();
    assert.equal(new URL(socket.url).searchParams.get('ver'), expectedVersion);
    const modern = Number(expectedVersion.split('.')[1]) >= 15;
    assert.equal(socket.sent[0].meta.method_name, modern ? 'PlayerLogin' : 'Login');
    const login = h.types[modern ? 'PlayerLoginRequest' : 'LoginRequest'].decode(socket.sent[0].body);
    assert.equal(login.device_info.client_version, expectedVersion);
    assert.deepEqual(socket.sent.slice(0, modern ? 3 : 2).map(frame => frame.meta.method_name), modern
      ? ['PlayerLogin', 'GetUserSettings', 'PlayerSceneLogin']
      : ['Login', 'GetUserSettings']);

    h.advance(25000);
    const heartbeat = h.scheduler.fire('heartbeat_interval');
    await flush();
    const frame = socket.sent.at(-1);
    assert.equal(frame.meta.method_name, 'Heartbeat');
    assert.equal(h.types.HeartbeatRequest.decode(frame.body).client_version, expectedVersion);
    socket.reply(frame, 'HeartbeatReply');
    await heartbeat;
    assert.equal(h.terminals.length, 0);
  });
}
