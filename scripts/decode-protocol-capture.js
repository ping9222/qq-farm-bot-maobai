'use strict';

/**
 * Decode captured gatepb.Message files into reviewable JSON.
 * Usage:
 *   node scripts/decode-protocol-capture.js <file.bin|directory> [--method SyncAll] [--out decoded.json]
 *   node scripts/decode-protocol-capture.js <directory> --no-decrypt --compact
 */
const fs = require('node:fs');
const path = require('node:path');
let protobuf;
try { protobuf = require('protobufjs'); }
catch { protobuf = require(path.join(__dirname, '..', 'core', 'node_modules', 'protobufjs')); }
const { loadProtocolRoot, resolveRpcTypes } = require('./lib/protocol-schema');

const ROOT_DIR = path.resolve(__dirname, '..');
const PROTO_DIR = path.join(ROOT_DIR, 'core', 'src', 'proto');

function normalizeValue(value) {
    if (value == null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'bigint') return value.toString();
    if (typeof value === 'number') return Number.isSafeInteger(value) ? value : String(value);
    if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
        const buffer = Buffer.from(value);
        return { bytes: buffer.length, base64: buffer.toString('base64'), hex: buffer.toString('hex') };
    }
    if (Array.isArray(value)) return value.map(normalizeValue);
    if (value && typeof value.toString === 'function' && value.low != null && value.high != null) {
        return value.toString();
    }
    if (typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalizeValue(item)]));
    }
    return String(value);
}

function methodMatches(key, filter) {
    return !filter || key === filter || key.endsWith(`.${filter}`) || key.endsWith(filter);
}

async function decryptRequestBody(body, decrypt) {
    if (!decrypt || body.length === 0) return body;
    const cryptoWasm = require(path.join(ROOT_DIR, 'core', 'src', 'utils', 'crypto-wasm.js'));
    return Buffer.from(await cryptoWasm.decryptBuffer(body));
}

async function decodeCaptureBuffer(buffer, options = {}, context = {}) {
    const root = options.root || await loadProtocolRoot(protobuf, options.protoDir || PROTO_DIR);
    const gateType = root.lookupType('gatepb.Message');
    const eventType = root.lookupType('gatepb.EventMessage');
    const message = gateType.decode(buffer);
    const meta = message.meta || {};
    const messageType = Number(meta.message_type);
    const result = {
        file: context.file || '',
        messageType,
        sequence: normalizeValue(messageType === 1 ? meta.client_seq : meta.server_seq),
        service: String(meta.service_name || ''),
        method: String(meta.method_name || ''),
        typeName: '',
        known: false,
        decoded: null,
        raw: null,
    };
    let body = Buffer.from(message.body || []);

    if (messageType === 3) {
        const event = eventType.decode(body);
        const eventName = String(event.message_type || '');
        result.service = 'notify';
        result.method = eventName;
        result.typeName = eventName;
        body = Buffer.from(event.body || []);
        try {
            const type = root.lookupType(eventName);
            result.decoded = normalizeValue(type.toObject(type.decode(body), { longs: String, enums: String, defaults: false }));
            result.known = true;
        } catch (error) {
            result.raw = normalizeValue(body);
            result.error = error.message;
        }
        return result;
    }

    const mapping = resolveRpcTypes(result.service, result.method, messageType);
    result.typeName = mapping.typeName;
    if (!mapping.typeName) {
        result.raw = normalizeValue(body);
        result.error = `Unmapped RPC: ${mapping.key}`;
        return result;
    }
    if (messageType === 1) body = await decryptRequestBody(body, options.decrypt !== false);
    const type = root.lookupType(mapping.typeName);
    result.decoded = normalizeValue(type.toObject(type.decode(body), { longs: String, enums: String, defaults: false }));
    result.known = true;
    return result;
}

function listCaptureFiles(input) {
    const target = path.resolve(input);
    const stat = fs.statSync(target);
    if (stat.isFile()) return [target];
    if (!stat.isDirectory()) throw new Error(`Unsupported capture input: ${target}`);
    return fs.readdirSync(target)
        .filter(name => name.toLowerCase().endsWith('.bin'))
        .sort()
        .map(name => path.join(target, name));
}

async function decodeCaptureInput(input, options = {}) {
    const root = options.root || await loadProtocolRoot(protobuf, options.protoDir || PROTO_DIR);
    const output = [];
    for (const file of listCaptureFiles(input)) {
        try {
            const item = await decodeCaptureBuffer(fs.readFileSync(file), { ...options, root }, { file: path.basename(file) });
            const key = `${item.service}.${item.method}`;
            if (methodMatches(key, options.method || '')) output.push(item);
        } catch (error) {
            output.push({ file: path.basename(file), known: false, error: error.message });
        }
    }
    return output;
}

function parseArgs(argv) {
    const options = { input: '', method: '', output: '', decrypt: true, pretty: true };
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        if (arg === '--method') options.method = String(argv[++index] || '').trim();
        else if (arg === '--out' || arg === '-o') options.output = path.resolve(argv[++index] || '');
        else if (arg === '--no-decrypt') options.decrypt = false;
        else if (arg === '--compact') options.pretty = false;
        else if (arg === '--help' || arg === '-h') options.help = true;
        else if (!options.input) options.input = path.resolve(arg);
        else throw new Error(`Unknown argument: ${arg}`);
    }
    return options;
}

async function main(argv = process.argv.slice(2)) {
    const options = parseArgs(argv);
    if (options.help || !options.input) {
        console.log('Usage: node scripts/decode-protocol-capture.js <file.bin|directory> [--method name] [--out file] [--no-decrypt] [--compact]');
        return options.help ? 0 : 1;
    }
    const records = await decodeCaptureInput(options.input, options);
    const payload = JSON.stringify({ input: options.input, count: records.length, records }, null, options.pretty ? 2 : 0);
    if (options.output) fs.writeFileSync(options.output, `${payload}\n`);
    else console.log(payload);
    return records.some(item => item.error && !item.raw) ? 1 : 0;
}

if (require.main === module) {
    main().then(code => { process.exitCode = code; }).catch(error => {
        console.error(error.message || error);
        process.exitCode = 1;
    });
}

module.exports = {
    normalizeValue,
    methodMatches,
    decodeCaptureBuffer,
    decodeCaptureInput,
    listCaptureFiles,
    parseArgs,
    main,
};
