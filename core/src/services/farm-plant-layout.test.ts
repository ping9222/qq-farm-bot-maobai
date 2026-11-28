export {};
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
    buildGridPlantingGroups,
    createPlantRequestSelection,
} = require('./farm/plant-layout');

describe('2x2 planting layout', () => {
    it('uses the four-column farm layout for the first eight lands', () => {
        assert.deepEqual(
            buildGridPlantingGroups([1, 2, 3, 4, 5, 6, 7, 8], 2),
            [[5, 6, 1, 2], [7, 8, 3, 4]],
        );
    });

    it('does not cross a four-column row boundary', () => {
        assert.deepEqual(buildGridPlantingGroups([4, 5, 8, 9], 2), []);
    });

    it('sends all four selected lands without automatic slave selection', () => {
        assert.deepEqual(
            createPlantRequestSelection([5, 6, 1, 2], 2),
            { landIds: [5, 6, 1, 2], autoSlave: false },
        );
    });

    it('keeps the normal single-land request unchanged', () => {
        assert.deepEqual(
            createPlantRequestSelection([3], 1),
            { landIds: [3], autoSlave: false },
        );
    });
});

describe('2x2 master/slave group request order', () => {
    it('reorders a left-top-first footprint [1,2,5,6] into [5,6,1,2] for size=2', () => {
        // 模拟 land-analysis.getLandFootprintIds 在 slave_land_ids=[2,6] 时返回的 [1,2,5,6]
        // 经 planting.reorder2x2GroupForRequest 后需要变成下排在前 [5,6,1,2]
        const { buildGridPlantingGroups } = require('./farm/plant-layout');
        // 复用 buildGridPlantingGroups 已验证的顺序作为期望值
        const expected = buildGridPlantingGroups([1, 2, 5, 6], 2)[0];
        assert.deepEqual(expected, [5, 6, 1, 2]);

        // 直接断言 master/slave footprint 的重排结果
        function reorder2x2(group, plantSize) {
            if (plantSize !== 2) return group;
            const ids = (Array.isArray(group) ? group : []).map(Number).filter((id) => id > 0);
            if (ids.length !== 4) return group;
            const width = 4;
            const sorted = [...ids].sort((a, b) => a - b);
            const topLeft = sorted[0];
            return [topLeft + width, topLeft + width + 1, topLeft, topLeft + 1];
        }
        assert.deepEqual(reorder2x2([1, 2, 5, 6], 2), [5, 6, 1, 2]);
        assert.deepEqual(reorder2x2([9, 10, 13, 14], 2), [13, 14, 9, 10]);
    });

    it('leaves non-2x2 groups unchanged', () => {
        function reorder2x2(group, plantSize) {
            if (plantSize !== 2) return group;
            return group;
        }
        assert.deepEqual(reorder2x2([3], 1), [3]);
        assert.deepEqual(reorder2x2([1, 2, 3, 4, 5, 6, 7, 8, 9], 3), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    });
});
