'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');

function parseOptions(args) {
    const options = {};
    for (let index = 0; index < args.length; index += 1) {
        const key = args[index];
        if (!key.startsWith('--') || index + 1 >= args.length) throw new Error(`Invalid option: ${key}`);
        options[key.slice(2)] = args[++index];
    }
    return options;
}

function counterDelta(previous, current) {
    const before = Number(previous) || 0;
    const after = Number(current) || 0;
    return after >= before ? after - before : after;
}

function metricKey(metric) {
    return [metric.lane || 'default', metric.group || '', metric.key || 'command'].join(':');
}

function updateCounters(target, current, fields) {
    const previous = target.previous || {};
    const reset = fields.some(field => Number(current[field]) < Number(previous[field] || 0));
    for (const field of fields) target[field] += counterDelta(previous[field], current[field]);
    if (reset) target.workerResets = (target.workerResets || 0) + 1;
    target.previous = current;
}

function endpointStats(data) {
    const rows = data?.v4?.protocol?.endpoints;
    return Array.isArray(rows) ? rows : [];
}

function queueStats(data) {
    const rows = data?.v4?.commandBus?.metrics;
    return Array.isArray(rows) ? rows : [];
}

function addSample(report, currentData, previousData) {
    const oldEndpoints = new Map(endpointStats(previousData).map(item => [item.key, item]));
    for (const item of endpointStats(currentData)) {
        const old = oldEndpoints.get(item.key) || {};
        const previous = { count: old.count, success: old.success, failed: old.failed, timeouts: old.timeouts };
        const aggregate = report.endpoints[item.key] || (report.endpoints[item.key] = {
            count: 0, success: 0, failed: 0, timeouts: 0, workerResets: 0, previous,
        });
        const current = { count: item.count, success: item.success, failed: item.failed, timeouts: item.timeouts };
        updateCounters(aggregate, current, Object.keys(current));
        aggregate.latestP50Ms = Number(item.p50Ms) || 0;
        aggregate.latestP95Ms = Number(item.p95Ms) || 0;
    }

    const oldQueue = new Map(queueStats(previousData).map(item => [metricKey(item), item]));
    for (const item of queueStats(currentData)) {
        const key = metricKey(item);
        const old = oldQueue.get(key) || {};
        const previous = {
            submitted: old.submitted, coalesced: old.coalesced, started: old.started,
            completed: old.completed, failed: old.failed, cancelled: old.cancelled,
            expired: old.expired, queueWaitMsTotal: old.queueWaitMsTotal,
            executionMsTotal: old.executionMsTotal,
        };
        const aggregate = report.queue[key] || (report.queue[key] = {
            submitted: 0, coalesced: 0, started: 0, completed: 0, failed: 0,
            cancelled: 0, expired: 0, queueWaitMsTotal: 0, executionMsTotal: 0, workerResets: 0, previous,
        });
        const current = {
            submitted: item.submitted, coalesced: item.coalesced, started: item.started,
            completed: item.completed, failed: item.failed, cancelled: item.cancelled,
            expired: item.expired, queueWaitMsTotal: item.queueWaitMsTotal,
            executionMsTotal: item.executionMsTotal,
        };
        updateCounters(aggregate, current, Object.keys(current));
        aggregate.key = item.key;
        aggregate.lane = item.lane;
        aggregate.group = item.group;
    }
}

function finalizeReport(report) {
    const durationMinutes = report.durationSec / 60;
    for (const item of Object.values(report.endpoints)) {
        item.requestsPerMinute = durationMinutes > 0 ? Number((item.count / durationMinutes).toFixed(2)) : 0;
        item.successRate = item.success + item.failed > 0
            ? Number((item.success / (item.success + item.failed)).toFixed(4))
            : null;
    }
    for (const item of Object.values(report.queue)) {
        item.avgQueueWaitMs = item.started > 0 ? Number((item.queueWaitMsTotal / item.started).toFixed(2)) : 0;
        item.avgExecutionMs = item.completed + item.failed > 0
            ? Number((item.executionMsTotal / (item.completed + item.failed)).toFixed(2))
            : 0;
        delete item.previous;
    }
    for (const item of Object.values(report.endpoints)) delete item.previous;
    return report;
}

