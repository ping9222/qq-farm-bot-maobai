/**
 * 新版微信 API 对接服务
 * 对接 http://154.222.18.134:8059 的微信机器人 API
 */
const { log, logWarn } = require('../utils/utils');

const DEFAULT_API_BASE = 'http://154.222.18.134:8059/api';

let apiBase = DEFAULT_API_BASE;

function setApiBase(url) {
  apiBase = url || DEFAULT_API_BASE;
}

async function apiPost(path, body = {}) {
  const url = `${apiBase}${path}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

async function apiGet(path, params = {}) {
  const qs = new URLSearchParams(params).toString();
  const url = `${apiBase}${path}${qs ? `?${  qs}` : ''}`;
  const res = await fetch(url);
  return res.json();
}

/**
 * 获取二维码（扫码登录）
 */
async function getQRCode(loginType = 'LoginGetQRCar') {
  const data = await apiPost(`/Login/${loginType}`, {});
  if (data.Success && data.Data) {
    return {
      success: true,
      uuid: data.Data.Uuid || data.Data.uuid || '',
      qrBase64: data.Data.QrBase64 || data.Data.qrBase64 || '',
    };
  }
  return { success: false, message: data.Message || '获取二维码失败' };
}

/**
 * 检查扫码状态
 */
async function checkQRCode(uuid) {
  const data = await apiPost(`/Login/LoginCheckQR?uuid=${encodeURIComponent(uuid)}`, {});
  if (data.Success) {
    const acctResp = data.Data?.acctSectResp || data.Data?.AcctSectResp || {};
    const userName = acctResp?.userName || acctResp?.UserName || '';
    const nickName = acctResp?.nickName || acctResp?.NickName || '微信用户';
    const status = data.Data?.status; // 0=待扫码, 1=已扫码待确认, 2=成功

    if (userName) {
      return { success: true, wxid: userName, nickname: nickName, status: 2 };
    }
    return { success: false, status: status ?? 0, message: '等待扫码' };
  }
  return { success: false, message: data.Message || '检查失败' };
}

/**
 * 获取农场 Code
 */
async function getFarmCode(wxid, appid = 'wx5306c5978fdb76e4') {
  const data = await apiPost('/Wxapp/JSLogin', { Wxid: wxid, Appid: appid });
  if (data.Success && data.Data?.code) {
    return { success: true, code: data.Data.code };
  }
  return { success: false, message: data.Data?.jsapiBaseresponse?.errmsg || data.Message || '获取Code失败' };
}

/**
 * 开启自动心跳
 */
async function startAutoHeartBeat(wxid) {
  const data = await apiPost('/Login/AutoHeartBeat', { Wxid: wxid });
  return { success: data.Success, message: data.Message };
}

/**
 * 获取 62 数据（用于自动登录）
 */
async function get62Data(wxid) {
  const data = await apiGet('/Login/Get62Data', { wxid });
  return data;
}

/**
 * 用 62 数据登录
 */
async function loginWith62Data(data62) {
  const data = await apiPost('/Login/Data62Login', { Data62: data62 });
  return { success: data.Success, wxid: data.Data?.acctSectResp?.userName || '' };
}

module.exports = {
  setApiBase,
  getQRCode,
  checkQRCode,
  getFarmCode,
  startAutoHeartBeat,
  get62Data,
  loginWith62Data,
};
