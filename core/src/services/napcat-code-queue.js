const DEFAULT_CONCURRENCY = 2;

function createNapcatCodeQueue(concurrency = DEFAULT_CONCURRENCY) {
    const limit = Math.max(1, Math.floor(Number(concurrency) || DEFAULT_CONCURRENCY));
    const pending = [];
    let active = 0;

    function pump() {
        while (active < limit && pending.length > 0) {
            const task = pending.shift();
            const { job, run, resolve } = task;
            active++;
            job.status = 'running';
            job.message = '正在启动 QQ 并获取 Code';

            Promise.resolve()
                .then(() => run(job))
                .then(() => {
                    if (job.status === 'running') {
                        job.status = 'success';
                        job.message = '新 Code 已获取并保存';
                    }
                })
                .catch((error) => {
                    job.status = 'failed';
                    job.errorStage = String(error?.stage || job.stage || '');
                    job.error = String(error?.message || error || '更新 QQ Code 失败');
                    job.message = '更新 QQ Code 失败';
                })
                .finally(() => {
                    job.finishedAt = Date.now();
                    active--;
                    resolve(job);
                    pump();
                });
        }
    }

    function enqueue(job, run) {
        let resolve;
        const completion = new Promise((done) => { resolve = done; });
        job.status = 'pending';
        job.message = active >= limit ? '等待 NapCat 空位，任务按顺序处理' : '任务已排队';
        job.error = '';
        job.finishedAt = 0;
        pending.push({ job, run, resolve });
        pump();
        return completion;
    }

    return {
        concurrency: limit,
        enqueue,
        get activeCount() { return active; },
        get pendingCount() { return pending.length; },
    };
}

module.exports = {
    DEFAULT_CONCURRENCY,
    createNapcatCodeQueue,
};
