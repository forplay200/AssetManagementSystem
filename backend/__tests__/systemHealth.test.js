const test = require('node:test');
const assert = require('node:assert/strict');
const { THRESHOLDS, workerStatus, workerLiveness, queueStatus, summarize, collect } = require('../src/services/systemHealth');

const NOW = Date.parse('2026-12-01T12:00:00.000Z');
const ago = seconds => new Date(NOW - seconds * 1000).toISOString();
const beat = (workerId, state, updatedSecondsAgo, job) => JSON.stringify({ workerId, state, startedAt: ago(3600), updatedAt: ago(updatedSecondsAgo), job: job || null });

test('a worker that has never reported is distinguished from one whose heartbeat expired', () => {
  assert.equal(workerStatus([], NOW).status, 'never');
  const offline = workerStatus([beat('w1', 'idle', 36000)], NOW);
  assert.equal(offline.status, 'offline');
  assert.equal(offline.online, 0);
  assert.equal(offline.heartbeatAgeSeconds, 36000);
});

test('online workers report idle, starting or busy with how long the current job has run', () => {
  assert.equal(workerStatus([beat('w1', 'idle', 5)], NOW).status, 'idle');
  assert.equal(workerStatus([beat('w1', 'starting', 5)], NOW).status, 'starting');
  const busy = workerStatus([beat('w1', 'busy', 5, { jobType: 'auto_tag', since: ago(180) })], NOW);
  assert.equal(busy.status, 'busy');
  assert.deepEqual(busy.workers[0].job, { jobType: 'auto_tag', since: ago(180), runningSeconds: 180 });
});

test('records left by a replaced worker container are ignored while another worker is online', () => {
  const status = workerStatus([beat('old', 'idle', 5000), beat('new', 'idle', 10), 'not json'], NOW);
  assert.equal(status.status, 'idle');
  assert.equal(status.online, 1);
  assert.deepEqual(status.workers.map(worker => worker.id), ['new']);
  assert.equal(status.heartbeatAgeSeconds, 10);
});

test('the heartbeat counts as expired only after the stale threshold', () => {
  assert.equal(workerStatus([beat('w1', 'idle', THRESHOLDS.heartbeatStaleSeconds)], NOW).status, 'idle');
  assert.equal(workerStatus([beat('w1', 'idle', THRESHOLDS.heartbeatStaleSeconds + 1)], NOW).status, 'offline');
});

test('the oldest wait uses queuedAt, falls back to createdAt and ignores unreadable jobs', () => {
  const items = [JSON.stringify({ assetId: 3, queuedAt: ago(120) }), JSON.stringify({ assetId: 2, createdAt: ago(2280) }), 'garbage', JSON.stringify({ assetId: 1 })];
  assert.deepEqual(queueStatus(4, items, NOW), { status: 'ok', waiting: 4, oldestQueuedAt: ago(2280), oldestWaitSeconds: 2280 });
  assert.deepEqual(queueStatus(0, [], NOW), { status: 'ok', waiting: 0, oldestQueuedAt: null, oldestWaitSeconds: null });
});

const okServices = { database: { status: 'ok' }, redis: { status: 'ok' }, storage: { status: 'ok' }, aiService: { status: 'ok' } };
const idleWorker = { status: 'idle', online: 1, workers: [{ online: true, job: null }] };
const emptyQueue = { status: 'ok', waiting: 0, oldestWaitSeconds: null };

test('everything answering with an idle worker and an empty queue is ok', () => {
  assert.deepEqual(summarize({ services: okServices, worker: idleWorker, queue: emptyQueue }), { level: 'ok', issues: [] });
});

test('an offline worker is critical even when the rest of the system answers', () => {
  const summary = summarize({ services: okServices, worker: { status: 'offline', online: 0, workers: [] }, queue: { status: 'ok', waiting: 12, oldestWaitSeconds: 2280 } });
  assert.equal(summary.level, 'critical');
  assert.deepEqual(summary.issues.map(issue => issue.code), ['WORKER_OFFLINE', 'QUEUE_WAITING_LONG']);
});

