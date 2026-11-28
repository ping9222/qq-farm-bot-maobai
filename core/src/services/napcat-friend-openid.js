'use strict';

// Core -> NapCat gateway 的好友 OpenID 客户端。失败由调用方处理，不能影响账号上线。
async function getNapCatFriendOpenIds(uin, options = {}) {
  const value = String(uin || '').trim();
  if (!/^\d{5,20}$/.test(value)) throw new Error('QQ 号格式无效');
  const base = String(process.env.NAPCAT_GATEWAY_URL || '').trim().replace(/\/+$/, '');
  const token = String(process.env.NAPCAT_GATEWAY_TOKEN || '').trim();
  if (!base || !token) throw new Error('NapCat 网关未配置');
  const timeoutMs = Math.max(5000, Number(options.timeoutMs) || 130000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${base}/api/Friend/GetOpenIds`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', token },
      body: JSON.stringify({ uin: value }),
      signal: controller.signal,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || Number(body?.code) !== 0) {
      throw new Error(String(body?.message || body?.error || `NapCat 网关 HTTP ${response.status}`));
    }
    const data = body.data || {};
    const openIds = [...new Set((Array.isArray(data.openIds) ? data.openIds : [])
      .map(item => String(item || '').trim().toUpperCase())
      .filter(item => /^[A-F0-9]{32}$/.test(item)))];
    return { ...data, openIds, convertedCount: openIds.length };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { getNapCatFriendOpenIds };
