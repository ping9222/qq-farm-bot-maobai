export interface ReconnectPolicyOptions {
  baseMs?: number;
  maxMs?: number;
  jitterMs?: number;
  random?: () => number;
}

/** Pure reconnect backoff policy shared by the JS runtime and future TS layer. */
export function nextReconnectDelay(
  attempt: number,
  options: ReconnectPolicyOptions = {},
): number {
  const n = Math.max(1, Number(attempt) || 1);
  const baseMs = Math.max(250, Number(options.baseMs) || 2000);
  const maxMs = Math.max(baseMs, Number(options.maxMs) || 60000);
  const jitterMs = Math.max(0, Number(options.jitterMs) || 1000);
  const exponential = Math.min(maxMs, baseMs * (2 ** Math.min(8, n - 1)));
  const random = options.random ?? Math.random;
  const jitter = Math.floor(Math.max(0, Math.min(1, Number(random()) || 0)) * jitterMs);
  return Math.min(maxMs + jitterMs, exponential + jitter);
}