async function capture(options) {
    const token = String(process.env.FARM_BENCH_TOKEN || '').trim();
    if (!token) throw new Error('Set FARM_BENCH_TOKEN to the current panel login token; it is never written to the report.');
    if (!options.base || !options.account) throw new Error('Capture requires --base and --account.');

    const base = new URL(options.base);
    const localHost = ['localhost', '127.0.0.1', '::1'].includes(base.hostname);
    if (base.username || base.password || base.search || base.hash) throw new Error('--base must not contain credentials, query parameters or a fragment.');
    if (base.protocol !== 'https:' && !(base.protocol === 'http:' && localHost)) {
        throw new Error('Use HTTPS for remote hosts; plain HTTP is allowed only on loopback.');
    }

    const durationSec = Math.max(60, Math.min(3600, Number(options.seconds) || 900));
    const intervalSec = Math.max(5, Math.min(60, Number(options.interval) || 15));
    const endpoint = new URL('/api/status', base.origin);
    const report = {
        schemaVersion: 1,
        label: String(options.label || 'run').slice(0, 80),
        capturedAt: new Date().toISOString(),
        durationSec,
        intervalSec,
        accountTag: crypto.createHash('sha256').update(String(options.account)).digest('hex').slice(0, 12),
        samples: 0,
        endpoints: {},
        queue: {},
    };

    const deadline = Date.now() + durationSec * 1000;
    let previousData = null;
    do {
        const response = await fetch(endpoint, {
            headers: { 'x-admin-token': token, 'x-account-id': String(options.account) },
            signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) throw new Error(`Status request failed with HTTP ${response.status}.`);
        const payload = await response.json();
        if (payload.ok !== true || !payload.data) throw new Error(`Status request was rejected: ${payload.error || 'missing account data'}.`);
        if (previousData) addSample(report, payload.data, previousData);
        previousData = payload.data;
        report.samples += 1;
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        await new Promise(resolve => setTimeout(resolve, Math.min(intervalSec * 1000, remaining)));
    } while (Date.now() < deadline);

    report.durationSec = Math.max(1, Math.round((Date.now() - new Date(report.capturedAt).getTime()) / 1000));
    finalizeReport(report);
    const outputPath = options.output || `account-performance-${report.label}-${Date.now()}.json`;
    fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
    console.log(`Saved ${report.samples} read-only samples to ${outputPath}`);
    console.log(`Captured ${Object.keys(report.endpoints).length} protocol endpoints and ${Object.keys(report.queue).length} queue groups.`);
}

function compare(beforePath, afterPath) {
    const before = JSON.parse(fs.readFileSync(beforePath, 'utf8'));
    const after = JSON.parse(fs.readFileSync(afterPath, 'utf8'));
    const sameAccount = before.accountTag === after.accountTag;
    const names = [...new Set([...Object.keys(before.endpoints || {}), ...Object.keys(after.endpoints || {})])].sort();
    const rows = names.map(key => {
        const a = before.endpoints?.[key] || {};
        const b = after.endpoints?.[key] || {};
        return {
            endpoint: key,
            reqMinBefore: a.requestsPerMinute ?? 0,
            reqMinAfter: b.requestsPerMinute ?? 0,
            successBefore: a.successRate ?? 'n/a',
            successAfter: b.successRate ?? 'n/a',
            timeoutBefore: a.timeouts ?? 0,
            timeoutAfter: b.timeouts ?? 0,
            p50BeforeMs: a.latestP50Ms ?? 0,
            p50AfterMs: b.latestP50Ms ?? 0,
            p95BeforeMs: a.latestP95Ms ?? 0,
            p95AfterMs: b.latestP95Ms ?? 0,
        };
    });
    console.log(JSON.stringify({
        sameAccount,
        before: { label: before.label, durationSec: before.durationSec },
        after: { label: after.label, durationSec: after.durationSec },
        warning: sameAccount ? null : 'Reports are from different account IDs.',
        percentileNote: 'P50/P95 are the status endpoint rolling values for the latest 100 requests at the end of each capture.',
        endpoints: rows,
    }, null, 2));
}

function usage() {
    console.log([
        'Capture: set FARM_BENCH_TOKEN, then run node scripts/account-performance.js capture --base http://127.0.0.1:3007 --account <id> [--seconds 900] [--interval 15] [--label before] [--output before.json]',
        'Compare: node scripts/account-performance.js compare before.json after.json',
    ].join('\n'));
}

async function main(args) {
    if (args[0] === 'compare' && args.length === 3) return compare(args[1], args[2]);
    if (args[0] === 'capture') return capture(parseOptions(args.slice(1)));
    usage();
    if (args[0] === '--help' || args[0] === '-h') return;
    process.exitCode = 2;
}

if (require.main === module) {
    main(process.argv.slice(2)).catch(error => {
        console.error(error.message || error);
        process.exitCode = 1;
    });
}

module.exports = { addSample, counterDelta, finalizeReport, metricKey };
