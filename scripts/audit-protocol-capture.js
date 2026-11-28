'use strict';

/**
 * 检查抓包中的 gatepb.Message 与当前 Protobuf 定义是否兼容。
 *
 * 用法：
 *   node scripts/audit-protocol-capture.js <抓包目录>
 *   node scripts/audit-protocol-capture.js <抓包目录> --method SyncAll
 *   node scripts/audit-protocol-capture.js <抓包目录> --no-decrypt
 *
 * 工具只读抓包文件，不会连接游戏，也不会修改项目文件。
 */
const fs = require('node:fs');
const path = require('node:path');
// The workspace keeps runtime dependencies in core/node_modules (pnpm does not
// hoist them to the repository root).  Resolve from there as well so the tool
// works both from a checkout and from the Docker image.
let protobuf;
try {
  protobuf = require('protobufjs');
} catch (_) {
  protobuf = require(path.join(__dirname, '..', 'core', 'node_modules', 'protobufjs'));
}

const ROOT_DIR = path.resolve(__dirname, '..');
const PROTO_DIR = path.join(ROOT_DIR, 'core', 'src', 'proto');
const { PROTO_NAMES, RPC_TYPES: SHARED_RPC_TYPES } = require('./lib/protocol-schema');

// 当前项目最常用的请求/响应对。未知 RPC 会被报告，但不会阻止其它帧继续审计。
const RPC_TYPES = {
  'gamepb.userpb.UserService.Login': ['gamepb.userpb.LoginRequest', 'gamepb.userpb.LoginReply'],
  'gamepb.userpb.UserService.Heartbeat': ['gamepb.userpb.HeartbeatRequest', 'gamepb.userpb.HeartbeatReply'],
  'gamepb.userpb.UserService.ReportArkClick': ['gamepb.userpb.ReportArkClickRequest', 'gamepb.userpb.ReportArkClickReply'],
  'gamepb.friendpb.FriendService.SyncAll': ['gamepb.friendpb.SyncAllRequest', 'gamepb.friendpb.SyncAllReply'],
  'gamepb.friendpb.FriendService.GetAll': ['gamepb.friendpb.GetAllRequest', 'gamepb.friendpb.GetAllReply'],
  // GetGameFriends reuses the regular friend-list reply envelope; there is no
  // separate GetGameFriendsReply message in friendpb.proto.
  'gamepb.friendpb.FriendService.GetGameFriends': ['gamepb.friendpb.GetGameFriendsRequest', 'gamepb.friendpb.GetAllReply'],
  'gamepb.visitpb.VisitService.Enter': ['gamepb.visitpb.EnterRequest', 'gamepb.visitpb.EnterReply'],
  'gamepb.visitpb.VisitService.Leave': ['gamepb.visitpb.LeaveRequest', 'gamepb.visitpb.LeaveReply'],
  'gamepb.plantpb.PlantService.AllLands': ['gamepb.plantpb.AllLandsRequest', 'gamepb.plantpb.AllLandsReply'],
  'gamepb.plantpb.PlantService.Plant': ['gamepb.plantpb.PlantRequest', 'gamepb.plantpb.PlantReply'],
  'gamepb.plantpb.PlantService.Fertilize': ['gamepb.plantpb.FertilizeRequest', 'gamepb.plantpb.FertilizeReply'],
  'gamepb.plantpb.PlantService.WaterLand': ['gamepb.plantpb.WaterLandRequest', 'gamepb.plantpb.WaterLandReply'],
  'gamepb.plantpb.PlantService.WeedOut': ['gamepb.plantpb.WeedOutRequest', 'gamepb.plantpb.WeedOutReply'],
  'gamepb.plantpb.PlantService.Insecticide': ['gamepb.plantpb.InsecticideRequest', 'gamepb.plantpb.InsecticideReply'],
  'gamepb.plantpb.PlantService.RemovePlant': ['gamepb.plantpb.RemovePlantRequest', 'gamepb.plantpb.RemovePlantReply'],
  'gamepb.plantpb.PlantService.PutInsects': ['gamepb.plantpb.PutInsectsRequest', 'gamepb.plantpb.PutInsectsReply'],
  'gamepb.plantpb.PlantService.PutWeeds': ['gamepb.plantpb.PutWeedsRequest', 'gamepb.plantpb.PutWeedsReply'],
  'gamepb.plantpb.PlantService.UpgradeLand': ['gamepb.plantpb.UpgradeLandRequest', 'gamepb.plantpb.UpgradeLandReply'],
  'gamepb.plantpb.PlantService.UnlockLand': ['gamepb.plantpb.UnlockLandRequest', 'gamepb.plantpb.UnlockLandReply'],
  'gamepb.plantpb.PlantService.CheckCanOperate': ['gamepb.plantpb.CheckCanOperateRequest', 'gamepb.plantpb.CheckCanOperateReply'],
  'gamepb.plantpb.PlantService.Farming': ['gamepb.plantpb.FarmingRequest', 'gamepb.plantpb.FarmingReply'],
  'gamepb.plantpb.PlantService.Harvest': ['gamepb.plantpb.HarvestRequest', 'gamepb.plantpb.HarvestReply'],
  'gamepb.itempb.ItemService.Bag': ['gamepb.itempb.BagRequest', 'gamepb.itempb.BagReply'],
  'gamepb.itempb.ItemService.Use': ['gamepb.itempb.UseRequest', 'gamepb.itempb.UseReply'],
  'gamepb.itempb.ItemService.BatchUse': ['gamepb.itempb.BatchUseRequest', 'gamepb.itempb.BatchUseReply'],
  'gamepb.itempb.ItemService.Sell': ['gamepb.itempb.SellRequest', 'gamepb.itempb.SellReply'],
  'gamepb.itempb.ItemService.LockItems': ['gamepb.itempb.LockItemsRequest', 'gamepb.itempb.LockItemsReply'],
  'gamepb.itempb.ItemService.UnlockItems': ['gamepb.itempb.UnlockItemsRequest', 'gamepb.itempb.UnlockItemsReply'],
  'gamepb.shoppb.ShopService.ShopInfo': ['gamepb.shoppb.ShopInfoRequest', 'gamepb.shoppb.ShopInfoReply'],
  'gamepb.shoppb.ShopService.ShopProfiles': ['gamepb.shoppb.ShopProfilesRequest', 'gamepb.shoppb.ShopProfilesReply'],
  'gamepb.shoppb.ShopService.BuyGoods': ['gamepb.shoppb.BuyGoodsRequest', 'gamepb.shoppb.BuyGoodsReply'],
  'gamepb.mallpb.MallService.GetMallListBySlotType': ['gamepb.mallpb.GetMallListBySlotTypeRequest', 'gamepb.mallpb.GetMallListBySlotTypeResponse'],
  'gamepb.illustratedpb.IllustratedService.GetIllustratedListV2': ['gamepb.illustratedpb.GetIllustratedListV2Request', 'gamepb.illustratedpb.GetIllustratedListV2Reply'],
  'gamepb.illustratedpb.IllustratedService.GetIllustratedLevelListV2': ['gamepb.illustratedpb.GetIllustratedLevelListV2Request', 'gamepb.illustratedpb.GetIllustratedLevelListV2Reply'],
  'gamepb.taskpb.TaskService.TaskInfo': ['gamepb.taskpb.TaskInfoRequest', 'gamepb.taskpb.TaskInfoReply'],
  'gamepb.taskpb.TaskService.ClaimTaskReward': ['gamepb.taskpb.ClaimTaskRewardRequest', 'gamepb.taskpb.ClaimTaskRewardReply'],
  'gamepb.taskpb.TaskService.BatchClaimTaskReward': ['gamepb.taskpb.BatchClaimTaskRewardRequest', 'gamepb.taskpb.BatchClaimTaskRewardReply'],
  'gamepb.taskpb.TaskService.ClaimDailyReward': ['gamepb.taskpb.ClaimDailyRewardRequest', 'gamepb.taskpb.ClaimDailyRewardReply'],
  'gamepb.activitypb.ActivityService.List': ['gamepb.activitypb.ListRequest', 'gamepb.activitypb.ListReply'],
  'gamepb.activitypb.ActivityService.GetGroup': ['gamepb.activitypb.GetGroupRequest', 'gamepb.activitypb.GetGroupReply'],
  'gamepb.seasonpb.SeasonService.GetSeasonInfo': ['gamepb.seasonpb.GetSeasonInfoRequest', 'gamepb.seasonpb.GetSeasonInfoReply'],
};
Object.assign(RPC_TYPES, SHARED_RPC_TYPES);

