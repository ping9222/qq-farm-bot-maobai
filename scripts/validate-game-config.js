'use strict';

// 配置/图片更新后的离线校验工具。它不修改文件，只报告缺失、损坏或重复
// 的配置和图片，适合在 NAS 更新资源后执行：node scripts/validate-game-config.js
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', 'core', 'src', 'gameConfig');
const jsonFiles = ['Plant.json', 'ItemInfo.json', 'MutantEffect.json', 'sync-state.json'];
const errors = [];
const counts = {};

for (const name of jsonFiles) {
  const file = path.join(root, name);
  if (!fs.existsSync(file)) {
    errors.push(`${name}: 文件不存在`);
    continue;
  }
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    counts[name] = Array.isArray(value) ? value.length : Object.keys(value || {}).length;
  } catch (error) {
    errors.push(`${name}: JSON 无法解析 (${error.message})`);
  }
}

function inspectIds(name) {
  const file = path.join(root, name);
  if (!fs.existsSync(file)) return;
  let value;
  try { value = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return; }
  if (!Array.isArray(value)) return;
  const ids = new Set();
  for (const row of value) {
    const id = Number(row && row.id) || 0;
    if (!id) continue;
    const key = String(id);
    if (ids.has(key)) errors.push(`重复 ID ${id}: ${name}`);
    else ids.add(key);
  }
}
inspectIds('Plant.json');
inspectIds('ItemInfo.json');
inspectIds('MutantEffect.json');

function walkImages(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walkImages(file);
    else if (/\.(png|jpe?g|webp|gif)$/i.test(entry.name)) {
      const stat = fs.statSync(file);
      if (stat.size < 32) errors.push(`图片文件过小或损坏: ${path.relative(root, file)}`);
    }
  }
}
walkImages(path.join(root, 'seed_images_named'));
walkImages(path.join(root, 'effects'));

const result = { ok: errors.length === 0, root, counts, errors };
console.log(JSON.stringify(result, null, 2));
process.exitCode = result.ok ? 0 : 1;
