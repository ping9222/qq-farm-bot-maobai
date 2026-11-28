var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var import_pet_diary_2026090101 = __toESM(require("../../activity-data/pet-diary-2026090101.json"));
var import_pet_diary_assets = __toESM(require("../../activity-data/pet-diary-assets.json"));
var {
  readField,
  asArray,
  normalizeActivityHead,
  normalizeActivityGroup,
  normalizeOperateEnvelope
} = require("../activity-protocol-adapter");
const GROUP_ID = "2026090100";
const PET_ID = "2026090101";
const SEEDS_ID = "2026090102";
const SHOP_ID = "2026090103";
const DIAMOND_ID = "1004";
const base = import_pet_diary_2026090101.default.ActivityPetTreasureHuntBase[0];
const fight = import_pet_diary_2026090101.default.ActivityPetTreasureHuntFight[0];
const refresh = import_pet_diary_2026090101.default.ActivityPetTreasureCharmRefresh[0];
const assetPaths = new Map(import_pet_diary_assets.default.map((entry) => [entry.path.replace(/\/spriteFrame$/, ""), `/activity-assets/pet-diary/${entry.file}`]));
const OPERATIONS = {
  initialize: [27, "pet_treasure_hunt_finish_cg"],
  feed: [29, "pet_treasure_hunt_feed"],
  draw: [30, "pet_treasure_hunt_draw"],
  story: [32, "pet_treasure_hunt_claim_story"],
  refreshCharm: [41, "pet_treasure_hunt_refresh_charm_pool"],
  equipCharm: [42, "pet_treasure_hunt_equip_charms"],
  battle: [43, "pet_treasure_hunt_start_battle"],
  openTreasure: [45, "pet_treasure_hunt_open_treasure"],
  compensation: [46, "pet_treasure_hunt_claim_plunder_compensation"],
  claimDog: [48, "pet_treasure_hunt_claim_dog"],
  markStories: [49, "pet_treasure_hunt_mark_story_animated"],
  skipBattle: [50, "pet_treasure_hunt_set_skip_battle_cg"],
  seeds: [21, "mega_event_claim_all"],
  exchange: [1, "shop_buy"]
};
function createPetDiaryService(deps) {
  const {
    types,
    sendMsgAsync,
    getBag,
    getBagItems,
    getServerTimeSec,
    itemDto,
    int64String: str,
    int64Number: num,
    textContent,
    businessError,
    positiveDecimal,
    serializeMutation,
    getCurrentSolarTerms,
    activityStateStore
  } = deps;
  let pendingRead = null;
  const fail = (message) => {
    throw businessError("PET_DIARY_UNAVAILABLE", message);
  };
  const list = (value) => Array.isArray(value) ? value : [];
  const camelField = (value) => String(value || "").replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
  const protocolField = (value, name) => readField(value, name, camelField(name));
  const items = (value) => list(value).map(itemDto);
  const localImage = (value) => assetPaths.get(String(value || "").replace(/\/spriteFrame$/, "")) || "";
  const json = (value) => {
    try {
      return JSON.parse(String(value || "{}"));
    } catch {
      return {};
    }
  };
  const plain = (type, value) => types.PetDiaryOperateReply.root.lookupType(`gamepb.activitypb.${type}`).toObject(value, { longs: String, defaults: true });
  async function rpc(method, type, replyType, input) {
    const request = types[type].fromObject(input);
    const { body } = await sendMsgAsync("gamepb.activitypb.ActivityService", method, Buffer.from(types[type].encode(request).finish()));
    return types[replyType].decode(body);
  }
  async function operate(activityId, command, selector, params = {}) {
    const reply = await rpc("Operate", "PetDiaryOperateRequest", "PetDiaryOperateReply", {
      activity_id: activityId,
      operate_type: command,
      ...selector ? { [selector]: params } : {}
    });
    const normalized = normalizeOperateEnvelope(reply);
    if (normalized.activityId !== activityId || normalized.operateType !== command) fail("\u6D3B\u52A8\u54CD\u5E94\u4E0D\u5339\u914D\uFF0C\u8BF7\u5237\u65B0\u540E\u67E5\u770B\u7ED3\u679C");
    const result = selector ? protocolField(reply, selector) : null;
    if (selector && result === void 0) fail("\u6D3B\u52A8\u54CD\u5E94\u7F3A\u5C11\u64CD\u4F5C\u7ED3\u679C\uFF0C\u8BF7\u5237\u65B0\u540E\u67E5\u770B\u7ED3\u679C");
    if (selector && reply[selector] === void 0) reply[selector] = result;
    if (reply.data === void 0 && normalized.data !== null) reply.data = normalized.data;
    return reply;
  }
  async function readGroup() {
    const reply = await rpc("GetGroup", "GetGroupRequest", "PetDiaryGetGroupReply", { group_id: GROUP_ID });
    const normalizedGroup = normalizeActivityGroup(readField(reply, "group") || {});
    if (normalizeActivityHead(normalizedGroup.head).id !== GROUP_ID) fail("\u670D\u52A1\u7AEF\u672A\u8FD4\u56DE\u840C\u5BA0\u6210\u957F\u65E5\u8BB0\u6D3B\u52A8");
    const children = normalizedGroup.children.map((entry) => ({
      ...entry,
      head: readField(entry, "head") || {},
      pet_treasure_hunt: readField(entry, "pet_treasure_hunt", "petTreasureHunt"),
      mega_event: readField(entry, "mega_event", "megaEvent"),
      shop: readField(entry, "shop")
    }));
    const pet = children.find((entry) => normalizeActivityHead(entry.head).id === PET_ID);
    if (!pet?.pet_treasure_hunt) fail("\u670D\u52A1\u7AEF\u672A\u8FD4\u56DE\u840C\u5BA0\u517B\u6210\u72B6\u6001");
    return {
      pet,
      seeds: children.find((entry) => normalizeActivityHead(entry.head).id === SEEDS_ID),
      shop: children.find((entry) => normalizeActivityHead(entry.head).id === SHOP_ID)
    };
  }
  function isActive(head) {
    const now = getServerTimeSec();
    const normalized = normalizeActivityHead(head);
    return normalized.startTime > 0 && now >= normalized.startTime && now <= normalized.endTime;
  }
  function activityDescriptor(group) {
    const head = normalizeActivityHead(group?.pet?.head);
    return {
      activityId: head.id || PET_ID,
      startTime: head.startTime,
      endTime: head.endTime,
      version: "pet-diary-v1"
    };
  }
  function synchronizePersistentState(group, solar) {
    const descriptor = activityDescriptor(group);
    if (!activityStateStore) return { descriptor, claimed: {}, completed: {} };
    const claimed = {};
    const completed = {};
    const state = group?.pet?.pet_treasure_hunt || {};
    const nurture = state.nurture || {};
    if (nurture.cg_played === true) completed.initialized = true;
    if (nurture.dog_granted === true) claimed.dog = true;
    list(group?.seeds?.mega_event?.rewards).forEach((reward, index) => {
      const day = num(readField(reward, "unlock_day", "unlockDay", "day")) || index + 1;
      if (readField(reward, "claimed") === true) claimed[`seed:${day}`] = true;
    });
    list(state.story?.stories).forEach((story) => {
      const order = num(readField(story, "order"));
      if (order > 0 && readField(story, "claimed") === true) claimed[`story:${order}`] = true;
      if (order > 0 && readField(story, "animated") === true) completed[`story-animated:${order}`] = true;
    });
    list(solar?.terms).forEach((term) => {
      const termId = str(readField(term, "id", "term_id", "termId"));
      const status = num(readField(term, "status", "statusCode"));
      if (termId !== "0" && (status === 3 || readField(term, "state") === "claimed")) claimed[`solar:${termId}`] = true;
    });
    return activityStateStore.syncConfirmed(descriptor, { claimed, completed });
  }
  function persistSuccessfulAction(descriptor, action, input, group) {
    if (!activityStateStore) return;
    if (action === "initialize") activityStateStore.markCompleted(descriptor, "initialized");
    else if (action === "claimDog") activityStateStore.markClaimed(descriptor, "dog");
    else if (action === "story") activityStateStore.markClaimed(descriptor, `story:${str(input?.order)}`);
    else if (action === "markStories") {
      list(input?.orders).forEach((order) => activityStateStore.markCompleted(descriptor, `story-animated:${str(order)}`));
    } else if (action === "seeds") {
      list(group?.seeds?.mega_event?.rewards).forEach((reward, index) => {
        if (readField(reward, "claimable") === true && readField(reward, "claimed") !== true) {
          const day = num(readField(reward, "unlock_day", "unlockDay", "day")) || index + 1;
          activityStateStore.markClaimed(descriptor, `seed:${day}`);
        }
      });
    }
  }
  async function balances() {
    const result = /* @__PURE__ */ new Map();
    for (const item of getBagItems(await getBag())) {
      const id = str(item.id);
      result.set(id, (BigInt(result.get(id) || "0") + BigInt(str(item.count))).toString());
    }
    return result;
  }
  function costsAvailable(costs, bag, count = "1") {
    if (!bag || !costs.length) return false;
    const totals = /* @__PURE__ */ new Map();
    for (const item of costs) {
      const id = str(item.id);
      if (id === DIAMOND_ID || id === "0" || BigInt(str(item.count)) <= 0n) return false;
      totals.set(id, (totals.get(id) || 0n) + BigInt(str(item.count)) * BigInt(count));
    }
    return [...totals].every(([id, amount]) => BigInt(bag.get(id) || "0") >= amount);
  }
  const feedCosts = () => base.feed_items.split(";").map((value) => {
    const [id, count] = value.split(":");
    return { id, count };
  });
  const charmRefreshCost = () => ({ id: String(refresh.manual_refresh_cost_id), count: String(refresh.manual_refresh_cost_count) });
  const charmNeedsChoice = (battle) => list(battle.charm_equipped).length > 0 && battle.charm_pick_used !== true;
  function treasureDto(value) {
    return {
      id: String(value.id),
      status: num(value.status),
      item: itemDto({ id: value.item_id, count: value.count }),
      protectedCount: str(value.protected_count),
      originalCount: str(value.original_count),
      maxCount: str(value.max_count),
      startTime: num(value.start_at) * 1e3,
      endTime: num(value.end_at) * 1e3,
      createdTime: num(value.created_at) * 1e3,
      sourceCharmIds: list(value.source_charm_ids).map(Number),
      plunderCount: num(value.plunder_count),
      maxPlunderCount: num(value.max_plunder_count),
      previews: list(value.battle_previews).map((p) => ({
        challengeId: str(p.challenge_item_id),
        canStart: p.can_start === true,
        maxProfit: itemDto(p.max_profit),
        maxLoss: itemDto(p.max_loss),
        plunderableCount: str(p.plunderable_count)
      }))
    };
  }
  function normalize(group, bag, solar = null, warnings = []) {
    const state = group.pet.pet_treasure_hunt;
    const nurture = state.nurture || {};
    const hunt = state.hunt || {};
    const battle = state.battle || {};
    const petHead = normalizeActivityHead(group.pet.head);
    const persisted = synchronizePersistentState(group, solar);
    const persistedClaimed = persisted?.claimed || {};
    const persistedCompleted = persisted?.completed || {};
    const active = isActive(group.pet.head);
    const adult = num(nurture.stage) === 2;
    const availableSeeds = list(group.seeds?.mega_event?.rewards);
    const charmDto = (id) => {
      const config = import_pet_diary_2026090101.default.ActivityPetTreasureHuntCharm.find((entry) => entry.charm_id === id);
      return {
        id,
        name: config?.name || `\u9526\u56CA ${id}`,
        description: config?.desc || "",
        shortDescription: config?.short_desc || config?.desc || "",
        useLimit: config?.use_limit ?? 0,
        image: localImage(config?.icon_path),
        remaining: list(battle.charm_effect_remaining_count).filter((e) => num(e.charm_id) === id).map((e) => num(e.remaining_count))
      };
    };
    const goods = list(group.shop?.shop?.goods).map((g) => {
      const limit = BigInt(str(g.purchase_limit));
      const purchased = BigInt(str(g.purchased_count));
      const remaining = limit > 0n ? (limit > purchased ? limit - purchased : 0n).toString() : null;
      const safeCosts = list(g.cost).length > 0 && list(g.cost).every((c) => str(c.id) !== DIAMOND_ID) && num(g.diamond_cost_count) === 0;
      return {
        id: str(g.id),
        name: String(g.name),
        // 装扮商品优先沿用“我的装扮”的透明预览图；仅在本地装扮
        // 资源缺失时才回退到活动协议提供的场景缩略图。
        image: itemDto(list(g.item)[0]).image || localImage(json(g.desc).res),
        rewards: items(g.item),
        costs: items(g.cost),
        limit: str(g.purchase_limit),
        purchased: str(g.purchased_count),
        remaining,
        exchangeable: active && isActive(group.shop?.head) && safeCosts && remaining !== "0" && costsAvailable(list(g.cost), bag),
        safeCosts,
        order: num(g.order),
        category: String(g.category_tag || "\u6E38\u8BB0\u597D\u793C")
      };
    }).sort((a, b) => a.order - b.order);
    const growth = num(nurture.growth);
    const seedDays = availableSeeds.map((r, index) => {
      const day = num(readField(r, "unlock_day", "unlockDay", "day")) || index + 1;
      const claimed = readField(r, "claimed") === true || persistedClaimed[`seed:${day}`] === true;
      return {
        day,
        claimed,
        claimable: readField(r, "claimable") === true && !claimed,
        rewards: items(asArray(readField(r, "reward", "rewards")))
      };
    });
    const canClaimSeeds = seedDays.some((entry) => entry.claimable);
    const freeRefreshRemaining = Math.max(0, refresh.free_refresh_daily_limit - num(battle.charm_free_refresh_count));
    const paidRefreshCount = num(battle.charm_paid_refresh_count);
    const paidRefreshRemaining = Math.max(0, refresh.manual_refresh_daily_limit - paidRefreshCount);
    const canChooseCharm = active && adult && battle.charm_pick_used !== true && list(battle.charm_daily_pool).length > 0;
    const solarTerms = solar ? {
      ...solar,
      terms: list(solar.terms).filter((term) => Number(readField(term, "endTime", "end_time")) >= petHead.startTime && Number(readField(term, "startTime", "start_time", "beginTime", "begin_time")) <= petHead.endTime).map((term) => {
        const termId = str(readField(term, "id", "term_id", "termId"));
        if (persistedClaimed[`solar:${termId}`] !== true) return term;
        return {
          ...term,
          status: 3,
          statusCode: "3",
          state: "claimed",
          canClaim: false
        };
      })
    } : null;
    return {
      activityId: PET_ID,
      groupId: GROUP_ID,
      title: "\u840C\u5BA0\u6210\u957F\u65E5\u8BB0",
      active,
      startTime: petHead.startTime * 1e3,
      endTime: petHead.endTime * 1e3,
      serverTime: getServerTimeSec() * 1e3,
      rules: textContent(petHead.desc).paragraphs,
      warnings,
      treasureRules: textContent(JSON.stringify({ tips: json(petHead.desc).tips2 || {} })).paragraphs,
      balances: [1028, 1029, 80101, 80102, 80103, 1002].map((id) => ({ ...itemDto({ id, count: bag?.get(String(id)) || "0" }), known: bag !== null })),
      nurture: {
        initialized: nurture.cg_played === true || persistedCompleted.initialized === true,
        adult,
        growth,
        adultGrowth: base.growth_adult_threshold,
        dogGranted: nurture.dog_granted === true || persistedClaimed.dog === true,
        feedCount: num(state.feed?.feed_count),
        feedLimit: base.daily_feed_limit,
        feedCosts: items(feedCosts()),
        canFeed: active && !adult && num(nurture.stage) === 1 && num(state.feed?.feed_count) < base.daily_feed_limit && costsAvailable(feedCosts(), bag)
      },
      hunt: {
        count: num(hunt.treasure_count),
        limit: base.daily_treasure_limit,
        total: str(hunt.treasure_total),
        luckyStarTotal: str(hunt.lucky_star_gained_total),
        costs: items(hunt.treasure_cost),
        canDraw: active && adult && num(hunt.treasure_count) < base.daily_treasure_limit && costsAvailable(list(hunt.treasure_cost), bag),
        canPlunder: active && hunt.can_play_plunder === true && num(battle.battle_count) < fight.daily_battle_limit
      },
      seeds: {
        canClaim: active && isActive(group.seeds?.head) && canClaimSeeds,
        days: seedDays
      },
      stories: list(state.story?.stories).map((s) => {
        const desc = json(s.selected_desc);
        const order = num(s.order);
        return {
          order,
          unlocked: s.unlocked === true,
          claimed: s.claimed === true || persistedClaimed[`story:${order}`] === true,
          animated: s.animated === true || persistedCompleted[`story-animated:${order}`] === true,
          photo: localImage(desc.photo),
          captionImage: localImage(desc.say),
          caption: localImage(desc.say) ? "" : String(desc.say || "")
        };
      }),
      charms: {
        pool: list(battle.charm_daily_pool).map(charmDto),
        equipped: list(battle.charm_equipped).map(charmDto),
        all: import_pet_diary_2026090101.default.ActivityPetTreasureHuntCharm.map((c) => charmDto(c.charm_id)),
        picked: battle.charm_pick_used === true,
        canChoose: canChooseCharm,
        freeRefreshRemaining,
        freeRefreshLimit: refresh.free_refresh_daily_limit,
        paidRefreshCount,
        paidRefreshRemaining,
        paidRefreshLimit: refresh.manual_refresh_daily_limit,
        refreshCost: itemDto(charmRefreshCost()),
        refreshBalance: bag ? bag.get(String(refresh.manual_refresh_cost_id)) || "0" : null,
        canRefresh: active && adult && !charmNeedsChoice(battle) && (freeRefreshRemaining > 0 || paidRefreshRemaining > 0 && costsAvailable([charmRefreshCost()], bag)),
        refreshNote: `\u6BCF\u65E5\u514D\u8D39 ${refresh.free_refresh_daily_limit} \u6B21\uFF0C\u4E4B\u540E\u6BCF\u6B21 ${refresh.manual_refresh_cost_count} \u70B9\u5238\uFF0C\u4ECA\u65E5\u8FD8\u53EF\u4ED8\u8D39\u5237\u65B0 ${paidRefreshRemaining} \u6B21\u3002\u70B9\u5238\u4E0D\u8DB3\u65F6\u4E0D\u5237\u65B0\u3002`
      },
      treasures: list(state.pool?.treasures).map(treasureDto),
      compensationCount: str(state.plunder?.plunder_compensation_count),
      battleCount: num(battle.battle_count),
      battleLimit: fight.daily_battle_limit,
      skipBattle: battle.is_skip_battle_cg === true,
      shop: goods,
      solarTerms,
      plants: [20516, 29004, 25995, 21625, 20154, 21072].map((id) => itemDto({ id, count: bag?.get(String(id)) || "0" }))
    };
  }
  async function readSnapshot() {
    const group = await readGroup();
    const warnings = [];
    try {
      const shop = await operate(SHOP_ID, 7);
      if (!shop.data?.shop) fail("\u62FE\u7269\u5C0F\u94FA\u76EE\u5F55\u7F3A\u5931");
      group.shop = shop.data;
    } catch (error) {
      group.shop = null;
      warnings.push(`\u62FE\u7269\u5C0F\u94FA\uFF1A${error.message}`);
    }
    let bag = null;
    let solar = null;
    try {
      bag = await balances();
    } catch {
      warnings.push("\u80CC\u5305\u8BFB\u53D6\u5931\u8D25\uFF0C\u6D88\u8017\u8D44\u6E90\u7684\u64CD\u4F5C\u5DF2\u6682\u505C");
    }
    try {
      solar = await getCurrentSolarTerms();
    } catch {
      warnings.push("\u8282\u4EE4\u5C0F\u793C\u8BFB\u53D6\u5931\u8D25\uFF0C\u8BF7\u7A0D\u540E\u5237\u65B0");
    }
    return normalize(group, bag, solar, warnings);
  }
  function getPetDiary() {
    if (pendingRead) return pendingRead;
    pendingRead = readSnapshot().finally(() => {
      pendingRead = null;
    });
    return pendingRead;
  }
  async function getPetDiaryRecords(kind) {
    if (kind !== "interact" && kind !== "plunder") fail("\u672A\u77E5\u8BB0\u5F55\u7C7B\u578B");
    const selector = kind === "interact" ? "pet_treasure_hunt_get_log" : "pet_treasure_hunt_get_plundered_log";
    const reply = await operate(PET_ID, kind === "interact" ? 31 : 44, selector);
    return list(reply[selector].logs).map((entry) => kind === "interact" ? { time: num(entry.ts) * 1e3, type: num(entry.type), costs: items(entry.costs), rewards: items(entry.rewards), dogId: str(entry.dog_id), skins: list(entry.dog_skin_ids).map(str) } : {
      time: num(entry.ts) * 1e3,
      attackerGid: str(entry.attacker_gid),
      name: String(entry.attacker_name),
      won: entry.attacker_won === true,
      treasureId: String(entry.treasure_id || ""),
      challenge: itemDto({ id: entry.challenge_item_id, count: 1 }),
      level: num(entry.attacker_level),
      attackerCharms: list(entry.attacker_charm).map(Number),
      defenderCharms: list(entry.defender_charm).map(Number),
      lost: items(entry.lost_items),
      injected: items(entry.injected_items),
      fake: entry.is_fake === true
    });
  }
  async function getPetDiaryFriend(gidInput) {
    const gid = positiveDecimal(gidInput, "INVALID_FRIEND_GID", "\u597D\u53CB GID");
    const reply = await operate(PET_ID, 47, "pet_treasure_hunt_get_friend_activity_info", { friend_gid: gid });
    const result = reply.pet_treasure_hunt_get_friend_activity_info;
    if (str(result.gid) !== gid) fail("\u597D\u53CB\u54CD\u5E94\u4E0D\u5339\u914D");
    return { gid, treasures: list(result.info?.treasures).map(treasureDto), charms: list(result.info?.defender_charm_ids) };
  }
  async function operatePetDiary(actionInput, input = {}, refreshSnapshot = true) {
    if (actionInput === "solar") return claimPetDiarySolarTerm(input?.termId);
    if (typeof actionInput !== "string" || !Object.hasOwn(OPERATIONS, actionInput)) fail("\u672A\u77E5\u840C\u5BA0\u64CD\u4F5C");
    const action = actionInput;
    return serializeMutation(async () => {
      const group = await readGroup();
      if (!isActive(group.pet.head)) fail("\u840C\u5BA0\u6210\u957F\u65E5\u8BB0\u5F53\u524D\u4E0D\u5728\u6D3B\u52A8\u65F6\u95F4\u5185");
      const state = group.pet.pet_treasure_hunt;
      const nurture = state.nurture || {};
      const battle = state.battle || {};
      let params = {};
      let id = PET_ID;
      if (action === "feed" || action === "draw") {
        if (action === "feed" && (num(nurture.stage) !== 1 || num(state.feed?.feed_count) >= base.daily_feed_limit)) fail("\u5F53\u524D\u4E0D\u53EF\u6295\u5582");
        if (action === "draw" && (num(nurture.stage) !== 2 || num(state.hunt?.treasure_count) >= base.daily_treasure_limit)) fail("\u5F53\u524D\u4E0D\u53EF\u5BFB\u5B9D");
        const costs = action === "feed" ? feedCosts() : list(state.hunt?.treasure_cost);
        if (!costsAvailable(costs, await balances())) fail("\u840C\u5BA0\u5143\u6C14\u7CD5\u4E0D\u8DB3\uFF0C\u8BF7\u5148\u79CD\u690D\u6D3B\u52A8\u4F5C\u7269");
      } else if (action === "initialize" && nurture.cg_played) fail("\u5DF2\u9886\u517B\u6BD4\u718A\uFF0C\u8BF7\u5237\u65B0\u72B6\u6001");
      else if (action === "claimDog" && (num(nurture.stage) !== 2 || nurture.dog_granted)) fail("\u6BD4\u718A\u5C1A\u672A\u6210\u5E74\u6216\u5DF2\u7ECF\u9886\u53D6");
      else if (action === "story") {
        const order = positiveDecimal(input?.order, "INVALID_STORY", "\u624B\u8BB0\u7F16\u53F7");
        if (!list(state.story?.stories).some((s) => str(s.order) === order && s.unlocked && !s.claimed)) fail("\u624B\u8BB0\u5C1A\u672A\u89E3\u9501\u6216\u5DF2\u9886\u53D6");
        params = { order: Number(order) };
      } else if (action === "seeds") {
        if (!isActive(group.seeds?.head) || !list(group.seeds?.mega_event?.rewards).some((r) => r.claimable && !r.claimed)) fail("\u5F53\u524D\u6CA1\u6709\u53EF\u9886\u53D6\u7684\u79CD\u5B50\u793C\u5305");
        id = SEEDS_ID;
      } else if (action === "refreshCharm") {
        if (num(nurture.stage) !== 2) fail("\u6BD4\u718A\u6210\u5E74\u540E\u624D\u53EF\u5237\u65B0\u9526\u56CA");
        if (charmNeedsChoice(battle)) fail("\u8BF7\u5148\u66FF\u6362\u6216\u4FDD\u7559\u5F53\u524D\u9526\u56CA\uFF0C\u518D\u5237\u65B0");
        const free = num(battle.charm_free_refresh_count) < refresh.free_refresh_daily_limit;
        if (input?.allowDiamonds || input?.payment && !["free", "tickets"].includes(input.payment)) fail("\u9526\u56CA\u5237\u65B0\u4E0D\u652F\u6301\u4F7F\u7528\u94BB\u77F3");
        if (free) {
          if (input?.payment && input.payment !== "free") fail("\u5237\u65B0\u6B21\u6570\u5DF2\u53D8\u5316\uFF0C\u8BF7\u5237\u65B0\u72B6\u6001\u540E\u91CD\u8BD5");
        } else {
          if (input?.payment !== "tickets") fail("\u514D\u8D39\u5237\u65B0\u5DF2\u7528\u5B8C\uFF0C\u8BF7\u786E\u8BA4\u70B9\u5238\u8D39\u7528\u540E\u518D\u64CD\u4F5C");
          const paidCount = num(battle.charm_paid_refresh_count);
          if (paidCount >= refresh.manual_refresh_daily_limit) fail("\u4ECA\u65E5\u4ED8\u8D39\u5237\u65B0\u6B21\u6570\u5DF2\u7528\u5B8C");
          if (!Number.isSafeInteger(input?.expectedPaidRefreshCount) || input.expectedPaidRefreshCount !== paidCount) fail("\u5237\u65B0\u6B21\u6570\u5DF2\u53D8\u5316\uFF0C\u8BF7\u5237\u65B0\u72B6\u6001\u540E\u91CD\u8BD5");
          if (!costsAvailable([charmRefreshCost()], await balances())) fail("\u70B9\u5238\u4E0D\u8DB3\uFF0C\u5DF2\u505C\u6B62\u5237\u65B0\uFF0C\u4E0D\u4F7F\u7528\u94BB\u77F3");
        }
      } else if (action === "equipCharm") {
        const charmId = Number(positiveDecimal(input?.charmId, "INVALID_CHARM", "\u9526\u56CA\u7F16\u53F7"));
        const choices = [...list(battle.charm_daily_pool), ...list(battle.charm_equipped)].map(Number);
        if (num(nurture.stage) !== 2 || battle.charm_pick_used || !choices.includes(charmId)) fail("\u8BE5\u9526\u56CA\u4E0D\u53EF\u9009\u62E9\u6216\u672C\u8F6E\u5DF2\u7ECF\u9009\u62E9");
        params = { charm_ids: [charmId] };
      } else if (action === "openTreasure") {
        if (!list(state.pool?.treasures).some((t) => num(t.status) === 3 || num(t.status) === 2 && num(t.end_at) > 0 && num(t.end_at) <= getServerTimeSec())) fail("\u8FD8\u6CA1\u6709\u5B8C\u6210\u62A4\u9001\u7684\u5B9D\u85CF");
      } else if (action === "compensation" && num(state.plunder?.plunder_compensation_count) <= 0) fail("\u5F53\u524D\u6CA1\u6709\u53EF\u9886\u53D6\u7684\u593A\u5B9D\u8865\u507F");
      else if (action === "exchange") {
        id = SHOP_ID;
        const goodsId = positiveDecimal(input?.goodsId, "INVALID_GOODS", "\u5546\u54C1\u7F16\u53F7");
        const count = positiveDecimal(input?.count ?? "1", "INVALID_COUNT", "\u5151\u6362\u6570\u91CF");
        const shop = await operate(SHOP_ID, 7);
        if (!isActive(shop.data?.head)) fail("\u62FE\u7269\u5C0F\u94FA\u5F53\u524D\u4E0D\u53EF\u5151\u6362");
        const goods = list(shop.data?.shop?.goods).find((g) => str(g.id) === goodsId);
        if (!goods) fail("\u670D\u52A1\u7AEF\u76EE\u5F55\u672A\u53D1\u73B0\u8BE5\u5546\u54C1");
        if (num(goods.diamond_cost_count) > 0 || list(goods.cost).some((c) => str(c.id) === DIAMOND_ID)) fail("\u8BE5\u5546\u54C1\u53EF\u80FD\u6D88\u8017\u94BB\u77F3\uFF0C\u5DF2\u963B\u6B62\u5151\u6362");
        if (BigInt(str(goods.purchase_limit)) > 0n && BigInt(str(goods.purchased_count)) + BigInt(count) > BigInt(str(goods.purchase_limit))) fail("\u5151\u6362\u6570\u91CF\u8D85\u8FC7\u5269\u4F59\u9650\u8D2D\u6B21\u6570");
        if (!costsAvailable(list(goods.cost), await balances(), count)) fail("\u5151\u6362\u4F59\u989D\u4E0D\u8DB3");
        params = { goods_id: goodsId, count };
      } else if (action === "battle") {
        if (!state.hunt?.can_play_plunder || num(battle.battle_count) >= fight.daily_battle_limit) fail("\u5F53\u524D\u4E0D\u53EF\u593A\u5B9D");
        const gid = positiveDecimal(input?.gid, "INVALID_FRIEND_GID", "\u597D\u53CB GID");
        const challengeId = positiveDecimal(input?.challengeId, "INVALID_CHALLENGE", "\u6311\u6218\u4E66\u7F16\u53F7");
        if (![80101, 80102, 80103].includes(Number(challengeId))) fail("\u6311\u6218\u4E66\u7C7B\u578B\u65E0\u6548");
        const friend = await getPetDiaryFriend(gid);
        const treasure = friend.treasures.find((t) => t.id === String(input?.treasureId));
        if (!treasure || treasure.status !== 2 || !treasure.previews.some((p) => p.challengeId === challengeId && p.canStart)) fail("\u597D\u53CB\u5B9D\u85CF\u72B6\u6001\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u67E5\u770B");
        if (!costsAvailable([{ id: challengeId, count: "1" }], await balances())) fail("\u5BF9\u5E94\u6311\u6218\u4E66\u4E0D\u8DB3");
        params = { defender_gid: gid, treasure_id: treasure.id, challenge_item_id: challengeId };
      } else if (action === "skipBattle") {
        if (typeof input?.skip !== "boolean") fail("\u8DF3\u8FC7\u52A8\u753B\u8BBE\u7F6E\u65E0\u6548");
        params = { skip: input.skip };
      } else if (action === "markStories") {
        const orders = list(input?.orders).map(Number);
        if (!orders.length || orders.some((order) => !list(state.story?.stories).some((s) => num(s.order) === order && s.unlocked))) fail("\u624B\u8BB0\u7F16\u53F7\u65E0\u6548");
        params = { orders };
      }
      const [command, selector] = OPERATIONS[action];
      const reply = await operate(id, command, selector, params);
      const result = reply[selector];
      const rewards = items(result?.rewards || result?.awards);
      persistSuccessfulAction(activityDescriptor(group), action, input, group);
      let snapshot = null;
      let refreshError = "";
      if (refreshSnapshot) {
        try {
          snapshot = await readSnapshot();
        } catch (error) {
          refreshError = `\u64CD\u4F5C\u5DF2\u6210\u529F\uFF0C\u5237\u65B0\u5931\u8D25\uFF1A${error.message}`;
        }
      }
      return {
        action,
        rewards,
        costs: items(result?.costs),
        result: plain("PetDiaryOperateReply", reply)[selector],
        snapshot,
        refreshError,
        message: action === "battle" ? result.won ? "\u593A\u5B9D\u6210\u529F" : "\u672C\u6B21\u593A\u5B9D\u672A\u83B7\u80DC\uFF0C\u5DF2\u6309\u89C4\u5219\u7ED3\u7B97" : "\u64CD\u4F5C\u6210\u529F"
      };
    });
  }
  async function runPetDiaryAutomation(settings = {}) {
    const enabled = (key, fallback = false) => settings[key] === undefined ? fallback : settings[key] === true;
    const completed = [];
    const errors = [];
    const isExpectedSkip = (error) => /当前不可|没有可领取|尚未解锁|已经领取|次数已用完|不足|尚未成年|已经领取/.test(String(error?.message || ""));
    const execute = async (action, params = {}) => {
      try {
        const result = await operatePetDiary(action, params, false);
        completed.push({ action, rewards: result.rewards || [] });
        return true;
      } catch (error) {
        if (!isExpectedSkip(error)) errors.push({ action, message: String(error?.message || error) });
        return false;
      }
    };
    let group;
    try {
      group = await readGroup();
    } catch (error) {
      return { active: false, completed, errors: [{ action: "load", message: String(error?.message || error) }] };
    }
    if (!isActive(group.pet.head)) return { active: false, completed, errors };
    let state = group.pet.pet_treasure_hunt || {};
    let nurture = state.nurture || {};
    if (enabled("pet_diary_seed_auto_claim")
      && isActive(group.seeds?.head)
      && list(group.seeds?.mega_event?.rewards).some((reward) => reward.claimable === true && reward.claimed !== true)) {
      await execute("seeds");
    }
    if (enabled("pet_diary_story_auto_claim", true)) {
      for (const story of list(state.story?.stories).filter((entry) => entry.unlocked === true && entry.claimed !== true)) {
        await execute("story", { order: num(story.order) });
      }
    }
    let fed = false;
    if (enabled("pet_diary_feed_auto") && num(nurture.stage) === 1) {
      const remaining = Math.max(0, base.daily_feed_limit - num(state.feed?.feed_count));
      for (let index = 0; index < remaining; index += 1) {
        if (!await execute("feed")) break;
        fed = true;
      }
    }
    // 投喂可能让比熊在本轮内成年，重新同步一次轻量 GetGroup 后再判断
    // 永久比熊、寻宝、护送与补偿，避免继续依据旧阶段执行。
    if (fed) {
      try {
        group = await readGroup();
        state = group.pet.pet_treasure_hunt || {};
        nurture = state.nurture || {};
      } catch (error) {
        errors.push({ action: "refresh", message: String(error?.message || error) });
        return { active: true, completed, errors };
      }
    }
    if (enabled("pet_diary_dog_auto_claim") && num(nurture.stage) === 2 && nurture.dog_granted !== true) {
      await execute("claimDog");
    }
    if (enabled("pet_diary_escort_auto_claim")) {
      const now = getServerTimeSec();
      const hasReadyTreasure = list(state.pool?.treasures).some((treasure) => num(treasure.status) === 3
        || (num(treasure.status) === 2 && num(treasure.end_at) > 0 && num(treasure.end_at) <= now));
      if (hasReadyTreasure) await execute("openTreasure");
    }
    if (enabled("pet_diary_compensation_auto_claim") && num(state.plunder?.plunder_compensation_count) > 0) {
      await execute("compensation");
    }
    if (enabled("pet_diary_treasure_auto") && num(nurture.stage) === 2) {
      const remaining = Math.max(0, base.daily_treasure_limit - num(state.hunt?.treasure_count));
      for (let index = 0; index < remaining; index += 1) {
        if (!await execute("draw")) break;
      }
    }
    return { active: true, completed, errors };
  }
  async function claimPetDiarySolarTerm(termIdInput) {
    const termId = positiveDecimal(termIdInput, "INVALID_SOLAR_TERM", "\u8282\u4EE4\u7F16\u53F7");
    return serializeMutation(async () => {
      const group = await readGroup();
      if (!isActive(group.pet.head)) fail("\u840C\u5BA0\u6210\u957F\u65E5\u8BB0\u5F53\u524D\u4E0D\u5728\u6D3B\u52A8\u65F6\u95F4\u5185");
      const solar = await getCurrentSolarTerms();
      const petHead = normalizeActivityHead(group.pet.head);
      const term = list(solar.terms).find((t) => str(readField(t, "id", "term_id", "termId")) === termId
        && Number(readField(t, "endTime", "end_time")) >= petHead.startTime
        && Number(readField(t, "startTime", "start_time", "beginTime", "begin_time")) <= petHead.endTime);
      if (!term?.canClaim) fail("\u8BE5\u8282\u4EE4\u5F53\u524D\u4E0D\u53EF\u9886\u53D6");
      const request = types.ClaimSolarTermsRequest.fromObject({ term_id: termId });
      const { body } = await sendMsgAsync("gamepb.solartermspb.SolarTermsService", "ClaimSolarTerms", Buffer.from(types.ClaimSolarTermsRequest.encode(request).finish()));
      const reply = types.ClaimSolarTermsReply.decode(body);
      const replyTerm = readField(reply, "term") || {};
      // SolarTermItem uses the shared `id` field in the current proto.  Older
      // captures called this field term_id, so accept the status transition
      // reported by the server instead of rejecting a valid claim response.
      if (str(readField(replyTerm, "id", "term_id", "termId")) !== termId || num(readField(replyTerm, "status")) !== 3) fail("\u8282\u4EE4\u56DE\u5305\u4E0D\u5339\u914D\uFF0C\u8BF7\u5237\u65B0\u786E\u8BA4\u9886\u53D6\u72B6\u6001");
      activityStateStore?.markClaimed(activityDescriptor(group), `solar:${termId}`);
      let snapshot = null;
      let refreshError = "";
      try {
        snapshot = await readSnapshot();
      } catch (error) {
        refreshError = `\u9886\u53D6\u5DF2\u6210\u529F\uFF0C\u5237\u65B0\u5931\u8D25\uFF1A${error.message}`;
      }
      return { action: "solar", rewards: items(asArray(readField(reply, "rewards"))), snapshot, refreshError, message: "\u8282\u4EE4\u597D\u793C\u9886\u53D6\u6210\u529F" };
    });
  }
  return { getPetDiary, operatePetDiary, runPetDiaryAutomation, getPetDiaryRecords, getPetDiaryFriend, normalize };
}
module.exports = { createPetDiaryService, OPERATIONS };