const scalarWires = {
  double: 1, float: 5, int32: 0, uint32: 0, sint32: 0, fixed32: 5, sfixed32: 5,
  int64: 0, uint64: 0, sint64: 0, fixed64: 1, sfixed64: 1, bool: 0, string: 2, bytes: 2,
};

function usage() {
  console.log('用法: node scripts/audit-protocol-capture.js <抓包目录> [--method <服务方法>] [--no-decrypt] [--json]');
}

function parseArgs(argv) {
  const options = { captureDir: '', method: '', decrypt: true, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { usage(); process.exit(0); }
    if (arg === '--method') {
      options.method = String(argv[++i] || '').trim();
      if (!options.method) throw new Error('--method 缺少值');
    } else if (arg === '--no-decrypt') options.decrypt = false;
    else if (arg === '--json') options.json = true;
    else if (!options.captureDir) options.captureDir = path.resolve(arg);
    else throw new Error(`未知参数: ${arg}`);
  }
  if (!options.captureDir) throw new Error('缺少抓包目录');
  return options;
}

function skip(reader, wire) {
  if (wire === 0) reader.uint64();
  else if (wire === 1) reader.skip(8);
  else if (wire === 2) reader.bytes();
  else if (wire === 5) reader.skip(4);
  else throw new Error(`不支持的 wire 类型 ${wire}`);
}

