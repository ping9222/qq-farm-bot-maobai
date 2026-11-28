'use strict';

const { PlantPhase } = require('../config/config');
const { toNum, toTimeSec, getServerTimeSec } = require('../utils/utils');

class LandStateStore {
    constructor() {
        this.revision = 0;
        this.updatedAt = 0;
        this.lands = new Map();
    }

    merge(rawLands, source = 'snapshot') {
        const serverNow = getServerTimeSec();
        for (const land of (Array.isArray(rawLands) ? rawLands : [])) {
            const id = toNum(land && land.id);
            if (!id) continue;
            const phases = land && land.plant && Array.isArray(land.plant.phases) ? land.plant.phases : [];
            const mature = phases.find(phase => toNum(phase && phase.phase) === PlantPhase.MATURE);
            const matureAt = mature ? toTimeSec(mature.begin_time) : 0;
            this.lands.set(id, {
                id,
                raw: land,
                source,
                confirmedAt: Date.now(),
                matureAt,
                matureInSec: matureAt ? Math.max(0, matureAt - serverNow) : null,
            });
        }
        this.revision++;
        this.updatedAt = Date.now();
        return this.snapshot();
    }

    get(id) {
        return this.lands.get(toNum(id));
    }

    values() {
        return [...this.lands.values()];
    }

    snapshot() {
        return { revision: this.revision, updatedAt: this.updatedAt, count: this.lands.size };
    }
}

const ownLandState = new LandStateStore();

module.exports = { LandStateStore, ownLandState };
