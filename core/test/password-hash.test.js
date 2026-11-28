'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const { _test } = require('../src/models/user-store');

test('new user passwords use salted PBKDF2-SHA512', () => {
    const first = _test.hashPassword('ping4935-secure');
    const second = _test.hashPassword('ping4935-secure');
    assert.match(first, /^pbkdf2-sha512\$100000\$/);
    assert.notEqual(first, second);
    assert.equal(_test.verifyPassword('ping4935-secure', first), true);
    assert.equal(_test.verifyPassword('wrong', first), false);
    assert.equal(_test.needsRehash(first), false);
});

test('legacy plaintext and SHA256 passwords remain login-compatible and require upgrade', () => {
    const password = 'legacy-pass';
    const sha256 = crypto.createHash('sha256').update(password).digest('hex');
    assert.equal(_test.verifyPassword(password, password), true);
    assert.equal(_test.verifyPassword(password, sha256), true);
    assert.equal(_test.needsRehash(password), true);
    assert.equal(_test.needsRehash(sha256), true);
});