function expectedWire(field) {
  const resolved = field.resolve().resolvedType;
  if (resolved instanceof protobuf.Type) return 2;
  if (resolved instanceof protobuf.Enum) return 0;
  return scalarWires[field.type];
}

function auditMessage(type, buffer, location, issues) {
  const reader = protobuf.Reader.create(buffer);
  while (reader.pos < reader.len) {
    const tag = reader.uint32();
    const fieldId = tag >>> 3;
    const wire = tag & 7;
    const field = type.fieldsById[fieldId];
    if (!field) {
      issues.add(`${location}: unknown field ${fieldId} (wire ${wire})`);
      skip(reader, wire);
      continue;
    }
    const expected = expectedWire(field);
    const packed = field.repeated && field.packed !== false && expected !== 2;
    if (wire !== expected && !(packed && wire === 2)) {
      issues.add(`${location}.${field.name}: wire ${wire}, expected ${expected}`);
      skip(reader, wire);
      continue;
    }
    if (wire === 2) {
      const value = Buffer.from(reader.bytes());
      const resolved = field.resolve().resolvedType;
      if (resolved instanceof protobuf.Type && !field.map) auditMessage(resolved, value, `${location}.${field.name}`, issues);
    }
    else {
      // Known scalar/enum fields still need to advance the reader.  Without
      // this, the value byte is interpreted as the next tag and valid replies
      // are falsely reported as unknown wire types.
      skip(reader, wire);
    }
  }
}

function methodMatches(key, filter) {
  return !filter || key === filter || key.endsWith(`.${filter}`) || key.endsWith(filter);
}

