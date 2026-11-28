const { Buffer } = require('node:buffer');
/**
 * QR Code Login Module - 从 QRLib 集成
 */
const axios = require('axios');
const QRCode = require('qrcode');
const { CookieUtils, HashUtils } = require('../utils/qrutils');

const ChromeUA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/132 Safari/537.36';
function requestNonce() {
    return `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

class QRLoginSession {
    static Presets = {
        vip: {
            name: 'QQ会员 (VIP)',
            description: 'QQ会员官网',
            aid: '8000201',
            daid: '18',
            redirectUri: 'https://vip.qq.com/loginsuccess.html',
            referrer: 'https://xui.ptlogin2.qq.com/cgi-bin/xlogin?appid=8000201&style=20&s_url=https%3A%2F%2Fvip.qq.com%2Floginsuccess.html&maskOpacity=60&daid=18&target=self',
        },
        qzone: {
            name: 'QQ空间 (QZone)',
            description: 'QQ空间网页版',
            aid: '549000912',
            daid: '5',
            redirectUri: 'https://qzs.qzone.qq.com/qzone/v5/loginsucc.html?para=izone',
            referrer: 'https://qzone.qq.com/',
        },
    };

    static async requestQRCode(presetKey = 'vip') {
        const config = this.Presets[presetKey] || this.Presets.vip;

        const params = new URLSearchParams({
            appid: config.aid,
            e: '2',
            l: 'M',
            s: '3',
            d: '72',
            v: '4',
            t: String(Math.random()),
            daid: config.daid,
        });

        params.set('u1', config.redirectUri);

        const url = `https://ssl.ptlogin2.qq.com/ptqrshow?${params.toString()}`;

        try {
            const response = await axios.get(url, {
                responseType: 'arraybuffer',
                headers: {
                    'Referer': config.referrer || `https://xui.ptlogin2.qq.com/`,
                    'User-Agent': ChromeUA,
                }
            });

            const setCookie = response.headers['set-cookie'];
            const qrsig = CookieUtils.getValue(setCookie, 'qrsig');
            const qrcodeBase64 = Buffer.from(response.data).toString('base64');

            return { qrsig, qrcode: `data:image/png;base64,${qrcodeBase64}`, url };
        } catch (error) {
            console.error('Request QRCode Error:', error.message);
            throw error;
        }
    }

    static async checkStatus(qrsig, presetKey = 'vip') {
        const config = this.Presets[presetKey] || this.Presets.vip;
        const ptqrtoken = HashUtils.hash(qrsig);

        const params = new URLSearchParams({
            ptqrtoken: String(ptqrtoken),
            from_ui: '1',
            aid: config.aid,
            daid: config.daid,
            action: `0-0-${Date.now()}`,
            pt_uistyle: '40',
            js_ver: '21020514',
            js_type: '1'
        });

        params.set('u1', config.redirectUri);

        const api = `https://ssl.ptlogin2.qq.com/ptqrlogin?${params.toString()}`;

        try {
            const response = await axios.get(api, {
                headers: {
                    'Cookie': `qrsig=${qrsig}`,
                    'Referer': config.referrer || 'https://xui.ptlogin2.qq.com/',
                    'User-Agent': ChromeUA,
                },
            });

            const text = response.data;
            const matcher = /ptuiCB\((.+)\)/;
            const match = text.match(matcher);

            if (!match) {
                throw new Error('Invalid response format');
            }

            const args = [];
            const argMatcher = /'([^']*)'/g;
            for (let argMatch = argMatcher.exec(match[1]); argMatch !== null; argMatch = argMatcher.exec(match[1])) {
                args.push(argMatch[1]);
            }

            const [ret, , jumpUrl, , msg, nickname] = args;

            return {
                ret,
                msg,
                nickname,
                jumpUrl,
                cookie: response.headers['set-cookie']
            };
        } catch (error) {
            console.error('Check Status Error:', error.message);
            throw error;
        }
    }
}

class MiniProgramLoginSession {
    static QUA = 'V1_HT5_QDT_0.70.2209190_x64_0_DEV_D';

    static Presets = {
        farm: {
            name: 'QQ经典农场 (Farm)',
            description: 'QQ经典农场小程序',
            appid: '1112386029'
        }
    };

    static getHeaders() {
        return {
            'qua': MiniProgramLoginSession.QUA,
            'host': 'q.qq.com',
            'accept': 'application/json',
            'content-type': 'application/json',
            'user-agent': ChromeUA,
            'origin': 'https://q.qq.com',
            'referer': 'https://q.qq.com/',
        };
    }

