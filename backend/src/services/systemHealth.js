'use strict';

// System Health for System Administrators: whether uploads are being analysed and whether the services behind them answer.
// It reports counts, times and job types only, never asset IDs, file names or workspace content.
const HEARTBEAT_PREFIX = 'ai_worker:heartbeat:';
const QUEUE_KEY = 'ai_jobs';
// Jobs go in with LPUSH and come out with BRPOP, so the oldest sit at the tail; reading a bounded tail keeps the check cheap.
const QUEUE_SAMPLE = 200;
const CHECK_TIMEOUT_MS = 3000;
const THRESHOLDS = Object.freeze({ heartbeatStaleSeconds: 60, queueWaitWarningSeconds: 10 * 60, jobRunningWarningSeconds: 15 * 60 });
const WORKER_STATES = new Set(['starting', 'idle', 'busy']);

function secondsSince(value, now) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? Math.max(0, Math.round((now - time) / 1000)) : null;
}

function parse(raw) {
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error('Timed out')), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function probe(check, ms) {
  try {
    await withTimeout(Promise.resolve().then(check), ms);
    return { status: 'ok' };
  } catch {
    return { status: 'error' };
  }
}

// Turns the stored heartbeat records into the worker status shown to administrators.
function workerStatus(records, now = Date.now()) {
  const rank = worker => worker.heartbeatAgeSeconds ?? Number.MAX_SAFE_INTEGER;
  const workers = records.map(parse).filter(Boolean).map(record => {
    const age = secondsSince(record.updatedAt, now);
    const state = WORKER_STATES.has(record.state) ? record.state : 'unknown';
    const job = state === 'busy' && record.job && typeof record.job === 'object'
      ? { jobType: String(record.job.jobType || 'unknown').slice(0, 80), since: record.job.since || null, runningSeconds: secondsSince(record.job.since, now) }
      : null;
    return {
      id: String(record.workerId || 'worker').slice(0, 64), state,
      online: age !== null && age <= THRESHOLDS.heartbeatStaleSeconds,
      lastHeartbeatAt: record.updatedAt || null, heartbeatAgeSeconds: age, startedAt: record.startedAt || null, job
    };
  }).sort((a, b) => rank(a) - rank(b));
  const online = workers.filter(worker => worker.online);
  let status = 'never';
  if (online.length) status = online.some(worker => worker.state === 'busy') ? 'busy' : online.every(worker => worker.state === 'starting') ? 'starting' : 'idle';
  else if (workers.length) status = 'offline';
  // Records left by replaced containers matter only when no worker is online: then the newest one says when work stopped.
  return {
    status, online: online.length, workers: online.length ? online : workers.slice(0, 1),
    lastHeartbeatAt: workers[0]?.lastHeartbeatAt ?? null, heartbeatAgeSeconds: workers[0]?.heartbeatAgeSeconds ?? null
  };
}

function queueStatus(waiting, rawItems = [], now = Date.now()) {
  const count = Number(waiting) || 0;
  // Jobs queued before queuedAt was added still carry the upload's createdAt.
  const times = count > 0
    ? rawItems.map(parse).filter(Boolean).map(job => job.queuedAt || job.createdAt).filter(value => Number.isFinite(Date.parse(value)))
    : [];
  const oldest = times.sort((a, b) => Date.parse(a) - Date.parse(b))[0] || null;
  return { status: 'ok', waiting: count, oldestQueuedAt: oldest, oldestWaitSeconds: oldest ? secondsSince(oldest, now) : null };
}

