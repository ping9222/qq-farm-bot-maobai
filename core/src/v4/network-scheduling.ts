// @ts-nocheck
export type RequestLane = 'control' | 'heartbeat' | 'ace' | 'read' | 'write' | 'background';

export const INDEPENDENTLY_PACED_METHODS = new Set<string>([
  'gamepb.plantpb.PlantService.Plant',
  'gamepb.plantpb.PlantService.Farming',
  'gamepb.plantpb.PlantService.PutInsects',
  'gamepb.plantpb.PlantService.PutWeeds',
]);

const METHOD_THROTTLE_OVERRIDES = new Map<string, number>([
  ['gamepb.plantpb.PlantService.Fertilize', 150],
  ['gamepb.friendpb.FriendService.GetGameFriends', 320],
  ['gamepb.friendpb.FriendService.GetAll', 500],
  ['gamepb.friendpb.FriendService.SyncAll', 500],
  ['gamepb.visitpb.VisitService.Enter', 120],
  ['gamepb.visitpb.VisitService.Leave', 120],
]);

export function setMethodThrottleOverride(serviceName: string, methodName: string, intervalMs: number): number {
  const value = Math.max(0, Math.min(2000, Math.floor(Number(intervalMs) || 0)));
  METHOD_THROTTLE_OVERRIDES.set(`${serviceName}.${methodName}`, value);
  return value;
}

export function getMethodThrottleOverride(serviceName: string, methodName: string): number | undefined {
  return METHOD_THROTTLE_OVERRIDES.get(`${serviceName}.${methodName}`);
}

export function isControlMethod(methodName: string): boolean {
  return ['Login', 'Heartbeat', 'Offline', 'Logout'].includes(String(methodName));
}

export function getThrottleMs(serviceName: string, methodName: string, options: Record<string, any> = {}): number {
  if (options.criticalLane) return 0;
  const key = `${serviceName}.${methodName}`;
  return INDEPENDENTLY_PACED_METHODS.has(key)
    ? 0
    : (METHOD_THROTTLE_OVERRIDES.get(key) ?? 0);
}

export function classifyNetworkLane(methodName: string, requestedLane = ''): RequestLane {
  if (requestedLane) return requestedLane as RequestLane;
  if (isControlMethod(methodName)) return 'control';
  if (/^(?:Get|List|Query|Fetch|Search|Check|Sync)/.test(String(methodName))) return 'read';
  return 'write';
}

module.exports = {
  INDEPENDENTLY_PACED_METHODS,
  setMethodThrottleOverride,
  getMethodThrottleOverride,
  isControlMethod,
  getThrottleMs,
  classifyNetworkLane,
};
