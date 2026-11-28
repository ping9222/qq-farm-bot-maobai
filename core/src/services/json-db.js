const fs = require('node:fs');
const path = require('node:path');
const process = require('node:process');

let stateDatabase;

function resetJsonDbForTests() {
    try {
        if (stateDatabase && stateDatabase.db && stateDatabase.db.open) stateDatabase.close();
    } catch {}
    stateDatabase = undefined;
}

function getStateDatabaseForFile(filePath) {
    if (stateDatabase === null) return null;
    try {
        if (stateDatabase === undefined) {
            stateDatabase = require('../persistence/sqlite-state').getStateDatabase();
        }
        let document = stateDatabase.getDocument(filePath) || null;
        if (document && fs.existsSync(filePath)) {
            const modifiedAt = fs.statSync(filePath).mtimeMs || 0;
            if (modifiedAt > Number(document.updatedAt || 0) + 1) {
                const raw = fs.readFileSync(filePath, 'utf8');
                const value = JSON.parse(raw);
                document = stateDatabase.putDocument(filePath, value, { updatedAt: modifiedAt });
            }
        }
        return document;
    } catch {
        // Packaged legacy binaries may not include the native SQLite binding.
        // JSON remains a supported compatibility store in that environment.
        stateDatabase = null;
        return null;
    }
}

function mirrorJsonDocument(filePath, value, updatedAt = Date.now()) {
    if (stateDatabase === null) return;
    try {
        if (stateDatabase === undefined) {
            stateDatabase = require('../persistence/sqlite-state').getStateDatabase();
        }
        stateDatabase.putDocument(filePath, value, { updatedAt });
    } catch {
        stateDatabase = null;
    }
}

function ensureParentDir(filePath) {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
}

function readTextFile(filePath, fallback = '') {
    try {
        const document = getStateDatabaseForFile(filePath);
        if (document) return JSON.stringify(document.value, null, 2);
        if (!fs.existsSync(filePath)) return fallback;
        return fs.readFileSync(filePath, 'utf8');
    } catch {
        return fallback;
    }
}

function readJsonFile(filePath, fallbackFactory = () => ({})) {
    const fallback = typeof fallbackFactory === 'function' ? fallbackFactory() : (fallbackFactory || {});
    try {
        const document = getStateDatabaseForFile(filePath);
        if (document) return document.value;
        if (!fs.existsSync(filePath)) return fallback;
        const raw = fs.readFileSync(filePath, 'utf8');
        if (!raw || !raw.trim()) return fallback;
        return JSON.parse(raw);
    } catch {
        return fallback;
    }
}

function writeJsonFileAtomic(filePath, data, space = 2) {
    const json = JSON.stringify(data, null, space);
    writeTextFileAtomic(filePath, json);
}

function writeTextFileAtomic(filePath, text = '') {
    ensureParentDir(filePath);
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;

    let jsonValue;
    if (String(filePath).toLowerCase().endsWith('.json')) {
        try {
            jsonValue = JSON.parse(String(text));
        } catch {
            jsonValue = undefined;
        }
    }
    try {
        fs.writeFileSync(tmpPath, String(text), 'utf8');
        fs.renameSync(tmpPath, filePath);
        if (jsonValue !== undefined) {
            const modifiedAt = fs.statSync(filePath).mtimeMs || Date.now();
            mirrorJsonDocument(filePath, jsonValue, modifiedAt);
        }
    } finally {
        try {
            if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
            // ignore cleanup errors
        }
    }
}

module.exports = {
    readTextFile,
    readJsonFile,
    writeTextFileAtomic,
    writeJsonFileAtomic,
    resetJsonDbForTests,
};
