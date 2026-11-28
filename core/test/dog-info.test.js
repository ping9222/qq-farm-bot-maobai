'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { parseDogSkillStates, parseDogClaimableGifts } = require('../src/services/dog-info');

test('GetDogInfo exposes live Tongqi Lianzhi triggered and remaining counts', () => {
    const capturedSkillState = Buffer.from('420b08d10f1019181e20a5bf05', 'hex');
    assert.deepEqual(parseDogSkillStates(capturedSkillState), [{
        skillId: 2001,
        dailyTriggeredCount: 25,
        dailyLimit: 30,
        dogId: 90021,
        dailyRemaining: 5,
    }]);
});

test('missing dog skill state stays unknown instead of reporting zero', () => {
    assert.deepEqual(parseDogSkillStates(Buffer.alloc(0)), []);
});

test('GetDogInfo exposes the current claimable Tongqi gift count', () => {
    const capturedRewardState = Buffer.from('0a01013819', 'hex');
    assert.equal(parseDogClaimableGifts(capturedRewardState), 25);
    assert.equal(parseDogClaimableGifts(Buffer.alloc(0)), null);
});

test('parses skill state after the preceding GetDogInfo fields', () => {
    const capturedDogInfo = Buffer.from(
        '0a180891bf051209e794b0e59bade78aac18e807200128643801'
        + '0a180892bf051209e789a7e7be8ae78aac18b817200128643801'
        + '0a180893bf051209e69691e782b9e78b97188827200128643801'
        + '0a15089bbf051206e69fafe59fba188827200128643801'
        + '0a1808a5bf051209e68aa4e4b8bbe78aac188827200128643801'
        + '10a5bf0518a4a87f20809a9e012a0a0894bf051080a305185a'
        + '2a080895bf051080e90f2a080896bf051080af1a3001381942'
        + '0b08d10f1019181e20a5bf05',
        'hex'
    );

    assert.deepEqual(parseDogSkillStates(capturedDogInfo), [{
        skillId: 2001,
        dailyTriggeredCount: 25,
        dailyLimit: 30,
        dogId: 90021,
        dailyRemaining: 5,
    }]);
});
