'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('quick-login profile is atomically persisted under its QQ number', t => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'napcat-profile-test-'));
    t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
    const workdir = path.join(tempRoot, 'work');
    const profileRoot = path.join(tempRoot, 'profiles');
    const modulePath = path.resolve(__dirname, '../../napcat/worker/napcat-openauth.js');
    const script = `
        const fs = require('node:fs');
        const path = require('node:path');
        const workdir = process.env.NAPCAT_WORKDIR;
        const profileRoot = process.env.NAPCAT_QUICK_LOGIN_ROOT;
        const source = path.join(workdir, 'session-home', '.config', 'QQ');
        fs.mkdirSync(path.join(source, 'versions'), { recursive: true });
        fs.writeFileSync(path.join(source, 'login-cache.json'), '{"session":"saved"}');
        fs.writeFileSync(path.join(source, 'versions', 'config.json'), '{}');
        require(${JSON.stringify(modulePath)}).saveQuickLoginProfile('123456789');
        const target = path.join(profileRoot, '123456789');
        if (!fs.existsSync(path.join(target, 'login-cache.json'))
            || !fs.existsSync(path.join(target, 'versions', 'config.json'))) process.exit(1);
    `;
    const result = spawnSync(process.execPath, ['-e', script], {
        encoding: 'utf8',
        env: {
            ...process.env,
            NAPCAT_WORKDIR: workdir,
            NAPCAT_QUICK_LOGIN_ROOT: profileRoot,
            NAPCAT_LAUNCH_MODE: 'process',
        },
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
});
