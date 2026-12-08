import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Cpu, Inbox, LoaderCircle, RefreshCw, Server, XCircle } from 'lucide-react';
import PageHeader from '../components/common/PageHeader';
import { getApiError } from '../services/api';
import { systemHealthService } from '../services/systemHealthService';
import { formatDateTime } from '../utils/formatters';
import { LEVEL_TITLES, formatDuration, issueMessage, jobLabel, keyFacts } from '../utils/systemHealth';

const REFRESH_MS = 30000;
const LEVEL_STYLES = {
  ok: { box: 'border-emerald-400/20 bg-emerald-400/[0.06]', title: 'text-emerald-200', icon: CheckCircle2 },
  warning: { box: 'border-amber-400/20 bg-amber-400/[0.07]', title: 'text-amber-200', icon: AlertTriangle },
  critical: { box: 'border-red-400/25 bg-red-400/[0.08]', title: 'text-red-200', icon: XCircle },
};
const WORKER_LABELS = { busy: 'Busy', idle: 'Online', starting: 'Starting', offline: 'Offline', never: 'Never reported', unknown: 'Unknown' };
const WORKER_TONES = { busy: 'ok', idle: 'ok', starting: 'warning', offline: 'critical', never: 'critical', unknown: 'critical' };
const SERVICES = [['database', 'Database'], ['redis', 'Job queue (Redis)'], ['storage', 'File storage'], ['aiService', 'AI service API']];
const TONE_CLASSES = {
  ok: 'border-emerald-400/20 bg-emerald-400/[0.08] text-emerald-300',
  warning: 'border-amber-400/20 bg-amber-400/[0.08] text-amber-300',
  critical: 'border-red-400/20 bg-red-400/[0.08] text-red-300',
};

export default function SystemHealthPage() {
  const [state, setState] = useState({ loading: true, health: null, error: '' });
  const sequence = useRef(0);

  const load = useCallback(async () => {
    const request = ++sequence.current;
    setState(current => ({ ...current, loading: true }));
    try {
      const health = await systemHealthService.get();
      if (request === sequence.current) setState({ loading: false, health, error: '' });
    } catch (error) {
      if (request === sequence.current) setState(current => ({ loading: false, health: current.health, error: getApiError(error, 'System health could not be checked.') }));
    }
  }, []);

  useEffect(() => {
    const requests = sequence;
    load();
    // Refresh while the page is visible, so an open page notices a worker that stops.
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') load(); }, REFRESH_MS);
    return () => { window.clearInterval(timer); requests.current++; };
  }, [load]);

  const { health } = state;
  return <>
    <PageHeader eyebrow="System administration" title="System Health" description="Whether uploads are being analysed, and whether the services behind them answer. Workspace content is never shown here." />
    {state.error && <div className="mb-5 flex items-center justify-between gap-3 rounded border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-200" role="alert"><span>{state.error}{health ? ' Showing the last successful check.' : ''}</span><button type="button" onClick={load} className="flex shrink-0 items-center gap-2"><RefreshCw size={14} /> Retry</button></div>}
    {health ? <>
      <Summary health={health} loading={state.loading} onRefresh={load} />
      <div className="mt-5 grid gap-5 lg:grid-cols-3">
        <WorkerCard worker={health.aiWorker} staleSeconds={health.thresholds?.heartbeatStaleSeconds} />
        <QueueCard queue={health.queue} warnAfter={health.thresholds?.queueWaitWarningSeconds} />
        <ServicesCard services={health.services} />
      </div>
    </> : state.loading && <div className="grid min-h-[40vh] place-items-center"><LoaderCircle className="animate-spin text-aether-primary" aria-label="Checking system health" /></div>}
  </>;
}

function Summary({ health, loading, onRefresh }) {
  const level = LEVEL_STYLES[health.summary?.level] ? health.summary.level : 'critical';
  const style = LEVEL_STYLES[level];
  const Icon = style.icon;
  const issues = health.summary?.issues || [];
  return <section className={`rounded-lg border p-5 ${style.box}`} aria-labelledby="health-summary-title" aria-live="polite">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 id="health-summary-title" className={`flex items-center gap-2 font-display text-lg font-semibold ${style.title}`}><Icon size={18} aria-hidden="true" /> {LEVEL_TITLES[level]}</h2>
        <p className="mt-2 text-sm text-zinc-200">{keyFacts(health)}</p>
      </div>
      <button type="button" className="secondary-button h-9 px-3 text-xs" onClick={onRefresh} disabled={loading}>{loading ? <LoaderCircle size={14} className="animate-spin" /> : <RefreshCw size={14} />} Refresh</button>
    </div>
    {issues.length > 0 && <ul className="mt-4 list-disc space-y-1.5 pl-5 text-sm leading-6 text-zinc-300">{issues.map(issue => <li key={issue.code}>{issueMessage(issue, health)}</li>)}</ul>}
    <p className="mt-4 font-mono text-xs uppercase tracking-wide text-zinc-400">Checked {formatDateTime(health.checkedAt)} · refreshes every 30 s</p>
  </section>;
}

