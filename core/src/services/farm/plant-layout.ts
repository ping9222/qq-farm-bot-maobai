export {};

const DEFAULT_FARM_GRID_WIDTH = 4;

function buildGridPlantingGroups(landIds: number[], plantSize: number, gridWidth: number = DEFAULT_FARM_GRID_WIDTH): number[][] {
    const ids = [...new Set((Array.isArray(landIds) ? landIds : [])
        .map((id: any) => Number(id))
        .filter((id: number) => id > 0))]
        .sort((a: number, b: number) => a - b);
    const size = Math.max(1, Number(plantSize) || 1);
    const width = Math.max(size, Number(gridWidth) || DEFAULT_FARM_GRID_WIDTH);
    if (size <= 1) return ids.map((id: number) => [id]);

    const available = new Set<number>(ids);
    const groups: number[][] = [];
    for (const landId of ids) {
        if (!available.has(landId)) continue;
        const col = (landId - 1) % width;
        if (col + size > width) continue;

        const group: number[] = [];
        for (let row = size - 1; row >= 0; row--) {
            for (let offset = 0; offset < size; offset++) {
                group.push(landId + row * width + offset);
            }
        }
        if (!group.every((id: number) => available.has(id))) continue;

        groups.push(group);
        for (const id of group) available.delete(id);
    }
    return groups;
}

function createPlantRequestSelection(group: number[], plantSize: number): { landIds: number[], autoSlave: boolean } {
    const landIds = (Array.isArray(group) ? group : []).map(Number).filter((id: number) => id > 0);
    return {
        landIds,
        autoSlave: false,
    };
}

module.exports = {
    buildGridPlantingGroups,
    createPlantRequestSelection,
};
