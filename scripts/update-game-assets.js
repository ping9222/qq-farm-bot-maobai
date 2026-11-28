'use strict';

/**
 * 游戏配置/图片的安全更新器。
 *
 * 默认只检查，不写入：
 *   node scripts/update-game-assets.js --input <配置目录>
 * 应用更新（先校验、再备份、最后替换）：
 *   node scripts/update-game-assets.js --input <配置目录> --apply
 * 回滚某次更新：
 *   node scripts/update-game-assets.js --rollback data/config-backups/<时间戳>
 *
 * 不会在账号启动时自动运行，也不会删除未出现在输入目录中的旧资源。
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const GAME_CONFIG_ROOT = path.join(PROJECT_ROOT, 'core', 'src', 'gameConfig');
// Keep backups beside the account database so Docker upgrades preserve them in
// the mounted qq-farm-data volume.  FARM_DATA_DIR may point at a NAS bind mount;
// local checkouts fall back to core/data.
const DATA_ROOT = path.resolve(process.env.FARM_DATA_DIR || path.join(PROJECT_ROOT, 'core', 'data'));
const BACKUP_ROOT = path.join(DATA_ROOT, 'config-backups');
const CONFIG_FILES = [
    'Plant.json', 'ItemInfo.json', 'MutantEffect.json', 'sync-state.json', 'illustrated_seed_map.json',
    'illustrated/catalog.json', 'illustrated/buff-config.json', 'illustrated/mutant-bonuses.json',
    'illustrated/normal-levels.json', 'illustrated/mutant-levels.json',
];
const ALIASES = new Map([
    ['Illustrated.json', 'illustrated/catalog.json'],
    ['BuffCfg.json', 'illustrated/buff-config.json'],
]);
const IMAGE_DIRS = new Set(['seed_images_named', 'effects']);

function usage() {
    console.log('用法: node scripts/update-game-assets.js --input <目录> [--check|--apply]');
    console.log('      node scripts/update-game-assets.js --rollback <备份目录>');
}

function parseArgs(argv) {
    const options = { input: '', apply: false, rollback: '', json: false };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--help' || arg === '-h') { usage(); process.exit(0); }
        if (arg === '--input' || arg === '--source') options.input = path.resolve(argv[++i] || '');
        else if (arg === '--apply') options.apply = true;
        else if (arg === '--check' || arg === '--dry-run') options.apply = false;
        else if (arg === '--rollback') options.rollback = path.resolve(argv[++i] || '');
        else if (arg === '--json') options.json = true;
        else throw new Error(`未知参数: ${arg}`);
    }
    if (options.rollback && options.input) throw new Error('--rollback 不能与 --input 同时使用');
    if (!options.rollback && !options.input) throw new Error('缺少 --input 或 --rollback');
    if (options.rollback && options.apply) throw new Error('--rollback 不能与 --apply 同时使用');
    return options;
}

function inside(base, target) {
    const relative = path.relative(path.resolve(base), path.resolve(target));
    return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function hashFile(filePath) {
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function readJson(filePath, label, errors) {
    try {
        const value = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        return value;
    } catch (error) {
        errors.push(`${label}: JSON 解析失败 (${error.message})`);
        return null;
    }
}

function duplicateIds(value, label, errors) {
    if (!Array.isArray(value)) return;
    const ids = new Set();
    value.forEach((row, index) => {
        const id = Number(row && row.id) || 0;
        if (!id) return;
        if (ids.has(String(id))) errors.push(`${label}[${index}]: 重复 id ${id}`);
        ids.add(String(id));
    });
}

function validateJson(targetRelative, value, errors) {
    const label = targetRelative;
    if (value === null || value === undefined) return;
    if (['Plant.json', 'ItemInfo.json', 'MutantEffect.json', 'illustrated/catalog.json', 'illustrated/buff-config.json'].includes(targetRelative)) {
        if (!Array.isArray(value)) errors.push(`${label}: 顶层必须是数组`);
        duplicateIds(value, label, errors);
    }
    if (targetRelative === 'illustrated/catalog.json' && Array.isArray(value)) {
        const params = new Set();
        value.forEach((row, index) => {
            const param = Number(row && row.param) || 0;
            if (!param) errors.push(`${label}[${index}]: 缺少有效 param`);
            else if (params.has(String(param))) errors.push(`${label}[${index}]: 重复 param ${param}`);
            params.add(String(param));
        });
    }
    if (targetRelative === 'sync-state.json' && (typeof value !== 'object' || Array.isArray(value))) {
        errors.push(`${label}: 顶层必须是对象`);
    }
}

function walkImages(root, output, errors) {
    if (!fs.existsSync(root)) return;
    const visit = current => {
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
            const absolute = path.join(current, entry.name);
            if (entry.isDirectory()) visit(absolute);
            else if (/\.(png|jpe?g|webp|gif)$/i.test(entry.name)) {
                const relative = path.relative(root, absolute);
                if (!inside(root, absolute)) { errors.push(`图片路径越界: ${relative}`); continue; }
                if (fs.statSync(absolute).size < 32) errors.push(`图片文件过小或损坏: ${relative}`);
                output.push({ source: absolute, targetRelative: path.join(path.basename(root), relative).replaceAll('\\', '/') });
            }
        }
    };
    visit(root);
}

function findInputFile(inputRoot, targetRelative) {
    const candidates = [
        path.join(inputRoot, targetRelative),
        path.join(inputRoot, targetRelative.replace(/^illustrated\//, '')),
    ];
    for (const [alias, target] of ALIASES) if (target === targetRelative) candidates.push(path.join(inputRoot, alias));
    return candidates.find(file => fs.existsSync(file) && fs.statSync(file).isFile()) || '';
}

function collectCandidates(inputRoot) {
    const files = [];
    const errors = [];
    for (const targetRelative of CONFIG_FILES) {
        const source = findInputFile(inputRoot, targetRelative);
        if (source) files.push({ source, targetRelative });
    }
    walkImages(path.join(inputRoot, 'seed_images_named'), files, errors);
    walkImages(path.join(inputRoot, 'effects'), files, errors);
    if (!files.length) errors.push(`输入目录中未找到可更新的配置或图片: ${inputRoot}`);
    return { files, errors };
}

function validateCandidates(candidates) {
    const errors = [...candidates.errors];
    const seenTargets = new Set();
    const values = new Map();
    for (const candidate of candidates.files) {
        if (seenTargets.has(candidate.targetRelative)) { errors.push(`重复目标文件: ${candidate.targetRelative}`); continue; }
        seenTargets.add(candidate.targetRelative);
        const target = path.resolve(GAME_CONFIG_ROOT, candidate.targetRelative);
        if (!inside(GAME_CONFIG_ROOT, target)) { errors.push(`目标路径越界: ${candidate.targetRelative}`); continue; }
        if (candidate.targetRelative.endsWith('.json')) {
            const value = readJson(candidate.source, candidate.targetRelative, errors);
            values.set(candidate.targetRelative, value);
            validateJson(candidate.targetRelative, value, errors);
        }
    }
    return { errors, values };
}

function buildReport(files, validation) {
    const changed = [];
    const added = [];
    const unchanged = [];
    for (const file of files) {
        const target = path.resolve(GAME_CONFIG_ROOT, file.targetRelative);
        if (!inside(GAME_CONFIG_ROOT, target)) continue;
        if (!fs.existsSync(target)) added.push(file.targetRelative);
        else if (hashFile(file.source) !== hashFile(target)) changed.push(file.targetRelative);
        else unchanged.push(file.targetRelative);
    }
    return {
        ok: validation.errors.length === 0,
        configRoot: GAME_CONFIG_ROOT,
        files: files.length,
        changed,
        added,
        unchanged,
        errors: validation.errors,
    };
}

function replaceFile(source, target) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temp = `${target}.tmp-${process.pid}-${Date.now()}`;
    fs.copyFileSync(source, temp);
    try {
        fs.renameSync(temp, target);
    } catch (_) {
        // Windows 无法覆盖已有目标时退回安全复制，临时文件仍会被清理。
        fs.copyFileSync(temp, target);
        fs.rmSync(temp, { force: true });
    }
}

function createBackup(files) {
    const name = new Date().toISOString().replace(/[:.]/g, '-');
    const dir = path.join(BACKUP_ROOT, name);
    fs.mkdirSync(dir, { recursive: true });
    const manifest = { version: 1, createdAt: Date.now(), configRoot: GAME_CONFIG_ROOT, files: [] };
    for (const file of files) {
        const target = path.resolve(GAME_CONFIG_ROOT, file.targetRelative);
        if (!inside(GAME_CONFIG_ROOT, target)) throw new Error(`目标路径越界: ${file.targetRelative}`);
        const existed = fs.existsSync(target);
        const backupPath = path.join(dir, 'gameConfig', file.targetRelative);
        if (existed) {
            fs.mkdirSync(path.dirname(backupPath), { recursive: true });
            fs.copyFileSync(target, backupPath);
        }
        manifest.files.push({ relative: file.targetRelative, existed, sha256: existed ? hashFile(target) : '' });
    }
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
    return dir;
}

function rollback(backupDir) {
    const manifestPath = path.join(backupDir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) throw new Error(`备份清单不存在: ${manifestPath}`);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (!Array.isArray(manifest.files)) throw new Error('备份清单格式无效');
    let restored = 0;
    for (const entry of manifest.files) {
        const target = path.resolve(GAME_CONFIG_ROOT, entry.relative);
        if (!inside(GAME_CONFIG_ROOT, target)) throw new Error(`备份目标路径越界: ${entry.relative}`);
        if (entry.existed) {
            const source = path.resolve(backupDir, 'gameConfig', entry.relative);
            if (!inside(backupDir, source) || !fs.existsSync(source)) throw new Error(`备份文件缺失: ${entry.relative}`);
            replaceFile(source, target);
        } else {
            fs.rmSync(target, { force: true });
        }
        restored += 1;
    }
    return { ok: true, rollback: path.resolve(backupDir), restored };
}

function print(result, json) {
    if (json) console.log(JSON.stringify(result, null, 2));
    else {
        console.log(result.ok ? '游戏资源检查通过。' : '游戏资源检查失败。');
        if (result.changed) console.log(`变更: ${result.changed.length}，新增: ${result.added.length}，未变更: ${result.unchanged.length}`);
        if (result.backup) console.log(`备份: ${result.backup}`);
        if (result.errors && result.errors.length) for (const error of result.errors) console.error(`- ${error}`);
    }
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    if (options.rollback) { print(rollback(options.rollback), options.json); return; }
    const candidates = collectCandidates(options.input);
    const validation = validateCandidates(candidates);
    const report = buildReport(candidates.files, validation);
    if (report.ok && options.apply && (report.changed.length || report.added.length)) {
        const toApply = candidates.files.filter(file => report.changed.includes(file.targetRelative) || report.added.includes(file.targetRelative));
        const backup = createBackup(toApply);
        for (const file of toApply) replaceFile(file.source, path.resolve(GAME_CONFIG_ROOT, file.targetRelative));
        report.backup = backup;
        report.applied = toApply.map(file => file.targetRelative);
    }
    print(report, options.json);
    if (!report.ok) process.exitCode = 1;
}

try { main(); } catch (error) { console.error(error.message || error); process.exitCode = 1; }
