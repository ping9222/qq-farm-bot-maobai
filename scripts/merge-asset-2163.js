'use strict';

/**
 * Merge the 2026-10-15 game resource snapshot supplied with asset 2163.
 * Existing project data is kept in its original order; only missing records
 * are appended, with a small set of official metadata updates that are needed
 * for the supplied image names to resolve correctly.
 */
const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const targetRoot = path.join(projectRoot, 'core', 'src', 'gameConfig');
const sourceRoot = path.join(projectRoot, '_diagnostics', 'asset-2163');
const backupRoot = path.join(projectRoot, 'core', 'data', 'config-backups', `asset-2163-${Date.now()}`);

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function backupFile(file) {
  if (!fs.existsSync(file)) return;
  const relative = path.relative(targetRoot, file);
  const destination = path.join(backupRoot, relative);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(file, destination);
}

function itemId(row) {
  return String(row && row.id != null ? row.id : '');
}

function mergeArray(name, preserveFields = {}) {
  const target = path.join(targetRoot, name);
  const source = path.join(sourceRoot, name);
  const current = readJson(target);
  const incoming = readJson(source);
  const incomingById = new Map(incoming.map(row => [itemId(row), row]));
  const merged = current.map(row => {
    const id = itemId(row);
    const update = incomingById.get(id);
    if (!update) return row;
    const next = { ...row, ...update };
    for (const field of preserveFields[id] || []) {
      if (Object.prototype.hasOwnProperty.call(row, field)) next[field] = row[field];
      else delete next[field];
    }
    return next;
  });
  const existing = new Set(current.map(itemId));
  for (const row of incoming) {
    if (!existing.has(itemId(row))) merged.push(row);
  }
  backupFile(target);
  writeJson(target, merged);
  return { current: current.length, incoming: incoming.length, merged: merged.length };
}

function mergeObject(name) {
  const target = path.join(targetRoot, name);
  const source = path.join(sourceRoot, name);
  const current = readJson(target);
  const incoming = readJson(source);
  const merged = { ...current, ...incoming };
  backupFile(target);
  writeJson(target, merged);
  return { current: Object.keys(current).length, incoming: Object.keys(incoming).length, merged: Object.keys(merged).length };
}

function addMissingItemTypes() {
  const target = path.join(targetRoot, 'itemTypes.json');
  const itemInfo = readJson(path.join(sourceRoot, 'ItemInfo.json'));
  const current = readJson(target);
  const merged = { ...current };
  for (const item of itemInfo) {
    const id = String(item.id || '');
    if (!id || merged[id]) continue;
    const type = Number(item.type) || 0;
    const category = type === 5
      ? 'seed'
      : (type === 6 || type === 17 ? 'fruit' : (type === 10 || type === 18 || type === 32 ? 'tool' : 'other'));
    merged[id] = {
      id: Number(item.id),
      name: item.name || '',
      category,
      type,
      price_id: Number(item.price_id) || 0,
      price: Number(item.price) || 0,
    };
  }
  backupFile(target);
  writeJson(target, merged);
  return { current: Object.keys(current).length, merged: Object.keys(merged).length };
}

function copyImages() {
  const files = fs.readdirSync(sourceRoot).filter(file => /\.png$/i.test(file));
  const copied = [];
  for (const file of files) {
    const id = String(file.match(/^\d+/)?.[0] || '');
    if (!id) throw new Error(`Image has no item ID: ${file}`);
    const target = path.join(targetRoot, 'seed_images_named', 'seed_images', `${id}.png`);
    backupFile(target);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(sourceRoot, file), target);
    copied.push(path.relative(targetRoot, target).replaceAll('\\', '/'));
  }
  return copied;
}

fs.mkdirSync(backupRoot, { recursive: true });
const report = {
  backupRoot,
  itemInfo: mergeArray('ItemInfo.json', {
    // These fields were project-local links/guards and remain unchanged.
    202001: ['jumps'],
    301101: ['jumps'],
    1040: ['sells', 'sell_cond', 'cond_sells', 'activity_id'],
    2121: ['jumps'],
    101613: ['effectDesc'],
    301102: ['jumps'],
  }),
  plant: mergeArray('Plant.json'),
  itemTypes: addMissingItemTypes(),
  syncState: (() => {
    const target = path.join(targetRoot, 'sync-state.json');
    const source = path.join(sourceRoot, 'sync-state.json');
    backupFile(target);
    fs.copyFileSync(source, target);
    return 'updated';
  })(),
  avatarFrameMap: (() => {
    const target = path.join(targetRoot, 'avatarFrameMap.json');
    const current = readJson(target);
    if (current['2163'] !== 2163) {
      backupFile(target);
      current['2163'] = 2163;
      writeJson(target, current);
      return 'added 2163 -> 2163';
    }
    return 'already present';
  })(),
  images: copyImages(),
};

console.log(JSON.stringify(report, null, 2));
