'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('../../web/node_modules/typescript');

function loadAccountSelection() {
    const filename = path.join(__dirname, '../../web/src/stores/account-selection.ts');
    const source = fs.readFileSync(filename, 'utf8');
    const compiled = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    const module = { exports: {} };
    vm.runInNewContext(`(function (exports, module) { ${compiled}\n})(module.exports, module);`, {
        module,
    }, { filename });
    return module.exports;
}

test('account request scopes reject stale replies across account switches, including switching back', () => {
    const selection = loadAccountSelection();
    selection.setAccountSelection('account-a');
    const oldRequest = selection.captureAccountRequest('account-a');
    assert.equal(selection.isAccountRequestCurrent(oldRequest), true);

    selection.setAccountSelection('account-b');
    assert.equal(selection.isAccountRequestCurrent(oldRequest), false);
    const accountBRequest = selection.captureAccountRequest('account-b');

    selection.setAccountSelection('account-a');
    assert.equal(selection.isAccountRequestCurrent(oldRequest), false);
    assert.equal(selection.isAccountRequestCurrent(accountBRequest), false);
    assert.equal(selection.isAccountRequestCurrent(selection.captureAccountRequest('account-a')), true);
    assert.equal(selection.isAccountRequestCurrent(selection.captureAccountRequest('')), false);
});
