'use strict';

const path = require('node:path');

const PROTO_NAMES = [
    'game.proto', 'userpb.proto', 'plantpb.proto', 'corepb.proto', 'shoppb.proto',
    'friendpb.proto', 'visitpb.proto', 'notifypb.proto', 'taskpb.proto', 'itempb.proto',
    'emailpb.proto', 'mallpb.proto', 'paypb.proto', 'redpacketpb.proto', 'qqvippb.proto',
    'sharepb.proto', 'illustratedpb.proto', 'interactpb.proto', 'avatarframepb.proto',
    'skinpb.proto', 'activitypb.proto', 'seasonpb.proto', 'solartermspb.proto',
    'acepb.proto', 'careerpb.proto', 'mysteryshoppb.proto', 'pet-diary.proto',
];

const RPC_TYPES = {
    'gamepb.userpb.UserService.Login': ['gamepb.userpb.LoginRequest', 'gamepb.userpb.LoginReply'],
    'gamepb.userpb.UserService.Heartbeat': ['gamepb.userpb.HeartbeatRequest', 'gamepb.userpb.HeartbeatReply'],
    'gamepb.userpb.UserService.ReportArkClick': ['gamepb.userpb.ReportArkClickRequest', 'gamepb.userpb.ReportArkClickReply'],
    'gamepb.friendpb.FriendService.SyncAll': ['gamepb.friendpb.SyncAllRequest', 'gamepb.friendpb.SyncAllReply'],
    'gamepb.friendpb.FriendService.GetAll': ['gamepb.friendpb.GetAllRequest', 'gamepb.friendpb.GetAllReply'],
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

function resolveRpcTypes(service, method, messageType) {
    const key = `${String(service || '')}.${String(method || '')}`;
    const pair = RPC_TYPES[key];
    return {
        key,
        requestType: pair ? pair[0] : '',
        replyType: pair ? pair[1] : '',
        typeName: pair ? pair[Number(messageType) - 1] || '' : '',
    };
}

async function loadProtocolRoot(protobuf, protoDir) {
    const root = new protobuf.Root();
    const files = PROTO_NAMES.map(name => path.join(protoDir, name));
    await root.load(files, { keepCase: true });
    return root;
}

module.exports = { PROTO_NAMES, RPC_TYPES, resolveRpcTypes, loadProtocolRoot };
