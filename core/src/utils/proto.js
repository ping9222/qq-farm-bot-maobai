/**
 * Proto 加载与消息类型管理
 */

const protobuf = require('protobufjs');
const { getResourcePath } = require('../config/runtime-paths');
const { log } = require('./utils');
const { checkProtocolCompatibility } = require('../services/protocol-compatibility');

// Proto 根对象与所有消息类型
let root = null;
const types = {};
let protoReadyResolve = null;
let protoReadyPromise = null;
let compatibilityStatus = { ok: false, checked: 0, missing: [], invalid: [], checkedAt: 0 };

function getProtoReadyPromise() {
    if (!protoReadyPromise) {
        protoReadyPromise = new Promise((resolve) => {
            protoReadyResolve = resolve;
        });
    }
    return protoReadyPromise;
}

async function loadProto() {
    log('系统', '正在加载 Protobuf 定义...');
    root = new protobuf.Root();
    await root.load([
        getResourcePath('proto', 'game.proto'),
        getResourcePath('proto', 'userpb.proto'),
        getResourcePath('proto', 'player-login.proto'),
        getResourcePath('proto', 'globalscenepb.proto'),
        ...['animalpb.proto', 'homesteadpb.proto', 'ranchpb.proto', 'ranch-mall.proto', 'ranch-activity.proto'].map(file => getResourcePath('proto', file)),
        getResourcePath('proto', 'plantpb.proto'),
        getResourcePath('proto', 'corepb.proto'),
        getResourcePath('proto', 'shoppb.proto'),
        getResourcePath('proto', 'friendpb.proto'),
        getResourcePath('proto', 'visitpb.proto'),
        getResourcePath('proto', 'notifypb.proto'),
        getResourcePath('proto', 'taskpb.proto'),
        getResourcePath('proto', 'itempb.proto'),
        getResourcePath('proto', 'emailpb.proto'),
        getResourcePath('proto', 'mallpb.proto'),
        getResourcePath('proto', 'paypb.proto'),
        getResourcePath('proto', 'redpacketpb.proto'),
        getResourcePath('proto', 'qqvippb.proto'),
        getResourcePath('proto', 'sharepb.proto'),
        getResourcePath('proto', 'illustratedpb.proto'),
        getResourcePath('proto', 'collectionpb.proto'),
        getResourcePath('proto', 'interactpb.proto'),
        getResourcePath('proto', 'avatarframepb.proto'),
        getResourcePath('proto', 'skinpb.proto'),
        getResourcePath('proto', 'activitypb.proto'),
        getResourcePath('proto', 'muge.proto'),
        // 奶茶热销中使用独立的活动消息定义，和旧活动协议并行加载。
        getResourcePath('proto', 'milk-tea.proto'),
        getResourcePath('proto', 'pet-diary.proto'),
        getResourcePath('proto', 'seasonpb.proto'),
        getResourcePath('proto', 'solartermspb.proto'),
        getResourcePath('proto', 'acepb.proto'),
        getResourcePath('proto', 'careerpb.proto'),
        getResourcePath('proto', 'mysteryshoppb.proto'),
        getResourcePath('proto', 'dogpb.proto'),
        getResourcePath('proto', 'autumn-activities.proto'),
        getResourcePath('proto', 'bulletinboardpb.proto'),
        getResourcePath('proto', 'msgboardpb.proto'),
    ], { keepCase: true });

    // 网关
    types.GateMessage = root.lookupType('gatepb.Message');
    types.GateMeta = root.lookupType('gatepb.Meta');
    types.EventMessage = root.lookupType('gatepb.EventMessage');

    types.GlobalSceneUnlockNotify = root.lookupType('gamepb.globalscenepb.GlobalSceneUnlockNotify');
    for (const namespace of ['animalpb', 'homesteadpb', 'ranchpb', 'ranchmallpb', 'ranchactivitypb']) {
        for (const definition of root.lookup(`gamepb.${namespace}`).nestedArray) {
            if (definition instanceof protobuf.Type) types[`Ranch${definition.name}`] = definition;
        }
    }

    // 用户
    types.PlayerLoginRequest = root.lookupType('gamepb.userpb.PlayerLoginRequest');
    types.PlayerLoginReply = root.lookupType('gamepb.userpb.PlayerLoginReply');
    types.PlayerSceneLoginRequest = root.lookupType('gamepb.globalscenepb.PlayerSceneLoginRequest');
    types.PlayerSceneLoginReply = root.lookupType('gamepb.globalscenepb.PlayerSceneLoginReply');
    types.LoginRequest = root.lookupType('gamepb.userpb.LoginRequest');
    types.LoginReply = root.lookupType('gamepb.userpb.LoginReply');
    types.HeartbeatRequest = root.lookupType('gamepb.userpb.HeartbeatRequest');
    types.HeartbeatReply = root.lookupType('gamepb.userpb.HeartbeatReply');
    types.GetUserSettingsRequest = root.lookupType('gamepb.userpb.GetUserSettingsRequest');
    types.GetUserSettingsReply = root.lookupType('gamepb.userpb.GetUserSettingsReply');
    types.ReportArkClickRequest = root.lookupType('gamepb.userpb.ReportArkClickRequest');
    types.ReportArkClickReply = root.lookupType('gamepb.userpb.ReportArkClickReply');

    // 农场
    types.AllLandsRequest = root.lookupType('gamepb.plantpb.AllLandsRequest');
    types.AllLandsReply = root.lookupType('gamepb.plantpb.AllLandsReply');
    types.HarvestRequest = root.lookupType('gamepb.plantpb.HarvestRequest');
    types.HarvestReply = root.lookupType('gamepb.plantpb.HarvestReply');
    types.WaterLandRequest = root.lookupType('gamepb.plantpb.WaterLandRequest');
    types.WaterLandReply = root.lookupType('gamepb.plantpb.WaterLandReply');
    types.WeedOutRequest = root.lookupType('gamepb.plantpb.WeedOutRequest');
    types.WeedOutReply = root.lookupType('gamepb.plantpb.WeedOutReply');
    types.InsecticideRequest = root.lookupType('gamepb.plantpb.InsecticideRequest');
    types.InsecticideReply = root.lookupType('gamepb.plantpb.InsecticideReply');
    types.RemovePlantRequest = root.lookupType('gamepb.plantpb.RemovePlantRequest');
    types.RemovePlantReply = root.lookupType('gamepb.plantpb.RemovePlantReply');
    types.PutInsectsRequest = root.lookupType('gamepb.plantpb.PutInsectsRequest');
    types.PutInsectsReply = root.lookupType('gamepb.plantpb.PutInsectsReply');
    types.PutWeedsRequest = root.lookupType('gamepb.plantpb.PutWeedsRequest');
    types.PutWeedsReply = root.lookupType('gamepb.plantpb.PutWeedsReply');
    types.UpgradeLandRequest = root.lookupType('gamepb.plantpb.UpgradeLandRequest');
    types.UpgradeLandReply = root.lookupType('gamepb.plantpb.UpgradeLandReply');
    types.UnlockLandRequest = root.lookupType('gamepb.plantpb.UnlockLandRequest');
    types.UnlockLandReply = root.lookupType('gamepb.plantpb.UnlockLandReply');
    types.CheckCanOperateRequest = root.lookupType('gamepb.plantpb.CheckCanOperateRequest');
    types.CheckCanOperateReply = root.lookupType('gamepb.plantpb.CheckCanOperateReply');
    types.FertilizeRequest = root.lookupType('gamepb.plantpb.FertilizeRequest');
    types.FertilizeReply = root.lookupType('gamepb.plantpb.FertilizeReply');

    // 背包/仓库
    types.BagRequest = root.lookupType('gamepb.itempb.BagRequest');
    types.BagReply = root.lookupType('gamepb.itempb.BagReply');
    types.SellRequest = root.lookupType('gamepb.itempb.SellRequest');
    types.SellReply = root.lookupType('gamepb.itempb.SellReply');
    types.UseRequest = root.lookupType('gamepb.itempb.UseRequest');
    types.UseReply = root.lookupType('gamepb.itempb.UseReply');
    types.BatchUseRequest = root.lookupType('gamepb.itempb.BatchUseRequest');
    types.BatchUseReply = root.lookupType('gamepb.itempb.BatchUseReply');
    types.LockItemsRequest = root.lookupType('gamepb.itempb.LockItemsRequest');
    types.LockItemsReply = root.lookupType('gamepb.itempb.LockItemsReply');
    types.UnlockItemsRequest = root.lookupType('gamepb.itempb.UnlockItemsRequest');
    types.UnlockItemsReply = root.lookupType('gamepb.itempb.UnlockItemsReply');
    types.PlantRequest = root.lookupType('gamepb.plantpb.PlantRequest');
    types.PlantReply = root.lookupType('gamepb.plantpb.PlantReply');

    // 商店
    types.ShopProfilesRequest = root.lookupType('gamepb.shoppb.ShopProfilesRequest');
    types.ShopProfilesReply = root.lookupType('gamepb.shoppb.ShopProfilesReply');
    types.ShopInfoRequest = root.lookupType('gamepb.shoppb.ShopInfoRequest');
    types.ShopInfoReply = root.lookupType('gamepb.shoppb.ShopInfoReply');
    types.BuyGoodsRequest = root.lookupType('gamepb.shoppb.BuyGoodsRequest');
    types.BuyGoodsReply = root.lookupType('gamepb.shoppb.BuyGoodsReply');
    types.GetMonthCardInfosRequest = root.lookupType('gamepb.mallpb.GetMonthCardInfosRequest');
    types.GetMonthCardInfosReply = root.lookupType('gamepb.mallpb.GetMonthCardInfosReply');
    types.ClaimMonthCardRewardRequest = root.lookupType('gamepb.mallpb.ClaimMonthCardRewardRequest');
    types.ClaimMonthCardRewardReply = root.lookupType('gamepb.mallpb.ClaimMonthCardRewardReply');
    types.GetTodayClaimStatusRequest = root.lookupType('gamepb.redpacketpb.GetTodayClaimStatusRequest');
    types.GetTodayClaimStatusReply = root.lookupType('gamepb.redpacketpb.GetTodayClaimStatusReply');
    types.ClaimRedPacketRequest = root.lookupType('gamepb.redpacketpb.ClaimRedPacketRequest');
    types.ClaimRedPacketReply = root.lookupType('gamepb.redpacketpb.ClaimRedPacketReply');
    types.GetMallListBySlotTypeRequest = root.lookupType('gamepb.mallpb.GetMallListBySlotTypeRequest');
    types.GetMallListBySlotTypeResponse = root.lookupType('gamepb.mallpb.GetMallListBySlotTypeResponse');
    types.MallGoods = root.lookupType('gamepb.mallpb.MallGoods');
    types.PurchaseRequest = root.lookupType('gamepb.mallpb.PurchaseRequest');
    types.PurchaseResponse = root.lookupType('gamepb.mallpb.PurchaseResponse');
    types.GetMallListBySlotTypeRequestV2 = root.lookupType('gamepb.mallpb.GetMallListBySlotTypeRequestV2');
    types.GetMallListBySlotTypeResponseV2 = root.lookupType('gamepb.mallpb.GetMallListBySlotTypeResponseV2');
    types.MallGoodsV2 = root.lookupType('gamepb.mallpb.MallGoodsV2');
    types.GetMallListBySlotTypeRequestOfficial = root.lookupType('gamepb.mallpb.GetMallListBySlotTypeRequestOfficial');
    types.GetMallListBySlotTypeResponseOfficial = root.lookupType('gamepb.mallpb.GetMallListBySlotTypeResponseOfficial');
    types.MallGoodsOfficial = root.lookupType('gamepb.mallpb.MallGoodsOfficial');
    types.PurchaseResponseOfficial = root.lookupType('gamepb.mallpb.PurchaseResponseOfficial');
    types.PurchaseResponseV2 = root.lookupType('gamepb.mallpb.PurchaseResponseV2');
    types.GetRechargeInfoRequest = root.lookupType('gamepb.paypb.GetRechargeInfoRequest');
    types.GetRechargeInfoReply = root.lookupType('gamepb.paypb.GetRechargeInfoReply');
    types.GetDailyGiftStatusRequest = root.lookupType('gamepb.qqvippb.GetDailyGiftStatusRequest');
    types.GetDailyGiftStatusReply = root.lookupType('gamepb.qqvippb.GetDailyGiftStatusReply');
    types.ClaimDailyGiftRequest = root.lookupType('gamepb.qqvippb.ClaimDailyGiftRequest');
    types.ClaimDailyGiftReply = root.lookupType('gamepb.qqvippb.ClaimDailyGiftReply');
    // QQVip 新版（主用）
    types.GetQQVipRewardsStatusRequest = root.lookupType('gamepb.qqvippb.GetQQVipRewardsStatusRequest');
    types.GetQQVipRewardsStatusReply = root.lookupType('gamepb.qqvippb.GetQQVipRewardsStatusReply');
    types.QQVipConfig = root.lookupType('gamepb.qqvippb.QQVipConfig');
    types.ClaimQQVipRewardsRequest = root.lookupType('gamepb.qqvippb.ClaimQQVipRewardsRequest');
    types.ClaimQQVipRewardsReply = root.lookupType('gamepb.qqvippb.ClaimQQVipRewardsReply');
    types.MarkQQVipRedpointViewedRequest = root.lookupType('gamepb.qqvippb.MarkQQVipRedpointViewedRequest');
    types.MarkQQVipRedpointViewedReply = root.lookupType('gamepb.qqvippb.MarkQQVipRedpointViewedReply');
    types.RefreshVipInfoRequest = root.lookupType('gamepb.qqvippb.RefreshVipInfoRequest');
    types.RefreshVipInfoReply = root.lookupType('gamepb.qqvippb.RefreshVipInfoReply');
    types.DailyGiftStatusChangedNTF = root.lookupType('gamepb.qqvippb.DailyGiftStatusChangedNTF');
    types.VipInfoUpdatedNTF = root.lookupType('gamepb.qqvippb.VipInfoUpdatedNTF');
    types.CheckCanShareRequest = root.lookupType('gamepb.sharepb.CheckCanShareRequest');
    types.CheckCanShareReply = root.lookupType('gamepb.sharepb.CheckCanShareReply');
    types.ReportShareRequest = root.lookupType('gamepb.sharepb.ReportShareRequest');
    types.ReportShareReply = root.lookupType('gamepb.sharepb.ReportShareReply');
    types.ClaimShareRewardRequest = root.lookupType('gamepb.sharepb.ClaimShareRewardRequest');
    types.ClaimShareRewardReply = root.lookupType('gamepb.sharepb.ClaimShareRewardReply');
    types.GetIllustratedListV2Request = root.lookupType('gamepb.illustratedpb.GetIllustratedListV2Request');
    types.GetIllustratedListV2Reply = root.lookupType('gamepb.illustratedpb.GetIllustratedListV2Reply');
    types.GetIllustratedLevelListV2Request = root.lookupType('gamepb.illustratedpb.GetIllustratedLevelListV2Request');
    types.GetIllustratedLevelListV2Reply = root.lookupType('gamepb.illustratedpb.GetIllustratedLevelListV2Reply');
    types.ClaimAllRewardsV2Request = root.lookupType('gamepb.illustratedpb.ClaimAllRewardsV2Request');
    types.ClaimAllRewardsV2Reply = root.lookupType('gamepb.illustratedpb.ClaimAllRewardsV2Reply');
    types.GetCollectionsRequest = root.lookupType('gamepb.collectionpb.GetCollectionsRequest');
    types.GetCollectionsReply = root.lookupType('gamepb.collectionpb.GetCollectionsReply');
    types.UpgradeCollectionRequest = root.lookupType('gamepb.collectionpb.UpgradeCollectionRequest');
    types.UpgradeCollectionReply = root.lookupType('gamepb.collectionpb.UpgradeCollectionReply');
    types.ClaimCollectionRewardRequest = root.lookupType('gamepb.collectionpb.ClaimCollectionRewardRequest');
    types.ClaimCollectionRewardReply = root.lookupType('gamepb.collectionpb.ClaimCollectionRewardReply');
    types.SwitchSceneDisplayRequest = root.lookupType('gamepb.collectionpb.SwitchSceneDisplayRequest');
    types.SwitchSceneDisplayReply = root.lookupType('gamepb.collectionpb.SwitchSceneDisplayReply');

    // 游戏公告
    types.GetBulletinListRequest = root.lookupType('gamepb.bulletinboardpb.GetBulletinListRequest');
    types.GetBulletinListReply = root.lookupType('gamepb.bulletinboardpb.GetBulletinListReply');
    types.BulletinListChangedNTF = root.lookupType('gamepb.bulletinboardpb.BulletinListChangedNTF');
    types.GetBulletinDetailRequest = root.lookupType('gamepb.bulletinboardpb.GetBulletinDetailRequest');
    types.GetBulletinDetailReply = root.lookupType('gamepb.bulletinboardpb.GetBulletinDetailReply');

    // 游戏留言板
    types.GetMsgBoardProfileRequest = root.lookupType('gamepb.msgboardpb.GetMsgBoardProfileRequest');
    types.GetMsgBoardProfileReply = root.lookupType('gamepb.msgboardpb.GetMsgBoardProfileReply');
    types.SetMsgBoardProfileRequest = root.lookupType('gamepb.msgboardpb.SetMsgBoardProfileRequest');
    types.SetMsgBoardProfileReply = root.lookupType('gamepb.msgboardpb.SetMsgBoardProfileReply');
    types.MsgBoardMessage = root.lookupType('gamepb.msgboardpb.MsgBoardMessage');
    types.GetMessageListRequest = root.lookupType('gamepb.msgboardpb.GetMessageListRequest');
    types.GetMessageListReply = root.lookupType('gamepb.msgboardpb.GetMessageListReply');
    types.PostMessageRequest = root.lookupType('gamepb.msgboardpb.PostMessageRequest');
    types.PostMessageReply = root.lookupType('gamepb.msgboardpb.PostMessageReply');
    types.PostReplyRequest = root.lookupType('gamepb.msgboardpb.PostReplyRequest');
    types.PostReplyReply = root.lookupType('gamepb.msgboardpb.PostReplyReply');

    // 好友
    types.GetAllFriendsRequest = root.lookupType('gamepb.friendpb.GetAllRequest');
    types.GetAllFriendsReply = root.lookupType('gamepb.friendpb.GetAllReply');
    types.GetApplicationsRequest = root.lookupType('gamepb.friendpb.GetApplicationsRequest');
    types.GetApplicationsReply = root.lookupType('gamepb.friendpb.GetApplicationsReply');
    types.AcceptFriendsRequest = root.lookupType('gamepb.friendpb.AcceptFriendsRequest');
    types.AcceptFriendsReply = root.lookupType('gamepb.friendpb.AcceptFriendsReply');
    types.SyncAllFriendsRequest = root.lookupType('gamepb.friendpb.SyncAllRequest');
    types.RanchSyncAllRequest = root.lookupType('gamepb.friendpb.RanchSyncAllRequest');
    types.SyncAllFriendsReply = root.lookupType('gamepb.friendpb.SyncAllReply');
    types.GetGameFriendsRequest = root.lookupType('gamepb.friendpb.GetGameFriendsRequest');
    types.RanchGetGameFriendsRequest = root.lookupType('gamepb.friendpb.RanchGetGameFriendsRequest');
    types.RanchGetGameFriendsReply = root.lookupType('gamepb.friendpb.RanchGetGameFriendsReply');

    // 访问
    types.VisitEnterRequest = root.lookupType('gamepb.visitpb.EnterRequest');
    types.VisitEnterReply = root.lookupType('gamepb.visitpb.EnterReply');
    types.VisitLeaveRequest = root.lookupType('gamepb.visitpb.LeaveRequest');
    types.VisitLeaveReply = root.lookupType('gamepb.visitpb.LeaveReply');

    // 任务
    types.TaskInfoRequest = root.lookupType('gamepb.taskpb.TaskInfoRequest');
    types.TaskInfoReply = root.lookupType('gamepb.taskpb.TaskInfoReply');
    types.ClaimTaskRewardRequest = root.lookupType('gamepb.taskpb.ClaimTaskRewardRequest');
    types.ClaimTaskRewardReply = root.lookupType('gamepb.taskpb.ClaimTaskRewardReply');
    types.BatchClaimTaskRewardRequest = root.lookupType('gamepb.taskpb.BatchClaimTaskRewardRequest');
    types.BatchClaimTaskRewardReply = root.lookupType('gamepb.taskpb.BatchClaimTaskRewardReply');
    types.ClientReportProgressRequest = root.lookupType('gamepb.taskpb.ClientReportProgressRequest');
    types.ClientReportProgressReply = root.lookupType('gamepb.taskpb.ClientReportProgressReply');
    types.ClaimDailyRewardRequest = root.lookupType('gamepb.taskpb.ClaimDailyRewardRequest');
    types.ClaimDailyRewardReply = root.lookupType('gamepb.taskpb.ClaimDailyRewardReply');

    // 邮箱
    types.GetEmailListRequest = root.lookupType('gamepb.emailpb.GetEmailListRequest');
    types.GetEmailListReply = root.lookupType('gamepb.emailpb.GetEmailListReply');
    types.ClaimEmailRequest = root.lookupType('gamepb.emailpb.ClaimEmailRequest');
    types.ClaimEmailReply = root.lookupType('gamepb.emailpb.ClaimEmailReply');
    types.BatchClaimEmailRequest = root.lookupType('gamepb.emailpb.BatchClaimEmailRequest');
    types.BatchClaimEmailReply = root.lookupType('gamepb.emailpb.BatchClaimEmailReply');
    types.BatchDeleteEmailRequest = root.lookupType('gamepb.emailpb.BatchDeleteEmailRequest');
    types.BatchDeleteEmailReply = root.lookupType('gamepb.emailpb.BatchDeleteEmailReply');

    // 秋季活动（独立消息名，兼容旧 activitypb 定义）
    types.AutumnGetGroupRequest = root.lookupType('gamepb.activitypb.AutumnGetGroupRequest');
    types.AutumnGetGroupReply = root.lookupType('gamepb.activitypb.AutumnGetGroupReply');
    types.AutumnOperateRequest = root.lookupType('gamepb.activitypb.AutumnOperateRequest');
    types.AutumnActivityOperateReply = root.lookupType('gamepb.activitypb.AutumnActivityOperateReply');

    // 服务器推送通知
    types.LandsNotify = root.lookupType('gamepb.plantpb.LandsNotify');
    types.FarmAction = root.lookupType('gamepb.plantpb.FarmAction');
    types.FarmingRequest = root.lookupType('gamepb.plantpb.FarmingRequest');
    types.FarmingReply = root.lookupType('gamepb.plantpb.FarmingReply');
    types.BasicNotify = root.lookupType('gamepb.userpb.BasicNotify');
    types.KickoutNotify = root.lookupType('gatepb.KickoutNotify');
    types.FriendApplicationReceivedNotify = root.lookupType('gamepb.friendpb.FriendApplicationReceivedNotify');
    types.FriendAddedNotify = root.lookupType('gamepb.friendpb.FriendAddedNotify');
    types.InteractRecordsRequest = root.lookupType('gamepb.interactpb.InteractRecordsRequest');
    types.InteractRecordsReply = root.lookupType('gamepb.interactpb.InteractRecordsReply');
    types.ItemNotify = root.lookupType('gamepb.itempb.ItemNotify');
    types.GoodsUnlockNotify = root.lookupType('gamepb.shoppb.GoodsUnlockNotify');
    types.TaskInfoNotify = root.lookupType('gamepb.taskpb.TaskInfoNotify');
    types.GetDogInfoRequest = root.lookupType('gamepb.dogpb.GetDogInfoRequest');
    types.GetDogInfoReply = root.lookupType('gamepb.dogpb.GetDogInfoReply');
    types.ActivateDogRequest = root.lookupType('gamepb.dogpb.ActivateDogRequest');
    types.ActivateDogReply = root.lookupType('gamepb.dogpb.ActivateDogReply');
    types.SetDogCustomNameRequest = root.lookupType('gamepb.dogpb.SetDogCustomNameRequest');
    types.EquipDogSkinRequest = root.lookupType('gamepb.dogpb.EquipDogSkinRequest');
    types.DogSkinChangeNotify = root.lookupType('gamepb.dogpb.DogSkinChangeNotify');
    types.DeployDogRequest = root.lookupType('gamepb.dogpb.DeployDogRequest');
    types.DeployDogReply = root.lookupType('gamepb.dogpb.DeployDogReply');

    // 头像框
    try {
        types.AvatarFramesOwnedRequest = root.lookupType('gamepb.avatarframepb.AvatarFramesOwnedRequest');
        types.AvatarFramesOwnedReply = root.lookupType('gamepb.avatarframepb.AvatarFramesOwnedReply');
        types.AvatarFrameOwned = root.lookupType('gamepb.avatarframepb.AvatarFrameOwned');
        types.UpdateEquipReq = root.lookupType('gamepb.avatarframepb.UpdateEquipReq');
        types.NameplateEquipRequest = root.lookupType('gamepb.avatarframepb.NameplateEquipRequest');
        types.UpdateEquipResp = root.lookupType('gamepb.avatarframepb.UpdateEquipResp');
        types.UnequipRequest = root.lookupType('gamepb.avatarframepb.UnequipRequest');
    } catch (e) {
        // silent
    }

    // 装扮
    try {
        types.SkinsOwnedRequest = root.lookupType('gamepb.skinpb.SkinsOwnedRequest');
        types.SkinsOwnedReply = root.lookupType('gamepb.skinpb.SkinsOwnedReply');
        types.SkinsEquippedRequest = root.lookupType('gamepb.skinpb.SkinsEquippedRequest');
        types.SkinsEquippedReply = root.lookupType('gamepb.skinpb.SkinsEquippedReply');
        types.EquipSkinRequest = root.lookupType('gamepb.skinpb.EquipSkinRequest');
        types.EquipSkinReply = root.lookupType('gamepb.skinpb.EquipSkinReply');
        types.GetSkinListRequest = root.lookupType('gamepb.skinpb.GetSkinListRequest');
        types.GetSkinListReply = root.lookupType('gamepb.skinpb.GetSkinListReply');
    } catch (e) {
        // silent
    }

    // 活动（荷风游记）
    try {
        types.ActivityGetGroupRequest = root.lookupType('gamepb.activitypb.GetGroupRequest');
        types.ActivityOperateRequest = root.lookupType('gamepb.activitypb.OperateRequest');
        types.ActivityListRequest = root.lookupType('gamepb.activitypb.ActivityListRequest');
        types.MugeListReply = root.lookupType('gamepb.activitypb.MugeListReply');
        types.MugeOperateRequest = root.lookupType('gamepb.activitypb.MugeOperateRequest');
        types.MugeOperateReply = root.lookupType('gamepb.activitypb.MugeOperateReply');
        types.ZongxiangListReply = root.lookupType('gamepb.activitypb.ZongxiangListReply');
        types.ZongxiangOperateReply = root.lookupType('gamepb.activitypb.ZongxiangOperateReply');
        // 萌宠日记沿用同名 GetGroupRequest，但响应和操作使用独立的消息类型。
        types.GetGroupRequest = root.lookupType('gamepb.activitypb.GetGroupRequest');
        types.YshfGetGroupReply = root.lookupType('gamepb.activitypb.YshfGetGroupReply');
        types.YshfClaimSeedRequest = root.lookupType('gamepb.activitypb.YshfClaimSeedRequest');
        types.YshfShopQueryRequest = root.lookupType('gamepb.activitypb.YshfShopQueryRequest');
        types.YshfSellRequest = root.lookupType('gamepb.activitypb.YshfSellRequest');
        types.YshfRecordRequest = root.lookupType('gamepb.activitypb.YshfRecordRequest');
        types.YshfExchangeRequest = root.lookupType('gamepb.activitypb.YshfExchangeRequest');
        types.YshfCatalogRequest = root.lookupType('gamepb.activitypb.YshfCatalogRequest');
        types.YshfShareRequest = root.lookupType('gamepb.activitypb.YshfShareRequest');
        types.YshfClaimCommissionRequest = root.lookupType('gamepb.activitypb.YshfClaimCommissionRequest');
        types.YshfOperateReply = root.lookupType('gamepb.activitypb.YshfOperateReply');
        types.PetDiaryOperateRequest = root.lookupType('gamepb.activitypb.PetDiaryOperateRequest');
        types.PetDiaryOperateReply = root.lookupType('gamepb.activitypb.PetDiaryOperateReply');
        types.PetDiaryGetGroupReply = root.lookupType('gamepb.activitypb.PetDiaryGetGroupReply');
    } catch (e) {
        // silent
    }

    // 奶茶热销中（2026 秋季活动）
    try {
        types.MilkTeaOperateReply = root.lookupType('gamepb.activitypb.MilkTeaOperateReply');
        types.MilkTeaGetGroupReply = root.lookupType('gamepb.activitypb.MilkTeaGetGroupReply');
        types.MilkTeaOperateRequest = root.lookupType('gamepb.activitypb.MilkTeaOperateRequest');
    } catch (e) {
        // 活动协议在旧服务端不存在时保留其它活动可用。
    }

    // 赛季（荷风游记）
    try {
        types.SeasonGetInfoRequest = root.lookupType('gamepb.seasonpb.GetSeasonInfoRequest');
        types.SeasonGetInfoReply = root.lookupType('gamepb.seasonpb.GetSeasonInfoReply');
        types.SeasonClaimRewardsRequest = root.lookupType('gamepb.seasonpb.ClaimBattlePassRewardsRequest');
        types.SeasonClaimRewardsReply = root.lookupType('gamepb.seasonpb.ClaimBattlePassRewardsReply');
    } catch (e) {
        // silent
    }

    // 节气小礼
    try {
        types.GetSolarTermsRequest = root.lookupType('gamepb.solartermspb.GetSolarTermsRequest');
        types.GetSolarTermsReply = root.lookupType('gamepb.solartermspb.GetSolarTermsReply');
        types.ClaimSolarTermsRequest = root.lookupType('gamepb.solartermspb.ClaimSolarTermsRequest');
        types.ClaimSolarTermsReply = root.lookupType('gamepb.solartermspb.ClaimSolarTermsReply');
    types.GetSolarTermsV2Request = root.lookupType('gamepb.solartermspb.GetSolarTermsV2Request');
    types.GetSolarTermsV2Reply = root.lookupType('gamepb.solartermspb.GetSolarTermsV2Reply');
    types.ClaimSolarTermsV2Request = root.lookupType('gamepb.solartermspb.ClaimSolarTermsV2Request');
    types.ClaimSolarTermsV2Reply = root.lookupType('gamepb.solartermspb.ClaimSolarTermsV2Reply');
    types.AnswerSolarTermsRequest = root.lookupType('gamepb.solartermspb.AnswerSolarTermsRequest');
    types.AnswerSolarTermsReply = root.lookupType('gamepb.solartermspb.AnswerSolarTermsReply');
    types.ClaimSolarSeasonRequest = root.lookupType('gamepb.solartermspb.ClaimSolarSeasonRequest');
    types.ClaimSolarSeasonReply = root.lookupType('gamepb.solartermspb.ClaimSolarSeasonReply');
    } catch (e) {
        // silent
    }

    // ACE 反外挂心跳
    try {
        types.AntiDataRequest = root.lookupType('gamepb.acepb.AntiDataRequest');
        types.AntiDataReply = root.lookupType('gamepb.acepb.AntiDataReply');
    } catch (e) {
        // silent
    }

    // 个人生涯/好友生涯
    try {
        types.CareerInfoGetRequest = root.lookupType('gamepb.careerpb.CareerInfoGetRequest');
        types.CareerInfoGetReply = root.lookupType('gamepb.careerpb.CareerInfoGetReply');
        types.CareerHarvestItem = root.lookupType('gamepb.careerpb.CareerHarvestItem');
    } catch (e) {
        // silent
    }

    // 神秘商人
    try {
        types.GetActiveMysteryNPCRequest = root.lookupType('gamepb.mysteryshoppb.GetActiveNPCRequest');
        types.GetActiveMysteryNPCReply = root.lookupType('gamepb.mysteryshoppb.GetActiveNPCReply');
        types.BuyMysteryShopRequest = root.lookupType('gamepb.mysteryshoppb.BuyRequest');
        types.BuyMysteryShopReply = root.lookupType('gamepb.mysteryshoppb.BuyReply');
        types.AbandonMysteryShopRequest = root.lookupType('gamepb.mysteryshoppb.AbandonRequest');
        types.AbandonMysteryShopReply = root.lookupType('gamepb.mysteryshoppb.AbandonReply');
    } catch (e) {
        // silent
    }

    // Proto 加载完成
    compatibilityStatus = checkProtocolCompatibility(types);
    if (!compatibilityStatus.ok) {
        log('系统', `协议兼容性检查发现 ${compatibilityStatus.missing.length + compatibilityStatus.invalid.length} 项问题`);
    }
    log('系统', 'Protobuf 定义加载完成');
    if (protoReadyResolve) protoReadyResolve(true);
}

function getRoot() {
    return root;
}

async function waitForProtoReady() {
    if (root) return true;
    await getProtoReadyPromise();
    return true;
}

function getProtocolCompatibility() {
    return {
        ...compatibilityStatus,
        missing: [...compatibilityStatus.missing],
        invalid: compatibilityStatus.invalid.map(item => ({ ...item })),
    };
}

module.exports = { loadProto, types, getRoot, waitForProtoReady, getProtocolCompatibility };
