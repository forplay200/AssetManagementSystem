// Wording for the System Health page. The server reports codes, counts and seconds; these helpers turn them into sentences.
const JOB_LABELS = { auto_tag: 'a file', video_visual_tags: 'a video', pdf_analysis: 'a PDF', psd_analysis: 'a PSD file' };

export function formatDuration(seconds) {
  if (seconds == null || !Number.isFinite(seconds)) return 'an unknown time';
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `${total} s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
}

export const jobLabel = jobType => JOB_LABELS[jobType] || 'a job';
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

export function queueSummary(queue) {
  if (!queue || queue.status !== 'ok') return 'queue unavailable';
  if (!queue.waiting) return 'no jobs waiting';
  return `${plural(queue.waiting, 'job')} waiting${queue.oldestWaitSeconds != null ? `, oldest ${formatDuration(queue.oldestWaitSeconds)}` : ''}`;
}

export function workerSummary(worker) {
  switch (worker?.status) {
    case 'busy': {
      const job = worker.workers?.find(item => item.job)?.job;
      return job ? `processing ${jobLabel(job.jobType)} for ${formatDuration(job.runningSeconds)}` : 'processing a job';
    }
    case 'idle': return 'online, waiting for jobs';
    case 'starting': return 'starting, loading AI models';
    case 'offline': return `heartbeat expired ${formatDuration(worker.heartbeatAgeSeconds)} ago`;
    case 'never': return 'no heartbeat received';
    default: return 'status unknown';
  }
}

// One line with the numbers an administrator needs first, e.g. "12 jobs waiting, oldest 38 min · AI worker: heartbeat expired 10 h ago".
export function keyFacts(health) {
  const text = `${queueSummary(health.queue)} · AI worker: ${workerSummary(health.aiWorker)}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const LEVEL_TITLES = { ok: 'Everything is working', warning: 'Needs attention', critical: 'Action needed' };

export function issueMessage(issue, health) {
  switch (issue.code) {
    case 'DATABASE_UNAVAILABLE': return 'The database is not responding. Sign-in, uploads and most pages will fail.';
    case 'QUEUE_UNAVAILABLE': return 'The job queue (Redis) is not responding. New uploads cannot be queued for AI analysis, and the worker’s status cannot be read.';
    case 'STORAGE_UNAVAILABLE': return 'File storage is not responding. Uploads, previews and downloads will fail.';
    case 'WORKER_OFFLINE': return health.aiWorker?.status === 'never'
      ? 'No AI worker has reported in. Uploads will stay at “Generating AI results…” until the worker is started.'
      : `The AI worker’s heartbeat expired ${formatDuration(health.aiWorker?.heartbeatAgeSeconds)} ago. Uploads will stay at “Generating AI results…” until the worker is restarted.`;
    case 'WORKER_STARTING': return 'The AI worker is starting and loading its models. Waiting jobs will begin shortly.';
    case 'JOB_RUNNING_LONG': return `The AI worker has been processing ${jobLabel(issue.jobType)} for ${formatDuration(issue.runningSeconds)}. Jobs behind it are waiting.`;
    case 'QUEUE_WAITING_LONG': return `The oldest job has waited ${formatDuration(issue.waitSeconds)} for AI analysis.`;
    case 'AI_SERVICE_UNREACHABLE': return 'The AI service API is not responding. Upload analysis does not use it, so uploads are not affected.';
    default: return 'An unrecognised problem was reported.';
  }
}
