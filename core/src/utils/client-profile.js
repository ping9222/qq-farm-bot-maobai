"use strict";

const { CONFIG, getDefaultSystemConfig } = require('../config/config');

const WX_CLIENT_VERSION = getDefaultSystemConfig().wxClientVersion;

function isWechatPlatform(platform = CONFIG.platform) {
    return ['wx', 'wechat'].includes(String(platform || '').trim().toLowerCase());
}

function resolvePlatformClientVersion(platform, configuredVersion) {
    const version = String(configuredVersion || '').trim();
    if (isWechatPlatform(platform)) return version || WX_CLIENT_VERSION;
    return version || CONFIG.clientVersion;
}

function getClientVersion() {
    return isWechatPlatform()
        ? resolvePlatformClientVersion(CONFIG.platform, CONFIG.wxClientVersion)
        : resolvePlatformClientVersion(CONFIG.platform, CONFIG.clientVersion);
}

// 微信登录使用桌面宿主字段；QQ 继续保留现有登录向量。
// 设备信息由宿主配置提供时优先使用，缺失字段不伪造 device_id。
function getLoginDeviceInfo() {
    const device = CONFIG.deviceInfo || {};
    if (!isWechatPlatform()) {
        return {
            client_version: getClientVersion(),
            sys_software: 'iOS 26.2.1',
            network: 'wifi',
            memory: '7672',
            device_id: 'iPhone X<iPhone18,3>',
        };
    }
    const info = {
        client_version: getClientVersion(),
        sys_software: String(device.sysSoftware || 'Windows'),
    };
    if (device.network) info.network = String(device.network);
    const memory = Number(device.memory);
    if (Number.isSafeInteger(memory) && memory > 0) info.memory = memory;
    if (device.deviceId) info.device_id = String(device.deviceId);
    return info;
}

module.exports = {
    WX_CLIENT_VERSION,
    isWechatPlatform,
    resolvePlatformClientVersion,
    getClientVersion,
    getLoginDeviceInfo,
};
