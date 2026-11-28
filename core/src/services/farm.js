"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// @ts-nocheck
/**
 * 农场服务聚合模块（Barrel）
 * 统一导出所有子模块的公开 API
 */
const farmApi = require('./farm-api');
const { getCurrentPhase, buildLandMap, getDisplayLandContext, isOccupiedSlaveLand, getLandsDetail } = require('./farm-land-analyzer');
const { runFertilizerByConfig } = require('./farm-fertilizer');
const { getAvailableSeeds } = require('./planting-service');
const { checkFarm, isOwnFarmHarvestDue, startFarmCheckLoop, stopFarmCheckLoop, stopInstantHarvestScheduler, scheduleInstantHarvest, refreshFarmCheckLoop, runFarmOperation, runAfterFarmOperations } = require('./farming-orchestrator');
module.exports = {
    // 巡田
    checkFarm,
    isOwnFarmHarvestDue,
    startFarmCheckLoop,
    stopFarmCheckLoop,
    stopInstantHarvestScheduler,
    scheduleInstantHarvest,
    refreshFarmCheckLoop,
    runFarmOperation,
    runAfterFarmOperations,
    // 土地分析
    getCurrentPhase,
    getLandsDetail,
    buildLandMap,
    getDisplayLandContext,
    isOccupiedSlaveLand,
    // 种子/商店
    getAvailableSeeds,
    getShopInfo: farmApi.getShopInfo,
    buyGoods: farmApi.buyGoods,
    // 操作
    setOperationLimitsCallback: farmApi.setOperationLimitsCallback,
    runFertilizerByConfig,
    farming: farmApi.farming,
    NORMAL_FERTILIZER_ID: farmApi.NORMAL_FERTILIZER_ID,
    ORGANIC_FERTILIZER_ID: farmApi.ORGANIC_FERTILIZER_ID,
    fertilize: farmApi.fertilize,
    removePlant: farmApi.removePlant
};
