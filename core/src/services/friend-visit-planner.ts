/**
 * Pure visit planning. Help, stealing and disturbance remain independent
 * queues; this intentionally does not merge all actions into one visit.
 */
type FriendRow = Record<string, any>;

interface VisitPlanOptions {
    ownGid: number;
    blacklist?: Set<number>;
    streamedHelpGids?: Set<number>;
    helpEnabled?: boolean;
    stealEnabled?: boolean;
    badEnabled?: boolean;
    onlyGuardDog?: boolean;
    immersiveActive?: boolean;
    guardDogGids?: Set<number>;
    dogCache?: Record<string, any>;
    workState?: { shouldVisit: (gid: number, kind: string, options?: Record<string, any>) => { allowed: boolean } };
    makeSignal?: (kind: string, payload: Record<string, number>) => string;
    fastActive?: boolean;
    onNoHelpNeeded?: (gid: number) => void;
}

function toId(value: unknown): number {
    const id = Number(value);
    return Number.isFinite(id) ? id : 0;
}

function resolveOperationMode(options: Record<string, any> = {}) {
    const onlyHelp = options.onlyHelp === true;
    const onlySteal = options.onlySteal === true;
    const onlyBad = options.onlyBad === true;
    return {
        helpEnabled: onlyHelp ? true : (onlySteal || onlyBad ? false : options.helpEnabled === true),
        stealEnabled: onlySteal ? true : (onlyHelp || onlyBad ? false : options.stealEnabled === true),
        badEnabled: onlyBad ? true : (onlyHelp || onlySteal ? false : options.badEnabled === true),
    };
}

function planFriendVisits(friends: FriendRow[], options: VisitPlanOptions) {
    const blacklist = options.blacklist instanceof Set ? options.blacklist : new Set<number>();
    const streamed = options.streamedHelpGids instanceof Set ? options.streamedHelpGids : new Set<number>();
    const guardDogs = options.guardDogGids instanceof Set ? options.guardDogGids : new Set<number>();
    const workState = options.workState;
    const makeSignal = options.makeSignal || ((kind, payload) => `${kind}:${JSON.stringify(payload)}`);
    const visited = new Set<number>();
    const steal: FriendRow[] = [];
    const help: FriendRow[] = [];
    const bad: FriendRow[] = [];
    const skipped = { help: 0, steal: 0 };

    for (const friend of Array.isArray(friends) ? friends : []) {
        const gid = toId(friend && friend.gid);
        if (!gid || gid === toId(options.ownGid) || visited.has(gid) || blacklist.has(gid)) continue;
        const plant = friend && friend.plant;
        const stealNum = toId(plant && plant.steal_plant_num);
        const dryNum = toId(plant && plant.dry_num);
        const weedNum = toId(plant && plant.weed_num);
        const insectNum = toId(plant && plant.insect_num);
        const name = friend.remark || friend.name || `GID:${gid}`;

        if (dryNum <= 0 && weedNum <= 0 && insectNum <= 0 && options.onNoHelpNeeded) {
            options.onNoHelpNeeded(gid);
        }

        if (stealNum > 0 && options.stealEnabled) {
            const signal = makeSignal('steal', { stealNum });
            const decision = workState ? workState.shouldVisit(gid, 'steal', { signal }) : { allowed: true };
            if (decision.allowed) steal.push({ gid, name, stealNum, _workSignal: signal });
            else skipped.steal += 1;
        }

        if ((dryNum > 0 || weedNum > 0 || insectNum > 0) && options.helpEnabled) {
            if (!streamed.has(gid)) {
                const dogId = toId(friend.dogId);
                const signal = makeSignal('help', { dryNum, weedNum, insectNum });
                const decision = workState
                    ? workState.shouldVisit(gid, 'help', { signal, fast: options.fastActive === true })
                    : { allowed: true };
                const cached = options.dogCache && options.dogCache[String(gid)];
                const confirmedGuardDog = options.immersiveActive
                    ? !!cached && cached.dogChecked === true && toId(cached.dogId) === 90021
                    : guardDogs.has(gid);
                if (!decision.allowed) skipped.help += 1;
                else if (!options.onlyGuardDog || confirmedGuardDog) {
                    help.push({ gid, name, dryNum, weedNum, insectNum, dogId, _workSignal: signal });
                }
            }
        }

        if (options.badEnabled && stealNum === 0 && dryNum === 0) {
            bad.push({ gid, name, level: toId(friend.level) });
        }
        visited.add(gid);
    }

    steal.sort((a, b) => b.stealNum - a.stealNum);
    help.sort((a, b) => (b.dryNum + b.weedNum + b.insectNum) - (a.dryNum + a.weedNum + a.insectNum));
    bad.sort((a, b) => b.level - a.level);
    return { steal, help, bad, skipped, visited };
}

module.exports = { resolveOperationMode, planFriendVisits };
export {};
