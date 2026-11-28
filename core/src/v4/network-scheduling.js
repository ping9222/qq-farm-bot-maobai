"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.INDEPENDENTLY_PACED_METHODS = void 0;
exports.setMethodThrottleOverride = setMethodThrottleOverride;
exports.getMethodThrottleOverride = getMethodThrottleOverride;
exports.isControlMethod = isControlMethod;
exports.getThrottleMs = getThrottleMs;
exports.classifyNetworkLane = classifyNetworkLane;
exports.INDEPENDENTLY_PACED_METHODS = new Set([
    'gamepb.plantpb.PlantService.Plant',
    'gamepb.plantpb.PlantService.Farming',
    'gamepb.plantpb.PlantService.PutInsects',
    'gamepb.plantpb.PlantService.PutWeeds',
]);
const METHOD_THROTTLE_OVERRIDES = new Map([
    ['gamepb.plantpb.PlantService.Fertilize', 150],
    ['gamepb.friendpb.FriendService.GetGameFriends', 320],
    ['gamepb.friendpb.FriendService.GetAll', 500],
    ['gamepb.friendpb.FriendService.SyncAll', 500],
    ['gamepb.visitpb.VisitService.Enter', 120],
    ['gamepb.visitpb.VisitService.Leave', 120],
]);
function setMethodThrottleOverride(serviceName, methodName, intervalMs) {
    const value = Math.max(0, Math.min(2000, Math.floor(Number(intervalMs) || 0)));
    METHOD_THROTTLE_OVERRIDES.set(`${serviceName}.${methodName}`, value);
    return value;
}
function getMethodThrottleOverride(serviceName, methodName) {
    return METHOD_THROTTLE_OVERRIDES.get(`${serviceName}.${methodName}`);
}
function isControlMethod(methodName) {
    return ['Login', 'Heartbeat', 'Offline', 'Logout'].includes(String(methodName));
}
function getThrottleMs(serviceName, methodName, options = {}) {
    if (options.criticalLane)
        return 0;
    const key = `${serviceName}.${methodName}`;
    return exports.INDEPENDENTLY_PACED_METHODS.has(key)
        ? 0
        : (METHOD_THROTTLE_OVERRIDES.get(key) ?? 0);
}
function classifyNetworkLane(methodName, requestedLane = '') {
    if (requestedLane)
        return requestedLane;
    if (isControlMethod(methodName))
        return 'control';
    if (/^(?:Get|List|Query|Fetch|Search|Check|Sync)/.test(String(methodName)))
        return 'read';
    return 'write';
}
module.exports = {
    INDEPENDENTLY_PACED_METHODS: exports.INDEPENDENTLY_PACED_METHODS,
    setMethodThrottleOverride,
    getMethodThrottleOverride,
    isControlMethod,
    getThrottleMs,
    classifyNetworkLane,
};