function StatusChip({ tone, children }) {
  return <span className={`inline-flex shrink-0 rounded-full border px-2.5 py-1 font-mono text-xs uppercase tracking-wide ${TONE_CLASSES[tone] || TONE_CLASSES.critical}`}>{children}</span>;
}

function Card({ icon: Icon, title, status, tone, note, children }) {
  return <section className="panel flex flex-col p-5">
    <div className="flex items-center justify-between gap-3"><h3 className="flex items-center gap-2 font-display text-sm font-semibold text-zinc-100"><Icon size={15} className="text-aether-secondary" aria-hidden="true" /> {title}</h3><StatusChip tone={tone}>{status}</StatusChip></div>
    <dl className="mt-4 space-y-3 text-sm">{children}</dl>
    {note && <p className="mt-4 text-xs leading-5 text-zinc-400">{note}</p>}
  </section>;
}

function Row({ label, children }) {
  return <div className="flex items-baseline justify-between gap-4"><dt className="text-zinc-400">{label}</dt><dd className="text-right text-zinc-200 [overflow-wrap:anywhere]">{children}</dd></div>;
}

function WorkerCard({ worker, staleSeconds = 60 }) {
  const status = WORKER_LABELS[worker?.status] ? worker.status : 'unknown';
  const job = worker?.workers?.find(item => item.job)?.job;
  const work = status === 'busy' && job ? `Processing ${jobLabel(job.jobType)} for ${formatDuration(job.runningSeconds)}`
    : status === 'idle' ? 'Waiting for jobs' : status === 'starting' ? 'Loading AI models' : '—';
  return <Card icon={Cpu} title="AI worker" status={WORKER_LABELS[status]} tone={WORKER_TONES[status]} note={`The worker reports every 15 s and counts as offline after ${staleSeconds} s without a report.`}>
    <Row label="Last heartbeat">{worker?.lastHeartbeatAt ? `${formatDuration(worker.heartbeatAgeSeconds)} ago` : 'None'}</Row>
    <Row label="Current work">{work}</Row>
    {worker?.online > 1 && <Row label="Workers online">{worker.online}</Row>}
  </Card>;
}

function QueueCard({ queue, warnAfter = 600 }) {
  const available = queue?.status === 'ok';
  const tone = !available ? 'critical' : queue.oldestWaitSeconds >= warnAfter ? 'warning' : 'ok';
  const status = !available ? 'Unavailable' : queue.waiting ? `${queue.waiting} waiting` : 'Empty';
  return <Card icon={Inbox} title="AI queue" status={status} tone={tone} note="Uploads waiting for AI analysis. Only counts and times are shown here.">
    <Row label="Jobs waiting">{available ? queue.waiting : '—'}</Row>
    <Row label="Oldest wait">{available && queue.waiting ? (queue.oldestWaitSeconds != null ? formatDuration(queue.oldestWaitSeconds) : 'Unknown') : '—'}</Row>
  </Card>;
}

function ServicesCard({ services }) {
  const failing = SERVICES.filter(([key]) => services?.[key]?.status !== 'ok').map(([key]) => key);
  // Only the AI service API failing does not affect uploads, so it is a warning rather than critical.
  const tone = !failing.length ? 'ok' : failing.length === 1 && failing[0] === 'aiService' ? 'warning' : 'critical';
  return <Card icon={Server} title="Core services" status={failing.length ? `${failing.length} not responding` : 'All responding'} tone={tone} note="Each check gives up after 3 s.">
    {SERVICES.map(([key, label]) => {
      const ok = services?.[key]?.status === 'ok';
      const latency = key === 'aiService' && ok && services.aiService.latencyMs != null ? ` · ${services.aiService.latencyMs} ms` : '';
      return <Row key={key} label={label}><span className={ok ? 'text-emerald-300' : 'text-red-300'}>{ok ? 'Responding' : 'Not responding'}</span>{latency && <span className="font-mono text-xs text-zinc-400">{latency}</span>}</Row>;
    })}
  </Card>;
}
