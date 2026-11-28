'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const webRoot = path.join(__dirname, '..', '..', 'web', 'src', 'views', 'activity-center');

function readView(name) {
    return fs.readFileSync(path.join(webRoot, name), 'utf8');
}

test('pet diary sections keep shared surface tokens and explicit dark-mode coverage', () => {
    const source = readView('PetDiaryModernPage.vue');

    for (const token of [
        '--pd-surface: var(--c-surface',
        '--pd-surface-raised: var(--c-surface-raised',
        '--pd-surface-soft: var(--c-surface-soft',
        '--c-surface-2: var(--pd-surface-soft)',
    ]) {
        assert.ok(source.includes(token), `missing shared theme token: ${token}`);
    }

    for (const selector of [
        '.dark .pd-card',
        '.dark .pd-story-grid article',
        '.dark .pd-goods-grid article',
        '.dark .pd-term-grid > article',
        '.dark .pd-automation-group',
        '.dark .pd-friend-treasures',
    ]) {
        assert.ok(source.includes(selector), `missing dark-mode selector: ${selector}`);
    }
    assert.match(source, /<style>/);
    assert.doesNotMatch(source, /<style scoped>|:global\(\.dark\)|^\.dark\s*\{/m);
    assert.doesNotMatch(source, /backdrop-filter\s*:\s*blur/i);
});

test('treasure and charm dialogs keep dark surfaces, readable progress, and button states', () => {
    const source = readView('PetTreasurePanel.vue');

    for (const selector of [
        '.dark .pet-escort',
        '.dark .escort-scene',
        '.dark .escort-time',
        '.dark .escort-progress',
        '.dark .escort-value-card',
        '.dark .escort-treasure-card',
        '.dark .escort-charm-tile',
        '.dark .escort-button:not(.escort-primary)',
        '.dark .escort-primary:disabled',
    ]) {
        assert.ok(source.includes(selector), `missing dark-mode selector: ${selector}`);
    }
    assert.match(source, /<style>/);
    assert.doesNotMatch(source, /<style scoped>|:global\(\.dark\)|^\.dark\s*\{/m);
    assert.doesNotMatch(source, /backdrop-filter\s*:\s*blur/i);
});

test('shared confirmation and settings overlays do not blur the page compositor', () => {
    const confirm = fs.readFileSync(path.join(webRoot, '..', '..', 'components', 'ConfirmModal.vue'), 'utf8');
    const settings = fs.readFileSync(path.join(webRoot, '..', 'AppSettings.vue'), 'utf8');
    const activity = fs.readFileSync(path.join(webRoot, '..', 'SeasonActivity.vue'), 'utf8');
    const layout = fs.readFileSync(path.join(webRoot, '..', '..', 'layouts', 'DefaultLayout.vue'), 'utf8');
    assert.doesNotMatch(confirm, /backdrop-blur|backdrop-filter\s*:\s*blur/i);
    assert.doesNotMatch(settings, /backdrop-filter\s*:\s*blur/i);
    assert.match(activity, /onBeforeUnmount\(\(\) => \{\s*pendingAction\.value = null/);
    assert.match(layout, /watch\(\(\) => route\.path,[\s\S]*showRenewModal\.value = false/);
});
