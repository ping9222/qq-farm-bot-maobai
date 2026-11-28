'use strict';

const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const targetPath = path.join(projectRoot, 'core', 'src', 'gameConfig', 'ItemInfo.json');
const sourcePath = path.resolve(process.argv[2] || '');

if (!sourcePath || !fs.existsSync(sourcePath)) {
    throw new Error('Usage: node scripts/merge-sell-metadata.js <source-ItemInfo.json>');
}

const target = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
const source = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
const sourceById = new Map(source.map(item => [Number(item && item.id) || 0, item]));
const fields = ['sells', 'sell_cond', 'cond_sells', 'activity_id'];
let updated = 0;

for (const item of target) {
    const metadata = sourceById.get(Number(item && item.id) || 0);
    if (!metadata) continue;
    for (const field of fields) {
        if (Object.prototype.hasOwnProperty.call(metadata, field)) item[field] = metadata[field];
    }
    updated++;
}

fs.writeFileSync(targetPath, `${JSON.stringify(target, null, 4)}\n`, 'utf8');
console.log(`Merged sell metadata into ${updated} item records.`);

