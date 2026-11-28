const assert = require('node:assert/strict');
const test = require('node:test');
const { getOfflineReminder } = require('../src/models/store');

test('offline reminder defaults to the QQ SMTP template', () => {
    const config = getOfflineReminder('__offline-reminder-default-test__');
    assert.equal(config.channel, 'smtp');
    assert.equal(config.offlineDeleteSec, 0);
    assert.equal(config.smtpHost, 'smtp.qq.com');
    assert.equal(config.smtpPort, 465);
    assert.equal(config.senderName, 'QQ农场挂机提醒');
    assert.equal(config.emailContent, 'QQ农场挂机掉线，请尽快查看');
    assert.equal(config.title, 'QQ农场挂机掉线通知');
});
