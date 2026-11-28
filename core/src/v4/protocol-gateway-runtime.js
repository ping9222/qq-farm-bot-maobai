// @ts-nocheck
/**
 * Typed runtime boundary for the protocol gateway.
 *
 * The gateway implementation remains CommonJS-compatible for pkg/NAS builds;
 * all callers use this boundary so the implementation can be replaced by a
 * fully typed class incrementally without changing request call sites.
 */
const implementation = require('./protocol-gateway');
class ProtocolGatewayRuntime extends implementation.ProtocolGateway {
    request(serviceName, methodName, bodyBytes, timeoutMs, options = {}) {
        return super.request(serviceName, methodName, bodyBytes, timeoutMs, options);
    }
}
module.exports = {
    ProtocolGateway: ProtocolGatewayRuntime,
    classifyLane: implementation.classifyLane,
    CRITICAL_LANES: implementation.CRITICAL_LANES,
};
