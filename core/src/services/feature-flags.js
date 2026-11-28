const { getDataFile } = require('../config/runtime-paths');
const { readJsonFile, writeJsonFileAtomic } = require('./json-db');

const FEATURE_FLAGS_FILE = getDataFile('feature-flags.json');
const DEFAULT_FEATURE_FLAGS = Object.freeze({
    qingniangEnabled: false,
});

function getFeatureFlags() {
    const saved = readJsonFile(FEATURE_FLAGS_FILE, () => ({}));
    return {
        ...DEFAULT_FEATURE_FLAGS,
        qingniangEnabled: typeof saved.qingniangEnabled === 'boolean'
            ? saved.qingniangEnabled
            : DEFAULT_FEATURE_FLAGS.qingniangEnabled,
    };
}

function setFeatureFlags(patch = {}) {
    const current = getFeatureFlags();
    const next = {
        ...current,
        qingniangEnabled: patch.qingniangEnabled !== undefined
            ? patch.qingniangEnabled === true
            : current.qingniangEnabled,
    };
    writeJsonFileAtomic(FEATURE_FLAGS_FILE, next);
    return next;
}

function isQingniangEnabled() {
    return getFeatureFlags().qingniangEnabled;
}

module.exports = {
    DEFAULT_FEATURE_FLAGS,
    getFeatureFlags,
    setFeatureFlags,
    isQingniangEnabled,
};
