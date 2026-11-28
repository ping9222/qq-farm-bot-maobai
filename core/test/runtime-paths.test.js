const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
    getDataDir,
    getDataFile,
    getShareFilePath,
} = require('../src/config/runtime-paths');

test('FARM_DATA_DIR controls all writable data paths', () => {
    const previousDataDir = process.env.FARM_DATA_DIR;
    const configuredDir = path.join(os.tmpdir(), 'qq-farm-persistent-data');

    try {
        process.env.FARM_DATA_DIR = configuredDir;

        assert.equal(getDataDir(), path.normalize(configuredDir));
        assert.equal(getDataFile('accounts.json'), path.join(configuredDir, 'accounts.json'));
        assert.equal(getShareFilePath(), path.join(configuredDir, 'share.txt'));
    } finally {
        if (previousDataDir === undefined) delete process.env.FARM_DATA_DIR;
        else process.env.FARM_DATA_DIR = previousDataDir;
    }
});