test('long waits, long jobs and an unreachable AI service API are warnings', () => {
  const worker = { status: 'busy', online: 1, workers: [{ online: true, job: { jobType: 'video_visual_tags', runningSeconds: 1200 } }] };
  const summary = summarize({ services: { ...okServices, aiService: { status: 'error' } }, worker, queue: { status: 'ok', waiting: 3, oldestWaitSeconds: 900 } });
  assert.equal(summary.level, 'warning');
  assert.deepEqual(summary.issues, [
    { level: 'warning', code: 'JOB_RUNNING_LONG', jobType: 'video_visual_tags', runningSeconds: 1200 },
    { level: 'warning', code: 'QUEUE_WAITING_LONG', waitSeconds: 900 },
    { level: 'warning', code: 'AI_SERVICE_UNREACHABLE' }
  ]);
});

function fakeRedis({ waiting = 0, items = [], heartbeats = {} } = {}) {
  return {
    isReady: true,
    async lLen(key) { assert.equal(key, 'ai_jobs'); return waiting; },
    async lRange(key, start, stop) { assert.deepEqual([key, start, stop], ['ai_jobs', -200, -1]); return items; },
    async *scanIterator(options) { assert.equal(options.MATCH, 'ai_worker:heartbeat:*'); yield Object.keys(heartbeats); },
    async mGet(keys) { return keys.map(key => heartbeats[key] ?? null); }
  };
}

function healthyDeps(redis) {
  return {
    db: { sequelize: { async authenticate() {} } },
    redis,
    storage: { async bucketExists() { return true; } },
    bucket: 'assets',
    aiServiceUrl: 'http://ai-service:8000/',
    fetchImpl: async url => { assert.equal(url, 'http://ai-service:8000/health'); return { ok: true, async json() { return { status: 'ok' }; } }; },
    now: () => NOW
  };
}

test('collect reports the worker, the queue and the services without any asset details', async () => {
  const redis = fakeRedis({ waiting: 2, items: [JSON.stringify({ assetId: 77, sourceFilename: 'secret-file.png', queuedAt: ago(60) })], heartbeats: { 'ai_worker:heartbeat:w1': beat('w1', 'idle', 5) } });
  const result = await collect(healthyDeps(redis));
  assert.equal(result.checkedAt, new Date(NOW).toISOString());
  assert.equal(result.aiWorker.status, 'idle');
  assert.equal(result.queue.waiting, 2);
  assert.equal(result.queue.oldestWaitSeconds, 60);
  assert.equal(result.services.aiService.status, 'ok');
  assert.equal(result.summary.level, 'ok');
  const text = JSON.stringify(result);
  assert.ok(!text.includes('assetId'));
  assert.ok(!text.includes('secret-file'));
});

test('when Redis is down the queue and worker are unknown and the summary is critical', async () => {
  const result = await collect({ ...healthyDeps({ isReady: false }), fetchImpl: async () => { throw new Error('connect ECONNREFUSED'); } });
  assert.equal(result.queue.status, 'unavailable');
  assert.equal(result.aiWorker.status, 'unknown');
  assert.equal(result.services.redis.status, 'error');
  assert.equal(result.services.aiService.status, 'error');
  assert.equal(result.summary.level, 'critical');
  assert.ok(result.summary.issues.some(issue => issue.code === 'QUEUE_UNAVAILABLE'));
});

test('a database that does not answer within the timeout is reported as an error', async () => {
  const deps = healthyDeps(fakeRedis({ heartbeats: { 'ai_worker:heartbeat:w1': beat('w1', 'idle', 5) } }));
  deps.db = { sequelize: { authenticate: () => new Promise(() => {}) } };
  deps.timeoutMs = 20;
  const result = await collect(deps);
  assert.equal(result.services.database.status, 'error');
  assert.equal(result.summary.issues[0].code, 'DATABASE_UNAVAILABLE');
});

test('worker liveness for the public health check is online, starting, offline or unknown', async () => {
  const redisWith = records => ({ isReady: true, async *scanIterator() { yield Object.keys(records); }, async mGet(keys) { return keys.map(key => records[key]); } });
  const options = { now: () => NOW };
  assert.equal(await workerLiveness(redisWith({ 'ai_worker:heartbeat:w1': beat('w1', 'busy', 5, { jobType: 'auto_tag', since: ago(30) }) }), options), 'online');
  assert.equal(await workerLiveness(redisWith({ 'ai_worker:heartbeat:w1': beat('w1', 'starting', 5) }), options), 'starting');
  assert.equal(await workerLiveness(redisWith({ 'ai_worker:heartbeat:w1': beat('w1', 'idle', 600) }), options), 'offline');
  assert.equal(await workerLiveness(redisWith({}), options), 'offline');
  assert.equal(await workerLiveness({ isReady: false }, options), 'unknown');
});
