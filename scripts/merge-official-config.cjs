'use strict';

const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const sourceRoot = path.resolve(process.argv[2]);
const projectConfig = path.join(projectRoot, 'core/src/gameConfig');
const sourceConfig = path.join(sourceRoot, 'core/src/gameConfig');

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function mergeByKey(fileName, key, transform = value => value) {
  const targetPath = path.join(projectConfig, fileName);
  const sourcePath = path.join(sourceConfig, fileName);
  const current = readJson(targetPath);
  const official = readJson(sourcePath).map(transform);
  const officialByKey = new Map(official.map(item => [String(item[key]), item]));
  const seen = new Set();
  const merged = current.map(item => {
    const id = String(item[key]);
    const update = officialByKey.get(id);
    seen.add(id);
    return update ? { ...item, ...update } : item;
  });
  for (const item of official) {
    if (!seen.has(String(item[key]))) merged.push(item);
  }
  writeJson(targetPath, merged);
  console.log(`${fileName}: ${current.length} -> ${merged.length}`);
}

mergeByKey('ItemInfo.json', 'id', item => {
  const normalized = { ...item };
  const officialTrait = normalized['trait_id '] ?? normalized.trait_id;
  delete normalized['trait_id '];
  if (officialTrait !== undefined) normalized.trait_id = officialTrait;
  return normalized;
});
mergeByKey('Plant.json', 'id');
mergeByKey('RoleLevel.json', 'level');
mergeByKey('BuffCfg.json', 'id');
mergeByKey('MutantEffect.json', 'id', item => {
  const normalized = { ...item };
  const [type, param] = String(normalized.actions || '').split(':').map(Number);
  if (Number.isFinite(type)) normalized.effect_type = type;
  if (Number.isFinite(param)) normalized.param = String(param);
  return normalized;
});

for (const fileName of ['Illustrated.json', 'Land.json', 'LandLevel.json', 'LandLevelNeed.json']) {
  const sourcePath = path.join(sourceConfig, fileName);
  if (!fs.existsSync(sourcePath)) continue;
  const targetPath = path.join(projectConfig, fileName);
  if (!fs.existsSync(targetPath)) {
    fs.copyFileSync(sourcePath, targetPath);
    console.log(`added ${fileName}`);
  }
}

const collectionSource = path.join(sourceConfig, 'collections');
const collectionTarget = path.join(projectConfig, 'collections');
fs.mkdirSync(collectionTarget, { recursive: true });
for (const entry of fs.readdirSync(collectionSource, { withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
  const sourcePath = path.join(collectionSource, entry.name);
  const targetPath = path.join(collectionTarget, entry.name);
  if (!fs.existsSync(targetPath)) fs.copyFileSync(sourcePath, targetPath);
}
console.log('added missing collection configs');

function copyMissingFiles(sourceDir, targetDir) {
  if (!fs.existsSync(sourceDir)) return { count: 0, bytes: 0 };
  let count = 0;
  let bytes = 0;
  for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
    const sourcePath = path.join(sourceDir, entry.name);
    const targetPath = path.join(targetDir, entry.name);
    if (entry.isDirectory()) {
      const result = copyMissingFiles(sourcePath, targetPath);
      count += result.count;
      bytes += result.bytes;
    } else if (entry.isFile() && !fs.existsSync(targetPath)) {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.copyFileSync(sourcePath, targetPath);
      count++;
      bytes += fs.statSync(sourcePath).size;
    }
  }
  return { count, bytes };
}

for (const directory of ['seed_images_named']) {
  const result = copyMissingFiles(
    path.join(sourceConfig, directory),
    path.join(projectConfig, directory),
  );
  console.log(`${directory}: added ${result.count} files, ${result.bytes} bytes`);
}
