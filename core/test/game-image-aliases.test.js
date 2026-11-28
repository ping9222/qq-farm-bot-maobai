'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { materializeImageAliases } = require('../../scripts/materialize-game-image-aliases.cjs');

function withTempGameConfig(run) {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-image-aliases-'));
    try {
        return run(tempDir);
    }
    finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
}

test('materializes duplicate image paths as hard links and is safe to rerun', () => {
    withTempGameConfig((gameConfigDir) => {
        const imagesDir = path.join(gameConfigDir, 'seed_images_named');
        fs.mkdirSync(imagesDir, { recursive: true });
        const targetPath = path.join(imagesDir, 'canonical.png');
        const aliasPath = path.join(imagesDir, 'alias.png');
        fs.writeFileSync(targetPath, Buffer.from([1, 2, 3, 4]));
        fs.writeFileSync(path.join(gameConfigDir, '.image-aliases.json'), JSON.stringify({
            version: 1,
            aliases: { 'seed_images_named/alias.png': 'seed_images_named/canonical.png' },
        }));

        assert.deepEqual(materializeImageAliases(gameConfigDir), { restored: 1, skipped: false });
        assert.deepEqual(fs.readFileSync(aliasPath), fs.readFileSync(targetPath));
        assert.deepEqual(materializeImageAliases(gameConfigDir), { restored: 0, skipped: false });
    });
});

test('rejects alias paths that escape the game config directory', () => {
    withTempGameConfig((gameConfigDir) => {
        fs.writeFileSync(path.join(gameConfigDir, '.image-aliases.json'), JSON.stringify({
            version: 1,
            aliases: { '../outside.png': 'seed_images_named/canonical.png' },
        }));
        assert.throws(() => materializeImageAliases(gameConfigDir), /escapes the game config directory/);
    });
});

test('fails instead of creating an alias when its canonical image is missing', () => {
    withTempGameConfig((gameConfigDir) => {
        fs.writeFileSync(path.join(gameConfigDir, '.image-aliases.json'), JSON.stringify({
            version: 1,
            aliases: { 'seed_images_named/alias.png': 'seed_images_named/missing.png' },
        }));
        assert.throws(() => materializeImageAliases(gameConfigDir), /target is missing/);
    });
});