    static async requestLoginCode() {
        try {
            let response;
            for (let attempt = 0; attempt < 3; attempt += 1) {
                response = await axios.get(`https://q.qq.com/ide/devtoolAuth/GetLoginCode?from=ide&_=${requestNonce()}`, {
                    headers: this.getHeaders(),
                    timeout: 15000,
                    validateStatus: () => true,
                });
                if (response.status !== 555 || attempt === 2) break;
                await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
            }

            const { code, data } = response.data;

            if (response.status !== 200) {
                throw new Error(`腾讯扫码服务返回HTTP ${response.status}`);
            }
            if (+code !== 0) {
                throw new Error('获取登录码失败');
            }

            const loginCode = String(data && data.code || '').trim();
            if (!loginCode) {
                throw new Error('腾讯接口未返回QQ登录码');
            }
            const loginUrl = `https://h5.qzone.qq.com/qqq/code/${loginCode}?_proxy=1&from=ide`;
            const image = await QRCode.toDataURL(loginUrl, {
                width: 300,
                margin: 1,
                errorCorrectionLevel: 'M',
            });

            return {
                code: loginCode,
                url: loginUrl,
                image,
            };
        } catch (error) {
            console.error('MP Request Login Code Error:', error.message);
            throw error;
        }
    }

    static async queryStatus(code) {
        try {
            let response;
            for (let attempt = 0; attempt < 3; attempt += 1) {
                response = await axios.get(`https://q.qq.com/ide/devtoolAuth/syncScanSateGetTicket?code=${encodeURIComponent(code)}&from=ide&_=${requestNonce()}`, {
                    headers: this.getHeaders(),
                    timeout: 15000,
                    validateStatus: () => true,
                });
                if (response.status !== 555 || attempt === 2) break;
                await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
            }

            if (response.status !== 200) {
                return { status: 'Error', msg: `腾讯扫码服务返回HTTP ${response.status}` };
            }

            const payload = response.data && typeof response.data === 'object' ? response.data : {};
            const resCode = payload.code;
            const data = payload.data;

            if (+resCode === 0) {
                if (!data || +data.ok !== 1) return { status: 'Wait' };
                // 这里的 data.nick 字段可能存在，需要确认返回结构
                return {
                    status: 'OK',
                    ticket: data.ticket,
                    uin: data.uin,
                    nickname: data.nick || '',
                    loginCode: String(code),
                };
            }

            // 腾讯接口在不同版本返回过 -10001 和 -10003，均表示二维码已使用/失效。
            if (+resCode === -10001 || +resCode === -10003) return { status: 'Used' };

            return { status: 'Error', msg: `腾讯扫码服务返回Code: ${resCode}` };
        } catch (error) {
            console.error('MP Query Status Error:', error.message);
            throw error;
        }
    }

    static async getAuthCode(ticket, appid = '1112386029', context = {}) {
        const loginCode = String(context.loginCode || '').trim();
        const uin = String(context.uin || '').trim();
        const requestBodies = [
            { appid, ticket, uin, code: loginCode },
            { appid, ticket, uin },
            { appid, ticket },
        ].map(body => Object.fromEntries(Object.entries(body).filter(([, value]) => value !== '')));
        const attempts = [];

        try {
            for (const body of requestBodies) {
                try {
                    const response = await axios.post('https://q.qq.com/ide/login', body, {
                        headers: this.getHeaders(),
                        timeout: 15000,
                        validateStatus: () => true,
                    });
                    const payload = response.data && typeof response.data === 'object' ? response.data : {};
                    const responseCodeText = String(payload.code === undefined || payload.code === null ? '' : payload.code).trim();
                    const errorMessage = String(payload.message || payload.msg || '').trim();
                    const nestedData = payload.data && typeof payload.data === 'object' ? payload.data : null;
                    const candidate = String(
                        (nestedData && (nestedData.authCode || nestedData.auth_code || nestedData.code))
                        || payload.authCode
                        || payload.auth_code
                        || (responseCodeText.length >= 6 && !/^-\d+$/.test(responseCodeText) ? responseCodeText : '')
                        || (typeof payload.data === 'string' ? payload.data : '')
                        || '',
                    ).trim();

                    if (response.status === 200 && /^[\w-]{6,128}$/.test(candidate)) {
                        return candidate;
                    }

                    attempts.push({
                        fields: Object.keys(body),
                        status: response.status,
                        code: responseCodeText,
                        message: errorMessage,
                    });
                } catch (error) {
                    attempts.push({ fields: Object.keys(body), error: error.message });
                }
            }

            const detail = attempts.map(item => item.message || item.error || item.code || `HTTP ${item.status}`).join('；');
            const hint = attempts.some(item => item.code === '-3000')
                ? '；腾讯拒绝为当前QQ生成农场 Code，可能是开发者工具授权权限限制'
                : '';
            throw new Error(`QQ农场授权失败${detail ? `（${detail}）` : ''}${hint}`);
        } catch (error) {
            console.error('MP Get Auth Code Error:', error.message);
            throw error;
        }
    }
}

module.exports = { QRLoginSession, MiniProgramLoginSession };
