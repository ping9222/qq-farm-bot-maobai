'use strict';

// 每个账号运行在独立 worker 中，因此该队列天然按账号隔离。
let purchaseTail = Promise.resolve();

function withPurchaseLock(task) {
    const run = purchaseTail.then(task, task);
    purchaseTail = run.catch(() => {});
    return run;
}

module.exports = { withPurchaseLock };

