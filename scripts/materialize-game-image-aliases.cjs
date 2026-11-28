'use strict';

const fs = require('node:fs');
const path = require('node:path');

function resolveContainedPath(root, relativePath, label) {
    if (typeof relativePath !== 'string' || !relativePath || path.isAbsolute(relativePath)) {
        throw new Error(`Invalid ${label} path in image alias manifest`);
    }
    const resolved = path.resolve(root, relativePath);
    if (!resolved.startsWith(`${root}${path.sep}`)) {
        throw new Error(`Image alias ${label} escapes the game config directory`);
    }
    return resolved;
}

function materializeImageAliases(gameConfigDir) {
    const root = path.resolve(gameConfigDir);
    const manifestPath = path.join(root, '.image-aliases.json');
    if (!fs.existsSync(manifestPath)) return { restored: 0, skipped: true };

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (!manifest || manifest.version !== 1 || !manifest.aliases || typeof manifest.aliases !== 'object' || Array.isArray(manifest.aliases)) {
        throw new Error('Unsupported game image alias manifest');
    }

    let restored = 0;
    for (const [aliasRelativePath, targetRelativePath] of Object.entries(manifest.aliases)) {
        const aliasPath = resolveContainedPath(root, aliasRelativePath, 'alias');
        const targetPath = resolveContainedPath(root, targetRelativePath, 'target');
        if (aliasPath === targetPath) throw new Error('Image alias cannot point to itself');
        if (!fs.existsSync(targetPath) || !fs.statSync(targetPath).isFile()) {
            throw new Error(`Image alias target is missing: ${targetRelativePath}`);
        }

        if (fs.existsSync(aliasPath)) {
            const aliasStat = fs.statSync(aliasPath);
            const targetStat = fs.statSync(targetPath);
            const sameFile = aliasStat.dev === targetStat.dev && aliasStat.ino === targetStat.ino;
            const sameContent = aliasStat.isFile() && targetStat.isFile()
                && fs.readFileSync(aliasPath).equals(fs.readFileSync(targetPath));
            if (!sameFile && !sameContent) throw new Error(`Image alias already exists with different content: ${aliasRelativePath}`);
            continue;
        }

        fs.mkdirSync(path.dirname(aliasPath), { recursive: true });
        fs.linkSync(targetPath, aliasPath);
        restored += 1;
    }

    return { restored, skipped: false };
}

if (require.main === module) {
    const gameConfigDir = path.resolve(__dirname, '../core/src/gameConfig');
    const result = materializeImageAliases(gameConfigDir);
    process.stdout.write(result.skipped
        ? 'No image alias manifest; using source assets as provided.\n'
        : `Restored ${result.restored} game image aliases.\n`);
}

module.exports = { materializeImageAliases };
