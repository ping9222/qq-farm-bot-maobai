const fs = require('node:fs');
const path = require('node:path');

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif)$/i;

function toAssetUrl(filename) {
    return filename
        ? `/game-config/seed_images_named/seed_images/${encodeURIComponent(filename)}`
        : '';
}

function findImageFilename(detailDir, itemId, preferredFilenames = []) {
    const id = Number(itemId) || 0;
    if (id <= 0 || !detailDir || !fs.existsSync(detailDir)) return '';

    const preferred = [...new Set([`${id}.png`, ...preferredFilenames.filter(Boolean)])];
    for (const filename of preferred) {
        const fullPath = path.join(detailDir, filename);
        if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) return filename;
    }

    const exactPrefix = `${id}_`;
    try {
        const files = fs.readdirSync(detailDir)
            .filter(filename => IMAGE_EXT_RE.test(filename))
            .sort((a, b) => a.localeCompare(b));
        return files.find(filename => filename === `${id}.png`)
            || files.find(filename => filename.startsWith(exactPrefix))
            || '';
    } catch (_) {
        return '';
    }
}

function getSkinSlotFromId(itemId) {
    const slot = Math.floor((Number(itemId) || 0) / 1000) % 10;
    return slot >= 1 && slot <= 8 ? slot : 1;
}

function resolveSkinImage(item, detailDir) {
    if (!item || !item.id) return '';

    const preferred = [];
    if (item.icon_res) {
        const parts = String(item.icon_res).split('/');
        const imageName = parts[parts.length - 2];
        if (imageName) preferred.push(`${item.id}_${imageName}.png`);
    }

    const manualImages = {
        204002: 'img_skin_tower_1',
        204003: 'img_skin_tower_1_1',
    };
    if (manualImages[item.id]) {
        preferred.push(`${item.id}_${manualImages[item.id]}.png`);
    }

    preferred.push(`${item.id}.png`);
    return toAssetUrl(findImageFilename(detailDir, item.id, preferred));
}

function isAvatarFrameItem(item) {
    if (!item || Number(item.type) !== 10) return false;
    const name = String(item.name || '');
    const iconRes = String(item.icon_res || '');
    return name.includes('头像框')
        || iconRes.includes('/avatarDetail/')
        || iconRes.includes('Head_bg');
}

function isNameplateItem(item) {
    if (!item || Number(item.type) !== 10) return false;
    const name = String(item.name || '');
    const iconRes = String(item.icon_res || '').toLowerCase();
    return name.includes('铭牌') || iconRes.includes('/nameplate/');
}

function getAvatarFrameId(item, frameMap) {
    if (!isAvatarFrameItem(item)) return 0;
    for (const [frameId, itemId] of Object.entries(frameMap || {})) {
        if (Number(itemId) === Number(item.id)) return Number(frameId) || 0;
    }
    return 0;
}

function resolveAvatarFrameImage(item, detailDir, preferredUrl = '') {
    if (preferredUrl) return preferredUrl;
    if (!item || !item.id) return '';
    const filename = findImageFilename(detailDir, item.id, [`${item.id}.png`]);
    return toAssetUrl(filename);
}

function resolveNameplateImage(item, detailDir) {
    if (!isNameplateItem(item)) return '';
    const preferred = [];
    const parts = String(item.icon_res || '').split('/');
    const imageName = parts[parts.length - 2];
    if (imageName) preferred.push(`${item.id}_${imageName}.png`);
    preferred.push(`${item.id}.png`);
    return toAssetUrl(findImageFilename(detailDir, item.id, preferred));
}

module.exports = {
    findImageFilename,
    getAvatarFrameId,
    getSkinSlotFromId,
    isAvatarFrameItem,
    isNameplateItem,
    resolveAvatarFrameImage,
    resolveNameplateImage,
    resolveSkinImage,
};
