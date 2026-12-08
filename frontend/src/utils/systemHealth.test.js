import { formatDuration, issueMessage, keyFacts, queueSummary, workerSummary } from './systemHealth';

test('durations read naturally from seconds to days', () => {
  expect(formatDuration(42)).toBe('42 s');
  expect(formatDuration(38 * 60)).toBe('38 min');
  expect(formatDuration(10 * 3600)).toBe('10 h');
  expect(formatDuration(3600 + 5 * 60)).toBe('1 h 5 min');
  expect(formatDuration(3 * 86400)).toBe('3 days');
  expect(formatDuration(null)).toBe('an unknown time');
});

test('the key facts name the waiting jobs and the worker heartbeat', () => {
  const health = { queue: { status: 'ok', waiting: 12, oldestWaitSeconds: 38 * 60 }, aiWorker: { status: 'offline', heartbeatAgeSeconds: 10 * 3600 } };
  expect(keyFacts(health)).toBe('12 jobs waiting, oldest 38 min · AI worker: heartbeat expired 10 h ago');
});

test('queue and worker summaries cover empty, unavailable, busy and never-reported states', () => {
  expect(queueSummary({ status: 'ok', waiting: 0 })).toBe('no jobs waiting');
  expect(queueSummary({ status: 'unavailable' })).toBe('queue unavailable');
  expect(workerSummary({ status: 'busy', workers: [{ job: { jobType: 'video_visual_tags', runningSeconds: 180 } }] })).toBe('processing a video for 3 min');
  expect(workerSummary({ status: 'never' })).toBe('no heartbeat received');
});

test('an offline worker explains why uploads stay at Generating AI results', () => {
  const health = { aiWorker: { status: 'offline', heartbeatAgeSeconds: 600 } };
  expect(issueMessage({ code: 'WORKER_OFFLINE' }, health)).toMatch(/expired 10 min ago.*Generating AI results/);
  expect(issueMessage({ code: 'AI_SERVICE_UNREACHABLE' }, health)).toMatch(/uploads are not affected/);
});
