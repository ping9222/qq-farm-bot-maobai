const assert = require('node:assert/strict');
const test = require('node:test');
const { isWechatPlatform } = require('../src/runtime/worker-manager');

test('only explicit WeChat platforms may enter the WeChat refresh path', () => {
    assert.equal(isWechatPlatform('wx'), true);
    assert.equal(isWechatPlatform('wechat'), true);
    assert.equal(isWechatPlatform('weixin'), true);
    assert.equal(isWechatPlatform('qq'), false);
    assert.equal(isWechatPlatform(''), false);
    assert.equal(isWechatPlatform(undefined), false);
});

