// @ts-nocheck
'use strict';
Object.defineProperty(exports, "__esModule", { value: true });
const path = require('node:path');
const fs = require('node:fs');
const process = require('node:process');
const { getDataFile } = require('../config/runtime-paths');
const { getStateDatabase, SCHEMA_VERSION } = require('../persistence/sqlite-state');
const { getProtocolCompatibility } = require('../utils/proto');
function registerPublicStorageRoutes(app, options = {}) {
    const version = String(options.version || '');
    app.get('/api/health', (req, res) => {
        try {
            const database = getStateDatabase();
            const integrity = database.integrityCheck();
            const healthy = integrity === 'ok';
            return res.status(healthy ? 200 : 503).json({
                ok: healthy,
                data: {
                    status: healthy ? 'ready' : 'degraded',
                    uptime: process.uptime(),
                    version,
                    runtimeVersion: 4,
                    storage: { engine: 'sqlite', schemaVersion: SCHEMA_VERSION, integrity },
                },
            });
        }
        catch (error) {
            return res.status(503).json({ ok: false, error: error.message });
        }
    });
}
function registerProtectedStorageRoutes(app, options = {}) {
    const adminRequired = options.adminRequired;
    app.get('/api/protocol/compatibility', adminRequired, (req, res) => {
        try {
            res.json({ ok: true, data: getProtocolCompatibility() });
        }
        catch (error) {
            res.status(500).json({ ok: false, error: error.message });
        }
    });
    app.get('/api/storage/status', adminRequired, (req, res) => {
        try {
            const database = getStateDatabase();
            res.json({
                ok: true,
                data: {
                    engine: 'sqlite',
                    schemaVersion: SCHEMA_VERSION,
                    integrity: database.integrityCheck(),
                    legacyMigratedAt: Number(database.getMetadata('legacy_json_migrated_at')) || 0,
                    fingerprint: database.fingerprint(),
                },
            });
        }
        catch (error) {
            res.status(500).json({ ok: false, error: error.message });
        }
    });
    app.post('/api/storage/backup', adminRequired, async (req, res) => {
        try {
            const database = getStateDatabase();
            const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
            const target = getDataFile(path.join('backups', `state-v4-${timestamp}.sqlite`));
            await database.backup(target);
            res.json({ ok: true, data: { filename: path.basename(target), createdAt: Date.now() } });
        }
        catch (error) {
            res.status(500).json({ ok: false, error: error.message });
        }
    });
    app.get('/api/storage/backups/:filename', adminRequired, (req, res) => {
        const filename = String(req.params.filename || '');
        if (!/^state-v4-[\w.-]+\.sqlite$/.test(filename)) {
            return res.status(400).json({ ok: false, error: 'Invalid backup filename' });
        }
        const target = getDataFile(path.join('backups', filename));
        if (!fs.existsSync(target))
            return res.status(404).json({ ok: false, error: 'Backup not found' });
        return res.download(target, filename);
    });
}
module.exports = {
    registerPublicStorageRoutes,
    registerProtectedStorageRoutes,
};