function summarize({ services, worker, queue }) {
  const issues = [];
  if (services.database.status !== 'ok') issues.push({ level: 'critical', code: 'DATABASE_UNAVAILABLE' });
  if (services.redis.status !== 'ok' || queue.status !== 'ok') issues.push({ level: 'critical', code: 'QUEUE_UNAVAILABLE' });
  if (services.storage.status !== 'ok') issues.push({ level: 'critical', code: 'STORAGE_UNAVAILABLE' });
  if (worker.status === 'offline' || worker.status === 'never') issues.push({ level: 'critical', code: 'WORKER_OFFLINE' });
  if (worker.status === 'starting') issues.push({ level: 'warning', code: 'WORKER_STARTING' });
  const longJob = worker.workers.find(item => item.online && item.job?.runningSeconds >= THRESHOLDS.jobRunningWarningSeconds);
  if (longJob) issues.push({ level: 'warning', code: 'JOB_RUNNING_LONG', jobType: longJob.job.jobType, runningSeconds: longJob.job.runningSeconds });
  if (queue.oldestWaitSeconds >= THRESHOLDS.queueWaitWarningSeconds) issues.push({ level: 'warning', code: 'QUEUE_WAITING_LONG', waitSeconds: queue.oldestWaitSeconds });
  // Upload analysis goes straight from the backend to the Redis queue, so the AI service API being down is only a warning.
  if (services.aiService.status !== 'ok') issues.push({ level: 'warning', code: 'AI_SERVICE_UNREACHABLE' });
  return { level: issues.some(issue => issue.level === 'critical') ? 'critical' : issues.length ? 'warning' : 'ok', issues };
}

async function aiServiceStatus(url, fetchImpl, ms) {
  const controller = new AbortController();
  const started = Date.now();
  try {
    const response = await withTimeout(fetchImpl(`${String(url).replace(/\/+$/, '')}/health`, { signal: controller.signal }), ms);
    const body = await response.json().catch(() => null);
    return response.ok && body?.status === 'ok' ? { status: 'ok', latencyMs: Date.now() - started } : { status: 'error' };
  } catch {
    controller.abort();
    return { status: 'error' };
  }
}

async function heartbeatRecords(redis) {
  const keys = [];
  for await (const found of redis.scanIterator({ MATCH: `${HEARTBEAT_PREFIX}*`, COUNT: 100 })) keys.push(...[].concat(found));
  return keys.length ? (await redis.mGet(keys)).filter(Boolean) : [];
}

async function readQueue(redis, ms) {
  // node-redis would otherwise hold commands in its offline queue while Redis is down.
  if (!redis || redis.isReady === false) return null;
  try {
    return await withTimeout((async () => {
      const waiting = Number(await redis.lLen(QUEUE_KEY)) || 0;
      const items = waiting > 0 ? await redis.lRange(QUEUE_KEY, -QUEUE_SAMPLE, -1) : [];
      return { waiting, items, heartbeats: await heartbeatRecords(redis) };
    })(), ms);
  } catch {
    return null;
  }
}

// Only whether an AI worker is online, for the public health check that every signed-in user's sidebar reads:
// no counts, times or job types.
async function workerLiveness(redis, { timeoutMs = CHECK_TIMEOUT_MS, now = () => Date.now() } = {}) {
  if (!redis || redis.isReady === false) return 'unknown';
  try {
    const { status } = workerStatus(await withTimeout(heartbeatRecords(redis), timeoutMs), now());
    if (status === 'busy' || status === 'idle') return 'online';
    return status === 'starting' ? 'starting' : 'offline';
  } catch {
    return 'unknown';
  }
}

async function collect({ db, redis, storage, bucket, aiServiceUrl, fetchImpl = fetch, now = () => Date.now(), timeoutMs = CHECK_TIMEOUT_MS }) {
  const [database, storageCheck, aiService, queueState] = await Promise.all([
    probe(() => db.sequelize.authenticate(), timeoutMs),
    probe(async () => { if (!(await storage.bucketExists(bucket))) throw new Error('Bucket missing'); }, timeoutMs),
    aiServiceStatus(aiServiceUrl, fetchImpl, timeoutMs),
    readQueue(redis, timeoutMs)
  ]);
  const at = now();
  const queue = queueState ? queueStatus(queueState.waiting, queueState.items, at)
    : { status: 'unavailable', waiting: null, oldestQueuedAt: null, oldestWaitSeconds: null };
  const worker = queueState ? workerStatus(queueState.heartbeats, at)
    : { status: 'unknown', online: 0, workers: [], lastHeartbeatAt: null, heartbeatAgeSeconds: null };
  const services = { database, redis: { status: queueState ? 'ok' : 'error' }, storage: storageCheck, aiService };
  return { checkedAt: new Date(at).toISOString(), thresholds: THRESHOLDS, services, aiWorker: worker, queue, summary: summarize({ services, worker, queue }) };
}

module.exports = { THRESHOLDS, HEARTBEAT_PREFIX, workerStatus, workerLiveness, queueStatus, summarize, collect };
