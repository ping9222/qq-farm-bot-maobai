/**
 * 统一错误类体系 — 替代分散的字符串抛出，支持错误码和结构化序列化
 *
 * 使用示例:
 *   throw new AppError('E_CONNECT', 'WebSocket 连接失败');
 *   throw new NetworkError('请求超时', { seq: 123 });
 *   throw new AuthError('登录凭证已过期', { gid: 12345 });
 */

/**
 * 应用层基础错误
 */
class AppError extends Error {
    /**
     * @param {string} code     - 机器可读错误码 (如 'E_CONNECT', 'E_AUTH_EXPIRED')
     * @param {string} message  - 人类可读描述
     * @param {object} [detail] - 附加诊断信息
     */
    constructor(code, message, detail = null) {
        super(message);
        this.name = this.constructor.name;
        this.code = code;
        this.detail = detail;
        this.timestamp = Date.now();
        // 保留正确的堆栈追踪
        if (Error.captureStackTrace) {
            Error.captureStackTrace(this, this.constructor);
        }
    }

    /** 用于 JSON 序列化（日志 / IPC 传输） */
    toJSON() {
        return {
            name: this.name,
            code: this.code,
            message: this.message,
            detail: this.detail,
            timestamp: this.timestamp,
        };
    }
}

/**
 * 网络层错误 — WebSocket 连接 / 消息收发失败
 */
class NetworkError extends AppError {
    constructor(message, detail = null) {
        super('E_NETWORK', message, detail);
    }
}

/**
 * 认证错误 — 登录失效 / 凭证过期 / 被踢下线
 */
class AuthError extends AppError {
    constructor(message, detail = null) {
        super('E_AUTH', message, detail);
    }
}

/**
 * 游戏 API 返回的业务错误 — 服务端拒绝操作
 */
class GameAPIError extends AppError {
    /**
     * @param {string} message
     * @param {object} [detail]
     * @param {number} [detail.retcode] - 服务端返回码
     * @param {string} [detail.api]     - 调用的 API 名称
     */
    constructor(message, detail = null) {
        super('E_GAME_API', message, detail);
    }
}

/**
 * 数据层错误 — 文件读写 / JSON 解析失败
 */
class DataError extends AppError {
    constructor(message, detail = null) {
        super('E_DATA', message, detail);
    }
}

/**
 * 配置错误 — 非法配置值 / 校验失败
 */
class ConfigError extends AppError {
    constructor(message, detail = null) {
        super('E_CONFIG', message, detail);
    }
}

module.exports = {
    AppError,
    NetworkError,
    AuthError,
    GameAPIError,
    DataError,
    ConfigError,
};
