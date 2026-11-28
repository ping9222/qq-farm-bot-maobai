'use strict';
const path = require('node:path');
const { createHash } = require('node:crypto');
const { getDataDir } = require('../../config/runtime-paths');
const { readJsonFile, writeJsonFileAtomic } = require('../json-db');
const { getServerTimeSec } = require('../../utils/utils');
let cache = null;
let revision = 0;
let viewRevision = 0;
function dateKey() { return new Date(getServerTimeSec() * 1000 + 8 * 3600000).toISOString().slice(0, 10); }
function file() {
    const id = process.env.FARM_ACCOUNT_ID;
    if (!id) return null;
    return path.join(getDataDir(), 'ranch-stats', createHash('sha256').update(id).digest('hex') + '.json');
}
function current() {
    const account = process.env.FARM_ACCOUNT_ID || '', date = dateKey();
    if (cache?.account === account && cache.date === date) return cache;
    const saved = file() ? readJsonFile(file(), () => null) : null;
    const validSaved = saved?.date === date && saved?.account === account ? saved : null;
    cache = { account, date, harvest:0, produce:0, clean:0, feed:0, steal:0, help:0, promote:0, disturb:0, sell:0, income:'0', pineconeSpent:'0', updatedAt:0, ...(validSaved || {}) };
    if (validSaved && (!Object.hasOwn(validSaved, 'promote') || !Object.hasOwn(validSaved, 'disturb'))) {
        cache.help = 0;
        cache.promote = 0;
        cache.disturb = 0;
    }
    if (cache.pineconeSpent === undefined) cache.pineconeSpent = '0';
    return cache;
}
function record(action, result, { inFriendPatrol = false } = {}) {
    if (!result || result.status !== 'confirmed') return;
    revision++;
    if (!inFriendPatrol) viewRevision++;
    const data = current();
    data.updatedAt = Date.now();
    const key = ({ harvest:'harvest', produce:'produce', clean:'clean', feed:'feed', steal:'steal', friendProduce:'promote', stroke:'disturb', cleanFriend:'help', putMosquito:'disturb', sell:'sell' })[action];
    if (key) data[key] += Math.max(0, Number(result.completed ?? 1));
    if (action === 'sell') for (const reward of result.rewards || []) if (Number(reward.id) === 1007) data.income = (BigInt(data.income) + BigInt(reward.count)).toString();
    if (action === 'exchange') for (const cost of result.costs || []) if (Number(cost.id) === 1008) data.pineconeSpent = (BigInt(data.pineconeSpent) + BigInt(cost.count)).toString();
    if ((key || action === 'sell' || action === 'exchange') && file()) {
        try { writeJsonFileAtomic(file(), data); }
        catch (error) { require('../../utils/utils').logWarn('牧场', `今日统计保存失败：${error.message}`, { module:'ranch', event:'ranch_statistics' }); }
    }
}
module.exports = { record, getRevision: () => revision, getViewRevision: () => viewRevision, snapshot: () => ({ ...current() }) };
