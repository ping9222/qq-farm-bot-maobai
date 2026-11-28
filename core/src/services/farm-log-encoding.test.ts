export {};
const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

it('keeps specific-seed shop warnings readable in Chinese', () => {
    const sourcePath = path.join(__dirname, '../../src/services/farm/planting.ts');
    const source = fs.readFileSync(sourcePath, 'utf8');

    assert.match(source, /logWarn\('商店', `查询指定种子失败: \$\{e\.message\}`\)/);
    assert.match(source, /logWarn\('种植', `指定种子 \$\{seedId\} 当前不可购买`\)/);
    assert.doesNotMatch(source, /鍟嗗簵|鏌ヨ|鎸囧畾|绉嶅瓙|褰撳墠|涓嶅彲|璐拱/);
});
