#!/usr/bin/env node
/**
 * 同机同时启动 YYB Go 取码服务 + core 主项目，Ctrl+C 一起退。
 * 用法：node scripts/dev-all.js   或   pnpm dev:all
 */
const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const root = path.resolve(__dirname, '..');
const procs = [];

function spawnProc(label, command, args, opts = {}) {
  const child = spawn(command, args, {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, FORCE_COLOR: '1' },
    ...opts,
  });
  child.stdout.on('data', d => process.stdout.write(`[${label}] ${d}`));
  child.stderr.on('data', d => process.stderr.write(`[${label}] ${d}`));
  child.on('exit', code => {
    console.log(`[${label}] exited with code ${code}`);
    shutdown();
  });
  procs.push(child);
}

function shutdown() {
  for (const c of procs) {
    if (!c.killed) {
      try { c.kill('SIGINT'); } catch {}
    }
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// 如前端未构建，先构建一次
const dist = path.join(root, 'web/dist/index.html');
if (!fs.existsSync(dist)) {
  console.log('[dev-all] web/dist 不存在，先构建前端 …');
  spawnSync('pnpm', ['build:web'], { stdio: 'inherit', cwd: root });
}

spawnProc('yyb-go', 'go', ['run', './cmd/yyb-go', '-host', '127.0.0.1', '-port', '8000'], { cwd: path.join(root, 'yyb-go') });
spawnProc('core', 'node', ['client.js'], { cwd: path.join(root, 'core') });

console.log('[dev-all] 已启动：yyb-go + core。Ctrl+C 一起退。');
