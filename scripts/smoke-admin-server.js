'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const port = Math.max(1024, Number(process.env.SMOKE_PORT) || 3014);
const dataDir = path.join(os.tmpdir(), `qq-farm-smoke-${process.pid}`);
fs.mkdirSync(dataDir, { recursive: true });

function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function main() {
    const child = spawn(process.execPath, ['client.js'], {
        cwd: path.join(root, 'core'),
        env: { ...process.env, ADMIN_PORT: String(port), FARM_DATA_DIR: dataDir },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
    });
    let output = '';
    child.stdout.on('data', value => { output += value.toString(); });
    child.stderr.on('data', value => { output += value.toString(); });
    try {
        for (let attempt = 0; attempt < 40; attempt += 1) {
            if (child.exitCode != null) throw new Error(`admin server exited early (${child.exitCode})\n${output}`);
            try {
                const response = await fetch(`http://127.0.0.1:${port}/api/health`);
                const body = await response.json();
                if (!response.ok || body.ok !== true || body.data?.status !== 'ready') {
                    throw new Error(`health endpoint returned ${response.status}: ${JSON.stringify(body)}`);
                }
                console.log(JSON.stringify({ ok: true, port, health: body.data }));
                return;
            } catch (error) {
                if (attempt === 39) throw new Error(`${error.message}\n${output}`);
                await wait(250);
            }
        }
    } finally {
        if (child.exitCode == null) {
            child.kill('SIGTERM');
            await Promise.race([
                new Promise(resolve => child.once('exit', resolve)),
                wait(2000),
            ]);
        }
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
}

main().catch(error => {
    console.error(error.message || error);
    process.exitCode = 1;
});