async function decryptBody(body, options, issues, fileName) {
  if (!options.decrypt || !body.length) return body;
  try {
    const cryptoWasm = require(path.join(ROOT_DIR, 'core', 'src', 'utils', 'crypto-wasm.js'));
    return Buffer.from(await cryptoWasm.decryptBuffer(body));
  } catch (error) {
    issues.add(`${fileName}: 无法解密请求 body，已跳过该帧 (${error.message})`);
    return null;
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(options.captureDir)) throw new Error(`抓包目录不存在: ${options.captureDir}`);
  const names = fs.readdirSync(options.captureDir).filter(name => name.endsWith('.bin')).sort();
  if (!names.length) throw new Error(`目录中没有 .bin 抓包文件: ${options.captureDir}`);

  const root = new protobuf.Root();
  // Keep this list in sync with core/src/utils/proto.js.  backup_plantpb.proto
  // intentionally contains an older copy of plant messages and loading it
  // together with plantpb.proto causes duplicate protobuf type errors.
  const protoNames = [...PROTO_NAMES];
  const protoFiles = protoNames.map(name => path.join(PROTO_DIR, name));
  await root.load(protoFiles, { keepCase: true });
  const gate = root.lookupType('gatepb.Message');
  const eventType = root.lookupType('gatepb.EventMessage');
  const issues = new Set();
  const audited = new Set();
  const counts = { files: names.length, decoded: 0, audited: 0, requests: 0, responses: 0, notifies: 0, skipped: 0 };

  for (const name of names) {
    let message;
    try { message = gate.decode(fs.readFileSync(path.join(options.captureDir, name))); }
    catch (error) { issues.add(`${name}: gatepb.Message 解码失败 (${error.message})`); continue; }
    counts.decoded += 1;
    const meta = message.meta || {};
    const messageType = Number(meta.message_type);
    let body = Buffer.from(message.body || []);
    if (messageType === 3) {
      counts.notifies += 1;
      let event;
      try { event = eventType.decode(body); } catch (error) { issues.add(`${name}: EventMessage 解码失败 (${error.message})`); continue; }
      const eventName = String(event.message_type || '');
      if (!eventName || !methodMatches(eventName, options.method)) continue;
      try {
        const type = root.lookupType(eventName);
        auditMessage(type, Buffer.from(event.body || []), eventName, issues);
        audited.add(eventName); counts.audited += 1;
      } catch (error) { issues.add(`${name}: 未找到通知类型 ${eventName} (${error.message})`); }
      continue;
    }
    if (messageType !== 1 && messageType !== 2) { counts.skipped += 1; continue; }
    if (messageType === 1) counts.requests += 1; else counts.responses += 1;
    const key = `${meta.service_name || ''}.${meta.method_name || ''}`;
    if (!methodMatches(key, options.method)) continue;
    const pair = RPC_TYPES[key];
    if (!pair) { issues.add(`${name}: 未配置 RPC 映射 ${key}`); continue; }
    const typeName = pair[messageType - 1];
    if (!typeName) { issues.add(`${name}: ${key} 没有 message_type=${messageType} 的定义`); continue; }
    if (messageType === 1) {
      body = await decryptBody(body, options, issues, name);
      if (!body) continue;
    }
    try {
      const type = root.lookupType(typeName);
      auditMessage(type, body, typeName, issues);
      audited.add(key); counts.audited += 1;
    } catch (error) { issues.add(`${name}: ${typeName} 审计失败 (${error.message})`); }
  }

  const result = { ok: issues.size === 0, captureDir: options.captureDir, counts, audited: [...audited].sort(), issues: [...issues].sort() };
  if (options.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(`审计完成：${counts.audited} 帧，${audited.size} 个类型，问题 ${issues.size} 个。`);
    if (issues.size) for (const issue of [...issues].sort()) console.error(`- ${issue}`);
  }
  process.exitCode = result.ok ? 0 : 1;
}

main().catch(error => { console.error(error.message || error); process.exitCode = 1; });
