/** 邮箱奖励：每 5 分钟重新发现新邮件，只领取新增且可领取的邮件。 */

const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { log, toNum } = require('../utils/utils');
const { getTodayKey } = require('../utils/date-utils');
const { getItemById } = require('../config/gameConfig');

const DAILY_KEY = 'email_rewards';
const CHECK_COOLDOWN_MS = 5 * 60 * 1000;

let doneDateKey = '';
let trackedDateKey = '';
let lastCheckAt = 0;
let lastClaimAt = 0;
let inFlight = null;
const processedEmailIds = new Set();

function getDateKey() {
    return getTodayKey();
}

function resetDailyTrackingIfNeeded() {
    const today = getDateKey();
    if (trackedDateKey === today) return;
    trackedDateKey = today;
    doneDateKey = '';
    processedEmailIds.clear();
}

async function getEmailList(boxType = 1) {
    const body = types.GetEmailListRequest.encode(types.GetEmailListRequest.create({
        box_type: Number(boxType) || 1,
    })).finish();
    const { body: replyBody } = await sendMsgAsync(
        'gamepb.emailpb.EmailService', 'GetEmailList', body,
    );
    return types.GetEmailListReply.decode(replyBody);
}

async function claimEmail(boxType = 1, emailId = '') {
    const body = types.ClaimEmailRequest.encode(types.ClaimEmailRequest.create({
        box_type: Number(boxType) || 1,
        email_id: String(emailId || ''),
    })).finish();
    const { body: replyBody } = await sendMsgAsync(
        'gamepb.emailpb.EmailService', 'ClaimEmail', body,
    );
    return types.ClaimEmailReply.decode(replyBody);
}

async function batchClaimEmail(boxType = 1, emailIds = []) {
    const body = types.BatchClaimEmailRequest.encode(types.BatchClaimEmailRequest.create({
        box_type: Number(boxType) || 1,
        email_ids: (Array.isArray(emailIds) ? emailIds : [emailIds]).map(String).filter(Boolean),
    })).finish();
    const { body: replyBody } = await sendMsgAsync(
        'gamepb.emailpb.EmailService', 'BatchClaimEmail', body,
    );
    return types.BatchClaimEmailReply.decode(replyBody);
}

function normalizeBoxType(value) {
    return Number(value) === 2 ? 2 : 1;
}

function collectClaimableEmails(reply) {
    const emails = reply && Array.isArray(reply.emails) ? reply.emails : [];
    return emails.filter(mail => mail && mail.id && mail.has_reward === true && mail.claimed !== true);
}

function getRewardSummary(items) {
    const result = [];
    for (const item of (Array.isArray(items) ? items : [])) {
        const id = toNum(item && item.id);
        const count = toNum(item && item.count);
        if (count <= 0) continue;
        if (id === 1 || id === 1001) result.push(`金币${count}`);
        else if (id === 2 || id === 1101) result.push(`经验${count}`);
        else if (id === 1002) result.push(`点券${count}`);
        else {
            const config = getItemById(id);
            result.push(`${config && config.name ? config.name : `物品#${id}`}x${count}`);
        }
    }
    return result.join('/');
}

function isAlreadyClaimedError(error) {
    return /已领取|code=1009001|code=1021002/.test(String(error && error.message || ''));
}

function checkAndClaimEmails(force = false) {
    if (!inFlight) {
        inFlight = runEmailCheck(force).finally(() => { inFlight = null; });
    }
    return inFlight;
}

async function runEmailCheck(force) {
    resetDailyTrackingIfNeeded();
    const now = Date.now();
    if (!force && now - lastCheckAt < CHECK_COOLDOWN_MS) return { claimed: 0, rewardItems: 0 };
    lastCheckAt = now;

    try {
        // 串行读取两个邮箱，避免每日任务启动时同时占用两个 RPC 槽位。
        const boxes = [];
        for (const boxType of [1, 2]) {
            try {
                const reply = await getEmailList(boxType);
                boxes.push(...(reply.emails || []).map(mail => ({ ...mail, __boxType: boxType })));
            } catch {
                // 单个邮箱暂时失败不影响另一个邮箱和下个五分钟轮次。
            }
        }

        const merged = new Map();
        for (const mail of boxes) {
            const key = `${normalizeBoxType(mail.__boxType)}:${mail.id}`;
            if (!merged.has(key) || (mail.has_reward === true && mail.claimed !== true)) merged.set(key, mail);
        }

        const claimable = collectClaimableEmails({ emails: [...merged.values()] })
            .filter((mail) => {
                const key = `${normalizeBoxType(mail.__boxType)}:${mail.id}`;
                return !processedEmailIds.has(key);
            });
        if (claimable.length === 0) return { claimed: 0, rewardItems: 0 };

        const rewards = [];
        let claimed = 0;
        const byBox = new Map();
        for (const mail of claimable) {
            const boxType = normalizeBoxType(mail.__boxType);
            if (!byBox.has(boxType)) byBox.set(boxType, []);
            byBox.get(boxType).push(mail);
        }
        for (const [boxType, mails] of byBox) {
            const ids = mails.map(mail => String(mail.id)).filter(Boolean);
            if (!ids.length) continue;
            try {
                const reply = await batchClaimEmail(boxType, ids);
                if (Array.isArray(reply.items)) rewards.push(...reply.items);
            } catch {
                // A timeout can occur after the server already granted the rewards.
            }

            let fresh;
            try {
                fresh = await getEmailList(boxType);
            } catch {
                continue; // Wait for the next scheduled read to establish the state of this box.
            }
            const confirmed = new Set((fresh.emails || []).filter(mail => mail.claimed === true).map(mail => String(mail.id)));
            const pending = new Set(collectClaimableEmails(fresh).map(mail => String(mail.id)));
            for (const id of ids) {
                const key = `${boxType}:${id}`;
                if (confirmed.has(id)) {
                    processedEmailIds.add(key);
                    claimed++;
                    continue;
                }
                if (!pending.has(id)) continue;
                try {
                    const reply = await claimEmail(boxType, id);
                    if (Array.isArray(reply.items)) rewards.push(...reply.items);
                    processedEmailIds.add(key);
                    claimed++;
                } catch (error) {
                    if (isAlreadyClaimedError(error)) processedEmailIds.add(key);
                }
            }
        }

        if (claimed > 0) {
            doneDateKey = getDateKey();
            lastClaimAt = Date.now();
            const summary = getRewardSummary(rewards);
            log('邮箱', summary ? `领取成功 ${claimed} 封 → ${summary}` : `领取成功 ${claimed} 封`, {
                module: 'task', event: DAILY_KEY, result: 'ok', count: claimed,
            });
        }
        return { claimed, rewardItems: rewards.length };
    } catch (error) {
        log('邮箱', `领取邮箱奖励失败: ${error && error.message ? error.message : String(error)}`, {
            module: 'task', event: DAILY_KEY, result: 'error',
        });
        return { claimed: 0, rewardItems: 0 };
    }
}

module.exports = {
    getEmailList,
    claimEmail,
    batchClaimEmail,
    checkAndClaimEmails,
    getEmailDailyState: () => ({
        key: DAILY_KEY,
        doneToday: doneDateKey === getDateKey(),
        lastCheckAt,
        lastClaimAt,
        nextCheckAt: lastCheckAt > 0 ? lastCheckAt + CHECK_COOLDOWN_MS : 0,
    }),
};
