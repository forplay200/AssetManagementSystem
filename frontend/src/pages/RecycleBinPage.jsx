import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Eye, Info, LoaderCircle, RotateCcw, Search, Trash2, X } from 'lucide-react';
import PageHeader from '../components/common/PageHeader';
import Dialog from '../components/common/Dialog';
import AssetPreview, { previewKind } from '../components/assets/AssetPreview';
import AssetTypeIcon from '../components/assets/AssetTypeIcon';
import { supportsImageThumbnail } from '../components/assets/AssetThumbnail';
import { useAuth } from '../context/AuthContext';
import { WORKSPACE_ROLES } from '../auth/roles';
import { recycleBinService } from '../services/recycleBinService';
import { assetService } from '../services/assetService';
import { getApiError } from '../services/api';
import { formatBytes, formatDateTime } from '../utils/formatters';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const shortDate = value => new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' }).format(new Date(value));
function relativeTime(value, now = Date.now()) {
  const seconds = Math.round((new Date(value) - now) / 1000);
  const format = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  if (Math.abs(seconds) < 60) return 'just now';
  if (Math.abs(seconds) < 3600) return format.format(Math.round(seconds / 60), 'minute');
  if (Math.abs(seconds) < 86400) return format.format(Math.round(seconds / 3600), 'hour');
  return format.format(Math.round(seconds / 86400), 'day');
}

const TONES = {
  calm: 'bg-white/[0.05] text-zinc-300',
  soon: 'bg-amber-400/10 text-amber-200',
  urgent: 'bg-red-400/10 text-red-200',
  paused: 'bg-blue-400/10 text-blue-200'
};
// What happens next to a deleted asset, coloured by how soon it will be gone for good.
export function deadline(cycle, now = Date.now(), permanentDeletionEnabled = true) {
  if (cycle.cleanup?.status === 'failed') return { tone: 'urgent', label: 'Permanent deletion failed · retrying', title: `Next attempt ${formatDateTime(cycle.cleanup.nextAttemptAt)}.` };
  if (cycle.status === 'purging') return { tone: 'urgent', label: 'Permanently deleting…', title: 'Recovery is no longer available.' };
  if (cycle.holdReason) return { tone: 'paused', label: 'Paused · uploader can’t be reached', title: 'A new 7-day period starts when the uploader can access the workspace again.' };
  const left = new Date(cycle.purgeAfter) - now;
  const title = permanentDeletionEnabled
    ? `Deleted permanently on ${formatDateTime(cycle.purgeAfter)}.`
    : `Recovery ends on ${formatDateTime(cycle.purgeAfter)}.`;
  if (left <= 0) return { tone: 'urgent', label: 'Recovery period ended', title: permanentDeletionEnabled ? 'Waiting for the scheduled permanent deletion.' : 'Permanent deletion is paused. The files are still retained.' };
  if (left < DAY) {
    const action = permanentDeletionEnabled ? 'Deleted permanently' : 'Recovery ends';
    return { tone: 'urgent', label: `${action} in ${plural(Math.max(1, Math.ceil(left / HOUR)), 'hour')}`, title };
  }
  const days = Math.floor(left / DAY);
  return { tone: days <= 2 ? 'soon' : 'calm', label: `${plural(days, 'day')} left · ${shortDate(cycle.purgeAfter)}`, title };
}

function whoDeleted(cycle, me) {
  const name = (id, fallback) => (Number(id) === Number(me) ? 'you' : fallback);
  if (Number(cycle.uploaderId) === Number(cycle.deletedBy)) {
    return Number(cycle.deletedBy) === Number(me) ? 'Deleted by you (uploader)' : `Deleted by its uploader ${cycle.uploaderName}`;
  }
  return `Uploaded by ${name(cycle.uploaderId, cycle.uploaderName)} · deleted by ${name(cycle.deletedBy, cycle.deletedByName)}`;
}

function fileFacts(preview, name) {
  if (!preview) return '';
  const extension = /\.([a-z0-9]{1,8})$/i.exec(preview.originalname || name || '')?.[1]?.toUpperCase();
  return [extension, Number.isFinite(Number(preview.size)) ? formatBytes(preview.size) : ''].filter(Boolean).join(' · ');
}

function DeletedThumbnail({ cycle }) {
  const preview = cycle.preview;
  const image = Boolean(preview && supportsImageThumbnail(preview.mimetype));
  const box = useRef(null);
  const [visible, setVisible] = useState(false);
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!image) return undefined;
    if (!('IntersectionObserver' in window)) { setVisible(true); return undefined; }
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setVisible(true); observer.disconnect(); } }, { rootMargin: '160px' });
    if (box.current) observer.observe(box.current);
    return () => observer.disconnect();
  }, [image]);
  useEffect(() => {
    if (!image || !visible) return undefined;
    const controller = new AbortController(); let objectUrl = '';
    assetService.getPreview(cycle.assetId, controller.signal, { recycleCycleId: cycle.id })
      .then(blob => { objectUrl = URL.createObjectURL(blob); setUrl(objectUrl); }).catch(() => {});
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [cycle.assetId, cycle.id, image, visible]);
  return <div ref={box} className={`grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-md border border-white/10 text-zinc-400 ${url ? 'asset-thumbnail-checkerboard' : 'bg-zinc-950'}`}>
    {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : <AssetTypeIcon asset={preview || { originalname: cycle.targetName }} size={18} />}
  </div>;
}

// One Restore action. When the uploader restores an asset someone else deleted, objecting is an option
// inside the confirmation (on by default), with an optional reason for the person who deleted it.
function RestoreDialog({ cycle, onClose, onRestored }) {
  const id = useId();
  const mustObject = cycle.canObject && !cycle.canRestore;
  const [objection, setObjection] = useState(Boolean(cycle.canObject));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const byOther = Number(cycle.uploaderId) !== Number(cycle.deletedBy);
  const submit = async event => {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError('');
    try {
      const objecting = Boolean(cycle.canObject && (objection || mustObject));
      await recycleBinService.restore(cycle.assetId, cycle.id, objecting, objecting && reason.trim() ? reason.trim() : undefined);
      onRestored(cycle);
    } catch (e) { setError(getApiError(e)); setBusy(false); }
  };
  return <Dialog open title={`Restore ${cycle.targetName}?`} busy={busy} onClose={onClose}
    description="It goes back to the library with its file versions, and the scheduled permanent deletion is cancelled.">
    <form onSubmit={submit} className="space-y-4">
      {byOther && <div className="rounded border border-white/10 bg-black/20 p-3 text-sm text-zinc-300">
        <p>{cycle.deletedByName} deleted it {relativeTime(cycle.deletedAt)}.</p>
        {cycle.reason && <p className="mt-1 whitespace-pre-wrap break-words text-zinc-400">“{cycle.reason}”</p>}
      </div>}
      {cycle.canObject && (mustObject
        ? <p className="text-sm text-zinc-300">This is recorded as an objection to {cycle.deletedByName}’s deletion. They are notified, and it appears in the audit log.</p>
        : <label className="flex items-start gap-3 text-sm text-zinc-200">
          <input type="checkbox" className="mt-1 h-4 w-4 accent-violet-500" checked={objection} disabled={busy} onChange={event => setObjection(event.target.checked)} />
          <span>Tell {cycle.deletedByName} I disagree with this deletion<span className="mt-0.5 block text-xs text-zinc-400">Recorded as an objection in the audit log and in their notification.</span></span>
        </label>)}
      {cycle.canObject && (objection || mustObject) && <label className="block text-sm text-zinc-300" htmlFor={`${id}-reason`}>Why should it stay? <span className="text-zinc-500">(optional)</span>
        <textarea id={`${id}-reason`} className="input mt-2 min-h-20 w-full py-2" maxLength={1000} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} />
      </label>}
      {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="secondary-button" data-autofocus disabled={busy} onClick={onClose}>Cancel</button>
        <button className="primary-button" disabled={busy}>{busy && <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />}{busy ? 'Restoring…' : 'Restore'}</button>
      </div>
    </form>
  </Dialog>;
}

function PurgeDialog({ cycle, onClose, onRequested }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await recycleBinService.purge(cycle.assetId, cycle.id);
      onRequested(cycle);
    } catch (e) {
      setError(getApiError(e));
      setBusy(false);
    }
  };
  return <Dialog open title={`Permanently delete ${cycle.targetName}?`} busy={busy} onClose={onClose}
    description="Permanent deletion removes this asset and all its file versions. After you confirm, you can’t restore them."
    footer={<>
      <button type="button" className="secondary-button" data-autofocus disabled={busy} onClick={onClose}>Cancel</button>
      <button type="button" className="danger-button" disabled={busy} onClick={submit}>{busy ? 'Requesting deletion…' : 'Delete permanently'}</button>
    </>}>
    {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
  </Dialog>;
}

function HowDeletionWorks({ permanentDeletionEnabled }) {
  return <details className="-mt-3 mb-5 max-w-2xl text-sm text-zinc-400">
    <summary className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 text-violet-300 hover:text-violet-200"><Info size={14} aria-hidden="true" />How deletion works</summary>
    <ul className="mt-2 list-disc space-y-1 pl-5">
      <li>Assets and their file versions are normally recoverable for 7 days. {permanentDeletionEnabled
        ? 'After that, the system permanently deletes them.'
        : 'When this period ends, Restore becomes unavailable. Permanent deletion is currently paused, so the files stay in storage.'}</li>
      <li>{permanentDeletionEnabled ? 'If you uploaded the asset, you can choose ' : 'When permanent deletion is enabled, the uploader can choose '}<strong>Delete permanently</strong> here before the 7 days end. The audit log records your confirmation, and recovery ends.</li>
      <li>Deleting another member’s asset requires a reason. The uploader is notified and can restore the asset by objecting. The audit log records the objection.</li>
      <li>If the uploader can’t access the workspace, permanent deletion is paused. A new 7-day period starts when they can again.</li>
      <li>Everyone in the workspace can see and preview deleted assets. Owners can restore any of them, and Managers can restore their own uploads.</li>
    </ul>
  </details>;
}

const SCOPES = [['all', 'Everyone’s deletions'], ['deleted-by-me', 'Deleted by me'], ['my-uploads', 'My uploads']];
const SORTS = [['soonest', 'Soonest deleted first'], ['newest', 'Most recently deleted'], ['name', 'Name (A–Z)']];
const DEFAULTS = { filter: 'all', sort: 'soonest' };
const TEXT_DELAY = 350;

// Restores several assets one after another with the ordinary restore action (no objection).
function BulkRestoreDialog({ cycles, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const objectable = cycles.some(cycle => cycle.canObject);
  const run = async () => {
    setBusy(true);
    const failed = [];
    for (const cycle of cycles) {
      try { await recycleBinService.restore(cycle.assetId, cycle.id, false); }
      catch (e) { failed.push({ name: cycle.targetName, message: getApiError(e) }); }
    }
    onDone({ count: cycles.length - failed.length, failed });
  };
  return <Dialog open title={`Restore ${plural(cycles.length, 'asset')}?`} busy={busy} onClose={onClose}
    description="They go back to the library with their file versions, and their scheduled permanent deletion is cancelled."
    footer={<><button type="button" className="secondary-button" data-autofocus disabled={busy} onClick={onClose}>Cancel</button><button type="button" className="primary-button" disabled={busy} onClick={run}>{busy && <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />}{busy ? 'Restoring…' : `Restore ${plural(cycles.length, 'asset')}`}</button></>}>
    <ul className="max-h-48 space-y-1 overflow-y-auto rounded border border-white/10 bg-black/20 p-3 text-sm text-zinc-200">
      {cycles.map(cycle => <li key={cycle.id} className="break-words">{cycle.targetName}</li>)}
    </ul>
    {objectable && <p className="mt-3 text-xs text-zinc-400">Objections are not recorded when restoring several assets at once. To tell the person who deleted one that you disagree, restore it on its own.</p>}
  </Dialog>;
}

// Asks the uploader to confirm before permanently deleting several assets, then requests each deletion in turn.
function BulkPurgeDialog({ cycles, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const run = async () => {
    setBusy(true);
    const requested = [];
    const failed = [];
    for (const cycle of cycles) {
      try { await recycleBinService.purge(cycle.assetId, cycle.id); requested.push(cycle); }
      catch (e) { failed.push({ name: cycle.targetName, message: getApiError(e) }); }
    }
    onDone({ requested, failed });
  };
  return <Dialog open title={`Permanently delete ${plural(cycles.length, 'asset')}?`} busy={busy} onClose={onClose}
    description="Permanent deletion removes these assets and all their file versions. After you confirm, you can’t restore them."
    footer={<><button type="button" className="secondary-button" data-autofocus disabled={busy} onClick={onClose}>Cancel</button><button type="button" className="danger-button" disabled={busy || !understood} onClick={run}>{busy && <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />}{busy ? 'Requesting deletion…' : `Delete ${plural(cycles.length, 'asset')} permanently`}</button></>}>
    <ul className="max-h-48 space-y-1 overflow-y-auto rounded border border-white/10 bg-black/20 p-3 text-sm text-zinc-200">
      {cycles.map(cycle => <li key={cycle.id} className="break-words">{cycle.targetName}</li>)}
    </ul>
    <label className="mt-3 flex items-start gap-3 text-sm text-zinc-200">
      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-red-500" checked={understood} disabled={busy} onChange={event => setUnderstood(event.target.checked)} />
      <span>I understand these assets can’t be restored</span>
    </label>
  </Dialog>;
}

export default function RecycleBinPage() {
  const { user } = useAuth();
  const role = user?.teamRole || user?.role;
  const roleNote = role === WORKSPACE_ROLES.OWNER ? 'You can restore any of them.' : role === WORKSPACE_ROLES.MANAGER ? 'You can restore the ones you uploaded.' : 'You can view them, and object if one of your own uploads was deleted.';
  const [params, setParams] = useSearchParams();
  // A notification links to one deletion (?cycle=). It is highlighted inside the full list rather than shown alone.
  const cycleId = params.get('cycle') || undefined;
  // Search, filter and sort live in the address bar, so a refresh or Back keeps them.
  const query = (params.get('q') || '').slice(0, 200);
  const scopes = role === WORKSPACE_ROLES.COLLABORATOR ? SCOPES.filter(([value]) => value !== 'deleted-by-me') : SCOPES;
  const scope = scopes.some(([value]) => value === params.get('filter')) ? params.get('filter') : DEFAULTS.filter;
  const sort = SORTS.some(([value]) => value === params.get('sort')) ? params.get('sort') : DEFAULTS.sort;
  const filtered = Boolean(query) || scope !== DEFAULTS.filter;
  const [text, setText] = useState(query);
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ cycles: [], total: 0, pageSize: 30 });
  const [linked, setLinked] = useState(undefined); // undefined: no link; null: link already resolved; object: the linked deletion
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [restored, setRestored] = useState(null);
  const [restoring, setRestoring] = useState(null);
  const [purging, setPurging] = useState(null);
  const [purges, setPurges] = useState({}); // cycle id -> { name, done, failing } for permanent deletions requested on this page
  const [purgeFailed, setPurgeFailed] = useState([]);
  const [bulkPurge, setBulkPurge] = useState(null);
  const [previewCycle, setPreviewCycle] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [bulk, setBulk] = useState(null);
  const sequence = useRef(0);
  const scrolledTo = useRef(null);

  const updateParams = useCallback(changes => setParams(current => {
    const next = new URLSearchParams(current);
    for (const [key, value] of Object.entries(changes)) { if (!value || value === DEFAULTS[key]) next.delete(key); else next.set(key, value); }
    return next;
  }, { replace: true }), [setParams]);
  useEffect(() => { setText(current => (current.trim() === query ? current : query)); }, [query]);
  useEffect(() => {
    const timer = setTimeout(() => { if (text.trim() !== query) updateParams({ q: text.trim() }); }, TEXT_DELAY);
    return () => clearTimeout(timer);
  }, [text, query, updateParams]);
  useEffect(() => { setPage(1); }, [cycleId, query, scope, sort]);

  const load = useCallback(async ({ quiet = false } = {}) => {
    const request = ++sequence.current;
    if (!quiet) { setLoading(true); setError(''); }
    try {
      const [result, link] = await Promise.all([
        recycleBinService.list({ page, ...(query && { q: query }), ...(scope !== DEFAULTS.filter && { scope }), ...(sort !== DEFAULTS.sort && { sort }) }),
        cycleId ? recycleBinService.list({ cycleId }).catch(() => ({ cycles: [] })) : null
      ]);
      if (sequence.current !== request) return;
      setData(result); setLinked(cycleId ? link.cycles[0] || null : undefined);
      // Keep the selection across refreshes; only drop deletions that are no longer listed.
      const listed = new Set([...result.cycles, ...(link?.cycles || [])].map(item => item.id));
      setSelected(current => { const next = new Set([...current].filter(id => listed.has(id))); return next.size === current.size ? current : next; });
    } catch (e) { if (sequence.current === request && !quiet) setError(getApiError(e)); }
    finally { if (sequence.current === request) setLoading(false); }
  }, [page, cycleId, query, scope, sort]);
  useEffect(() => { const requests = sequence; load(); return () => { requests.current++; }; }, [load]);
  useEffect(() => {
    if (!linked || scrolledTo.current === linked.id) return;
    scrolledTo.current = linked.id;
    document.getElementById(`deleted-${linked.id}`)?.scrollIntoView?.({ block: 'center' });
  }, [linked]);
  const clearLink = () => updateParams({ cycle: '' });
  const clearFilters = () => { setText(''); updateParams({ q: '', filter: '' }); };
  const finishRestore = cycle => {
    setRestoring(null); setPreviewCycle(null); setRestored({ assetId: cycle.assetId, name: cycle.targetName });
    window.dispatchEvent(new Event('aether:notifications-changed'));
    if (cycle.id === cycleId) clearLink(); else load();
  };
  const finishBulk = outcome => {
    setBulk(null); setRestored(outcome);
    window.dispatchEvent(new Event('aether:notifications-changed'));
    if (cycleId && bulk?.some(cycle => cycle.id === cycleId)) clearLink(); else load();
  };
  const startRestore = cycle => { setRestored(null); setPreviewCycle(null); setRestoring(cycle); };
  const startPurge = cycle => { setPurgeFailed([]); setPreviewCycle(null); setPurging(cycle); };
  const trackPurges = requested => setPurges(current => ({ ...Object.fromEntries(Object.entries(current).filter(([, item]) => !item.done)), ...Object.fromEntries(requested.map(item => [item.id, { name: item.targetName, done: false, failing: false }])) }));
  const finishPurge = cycle => {
    setPurging(null);
    trackPurges([cycle]);
    if (cycle.id === cycleId) clearLink(); else load();
  };
  const finishBulkPurge = ({ requested, failed }) => {
    const linkedPurged = cycleId && requested.some(item => item.id === cycleId);
    setBulkPurge(null); setPurgeFailed(failed);
    trackPurges(requested);
    if (linkedPurged) clearLink(); else load();
  };
  const now = Date.now();
  // The linked deletion stays visible even when it falls on another page or outside the filters.
  const cycles = linked && !data.cycles.some(cycle => cycle.id === linked.id) ? [linked, ...data.cycles] : data.cycles;
  const hasPendingPurge = cycles.some(cycle => cycle.status === 'purging');
  useEffect(() => {
    if (loading || error || !hasPendingPurge) return undefined;
    const timer = setInterval(() => load({ quiet: true }), 5000);
    return () => clearInterval(timer);
  }, [loading, error, hasPendingPurge, load]);
  // Follow each permanent deletion requested here until the server has finished it, then say so.
  const pendingPurgeIds = Object.entries(purges).filter(([, item]) => !item.done).map(([id]) => id).join(',');
  useEffect(() => {
    if (!pendingPurgeIds) return undefined;
    let cancelled = false;
    const check = async () => {
      const results = await Promise.all(pendingPurgeIds.split(',').map(id => recycleBinService.list({ cycleId: id }).then(found => [id, found.cycles[0] || null]).catch(() => [id, undefined])));
      if (cancelled) return;
      const finishedIds = results.filter(([, found]) => found === null).map(([id]) => id);
      setPurges(current => {
        const next = { ...current };
        for (const [id, found] of results) {
          if (!next[id]) continue;
          if (found === null) next[id] = { ...next[id], done: true };
          else if (found) next[id] = { ...next[id], failing: found.cleanup?.status === 'failed' };
        }
        return next;
      });
      if (finishedIds.length) load({ quiet: true });
    };
    const first = setTimeout(check, 1000);
    const timer = setInterval(check, 3000);
    return () => { cancelled = true; clearTimeout(first); clearInterval(timer); };
  }, [pendingPurgeIds, load]);
  const deletingPurges = Object.values(purges).filter(item => !item.done);
  const deletedPurges = Object.values(purges).filter(item => item.done);
  useEffect(() => {
    if (!deletedPurges.length || deletingPurges.length) return undefined;
    const timer = setTimeout(() => setPurges({}), 6000);
    return () => clearTimeout(timer);
  }, [deletedPurges.length, deletingPurges.length]);
  const pages = Math.max(1, Math.ceil((data.total || 0) / (data.pageSize || 30)));
  // Bulk restore uses the ordinary restore right only (an objection needs its own confirmation).
  const restorable = cycles.filter(cycle => cycle.canRestore && cycle.status === 'trashed');
  const purgeable = cycles.filter(cycle => cycle.canPurge && cycle.status === 'trashed');
  const selectable = cycles.filter(cycle => restorable.includes(cycle) || purgeable.includes(cycle));
  const selectedRestorable = restorable.filter(cycle => selected.has(cycle.id));
  const selectedPurgeable = purgeable.filter(cycle => selected.has(cycle.id));
  const selectedCount = selectable.filter(cycle => selected.has(cycle.id)).length;
  const allSelected = selectable.length > 0 && selectable.every(cycle => selected.has(cycle.id));
  const toggle = id => setSelected(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const showToolbar = filtered || data.total > 0 || cycles.length > 0;

  return <><PageHeader eyebrow="Workspace" title="Recycle bin"
    description={`Deleted assets are normally recoverable for 7 days. ${roleNote}`}
    actions={<button className="secondary-button" onClick={load} disabled={loading}>Refresh</button>} />
    <HowDeletionWorks permanentDeletionEnabled={data.permanentDeletionEnabled} />
    {deletingPurges.length > 0 && <div role="status" className="mb-4 flex items-start gap-3 rounded-lg border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-zinc-200">
      <LoaderCircle size={16} className="mt-0.5 shrink-0 animate-spin text-zinc-400" aria-hidden="true" />
      <div className="min-w-0"><p className="break-words">Permanently deleting {deletingPurges.length === 1 ? deletingPurges[0].name : plural(deletingPurges.length, 'asset')}…</p><p className="mt-0.5 text-xs text-zinc-400">{deletingPurges.some(item => item.failing) ? 'Removing the files hit a problem. It retries automatically.' : 'This usually takes a few seconds. You can leave this page.'}</p></div>
    </div>}
    {deletedPurges.length > 0 && <div role="status" className="mb-4 flex items-center gap-3 rounded-lg border border-emerald-400/25 bg-emerald-400/[0.06] px-4 py-3 text-sm text-zinc-100">
      <CheckCircle2 size={16} className="shrink-0 text-emerald-300" aria-hidden="true" />
      <span className="min-w-0 flex-1 break-words">{deletedPurges.length === 1 ? `${deletedPurges[0].name} was permanently deleted.` : `${plural(deletedPurges.length, 'asset')} were permanently deleted.`}</span>
      <button type="button" className="text-zinc-400 hover:text-zinc-200" aria-label="Dismiss message" onClick={() => setPurges(current => Object.fromEntries(Object.entries(current).filter(([, item]) => !item.done)))}><X size={16} aria-hidden="true" /></button>
    </div>}
    {purgeFailed.length > 0 && <div role="alert" className="mb-4 rounded-lg border border-red-400/20 bg-red-400/[0.06] px-4 py-3 text-sm text-red-200">
      <p className="font-medium">{plural(purgeFailed.length, 'asset')} could not be permanently deleted:</p>
      <ul className="mt-1 list-disc pl-5">{purgeFailed.map(item => <li key={item.name} className="break-words">{item.name}: {item.message}</li>)}</ul>
    </div>}
    {restored && <div role="status" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-emerald-400/25 bg-emerald-400/[0.06] px-4 py-3 text-sm text-zinc-100">
      <CheckCircle2 size={16} className="text-emerald-300" aria-hidden="true" />
      {restored.name
        ? <><span className="min-w-0 break-words">{restored.name} is back in the library.</span><Link className="ml-auto font-medium text-emerald-300 hover:text-emerald-200" to={`/assets/${restored.assetId}`}>Open asset</Link></>
        : <><span className="min-w-0 break-words">{plural(restored.count, 'asset')} {restored.count === 1 ? 'is' : 'are'} back in the library.</span><Link className="ml-auto font-medium text-emerald-300 hover:text-emerald-200" to="/assets">Open library</Link></>}
      <button type="button" className="text-zinc-400 hover:text-zinc-200" aria-label="Dismiss message" onClick={() => setRestored(null)}><X size={16} aria-hidden="true" /></button>
    </div>}
    {restored?.failed?.length > 0 && <div role="alert" className="mb-4 rounded-lg border border-red-400/20 bg-red-400/[0.06] px-4 py-3 text-sm text-red-200">
      <p className="font-medium">{plural(restored.failed.length, 'asset')} could not be restored:</p>
      <ul className="mt-1 list-disc pl-5">{restored.failed.map(item => <li key={item.name} className="break-words">{item.name}: {item.message}</li>)}</ul>
    </div>}
    {linked === null && !loading && <div role="status" className="mb-4 flex flex-wrap items-start gap-3 rounded-lg border border-white/10 bg-white/[0.03] px-4 py-3 text-sm">
      <Info size={16} className="mt-0.5 text-zinc-400" aria-hidden="true" />
      <div className="min-w-0 flex-1"><p className="font-medium text-zinc-100">This deletion has already been resolved</p><p className="mt-0.5 text-zinc-400">The asset was restored or permanently deleted. <Link className="text-violet-300 hover:text-violet-200" to="/audit-log?category=recycle">See recycle bin activity</Link></p></div>
      <button type="button" className="text-zinc-400 hover:text-zinc-200" aria-label="Dismiss" onClick={clearLink}><X size={16} aria-hidden="true" /></button>
    </div>}
    {error && <p role="alert" className="mb-4 text-red-200">{error}</p>}
    <div className={showToolbar ? 'panel overflow-hidden' : ''}>
      {showToolbar && <form className="flex flex-wrap gap-2 border-b border-white/[0.08] p-3" onSubmit={event => { event.preventDefault(); updateParams({ q: text.trim() }); }}>
        <label className="relative min-w-[12rem] flex-[2_1_14rem]">
          <span className="sr-only">Search deleted assets</span>
          <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
          <input className="input h-10 w-full pl-9" placeholder="Search deleted assets" value={text} maxLength={200} onChange={event => setText(event.target.value)} />
        </label>
        <label className="min-w-[13rem] flex-1"><span className="sr-only">Show</span>
          <select className="input h-10 w-full" value={scope} onChange={event => updateParams({ filter: event.target.value })}>{scopes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        </label>
        <label className="min-w-[13rem] flex-1"><span className="sr-only">Sort</span>
          <select className="input h-10 w-full" value={sort} onChange={event => updateParams({ sort: event.target.value })}>{SORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        </label>
      </form>}
      {showToolbar && (selectable.length > 0 || data.total > 0) && <div className="flex min-h-11 flex-wrap items-center gap-3 border-b border-white/[0.08] px-4 py-2 text-xs text-zinc-400">
        {selectable.length > 0 && <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-violet-500" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(selectable.map(cycle => cycle.id)))} />Select all</label>}
        {selectedCount > 0 && <><span className="text-zinc-200">{selectedCount} selected</span>
          {selectedRestorable.length > 0 && <button type="button" className="primary-button h-8" onClick={() => { setRestored(null); setBulk(selectedRestorable); }}><RotateCcw size={14} aria-hidden="true" />Restore ({selectedRestorable.length})</button>}
          {selectedPurgeable.length > 0 && <button type="button" className="danger-button h-8" onClick={() => { setPurgeFailed([]); setBulkPurge(selectedPurgeable); }}><Trash2 size={14} aria-hidden="true" />Delete permanently ({selectedPurgeable.length})</button>}
          <button type="button" className="text-violet-300 hover:text-violet-200" onClick={() => setSelected(new Set())}>Clear selection</button></>}
        <span className="ml-auto font-mono">{plural(data.total || 0, 'deleted asset')}{filtered ? (data.total === 1 ? ' matches' : ' match') : ''}</span>
      </div>}
      {loading && !cycles.length ? <p role="status" className="p-4 text-sm text-zinc-400">Loading recycle bin…</p> : !error && (cycles.length === 0
        ? (filtered
          ? <div className="px-6 py-12 text-center"><h2 className="font-display text-base font-semibold text-zinc-100">No deleted assets match</h2><p className="mx-auto mt-1 max-w-sm text-sm text-zinc-400">Try another name or show everyone’s deletions.</p><button type="button" className="secondary-button mt-4" onClick={clearFilters}>Clear filters</button></div>
          : <div className="panel px-6 py-12 text-center"><h2 className="font-display text-base font-semibold text-zinc-100">Nothing in the recycle bin</h2><p className="mx-auto mt-1 max-w-sm text-sm text-zinc-400">Assets moved to the recycle bin will appear here.</p></div>)
        : <ul className={`divide-y divide-white/[0.08] ${loading ? 'opacity-60' : ''}`} aria-label="Deleted assets" aria-busy={loading || undefined}>
          {cycles.map(cycle => {
            const next = deadline(cycle, now, data.permanentDeletionEnabled);
            const canPreview = cycle.status !== 'purging' && cycle.preview && previewKind(cycle.preview) !== 'unsupported';
            const canRestore = cycle.canRestore || cycle.canObject;
            const canPurge = cycle.status === 'trashed' && cycle.canPurge;
            const facts = fileFacts(cycle.preview, cycle.targetName);
            const isLinked = linked && cycle.id === linked.id;
            const pickable = selectable.includes(cycle);
            return <li key={cycle.id} id={`deleted-${cycle.id}`} aria-current={isLinked || undefined} className={`grid ${selectable.length ? 'grid-cols-[1rem_3rem_minmax(0,1fr)] sm:grid-cols-[1rem_3rem_minmax(0,1fr)_auto]' : 'grid-cols-[3rem_minmax(0,1fr)] sm:grid-cols-[3rem_minmax(0,1fr)_auto]'} gap-x-4 gap-y-3 p-4 sm:items-center ${isLinked ? 'bg-violet-400/[0.07] shadow-[inset_2px_0_0_#8B5CF6]' : ''} ${selected.has(cycle.id) ? 'bg-white/[0.03]' : ''} ${cycle.status === 'purging' ? 'opacity-60' : ''}`}>
              {selectable.length > 0 && (pickable ? <input type="checkbox" className="h-4 w-4 self-center accent-violet-500" aria-label={`Select ${cycle.targetName}`} checked={selected.has(cycle.id)} onChange={() => toggle(cycle.id)} /> : <span aria-hidden="true" />)}
              <DeletedThumbnail cycle={cycle} />
              <div className="min-w-0">
                <h2 className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5"><span className="break-words text-sm font-semibold text-zinc-100">{cycle.targetName}</span>{facts && <span className="font-mono text-[11px] text-zinc-500">{facts}</span>}{isLinked && <span className="rounded bg-violet-400/15 px-1.5 py-px text-[11px] font-medium text-violet-200">From your notification</span>}</h2>
                <p className="mt-0.5 text-[13px] text-zinc-400">{whoDeleted(cycle, user?.id)} · <time dateTime={cycle.deletedAt} title={formatDateTime(cycle.deletedAt)}>{relativeTime(cycle.deletedAt, now)}</time></p>
                {cycle.reason && <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap break-words text-[13px] text-zinc-400" title={cycle.reason}>“{cycle.reason}”</p>}
              </div>
              <div className={`${selectable.length ? 'col-start-3' : 'col-start-2'} flex flex-wrap items-center gap-2 sm:col-start-auto sm:flex-col sm:items-end`}>
                <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded px-2 py-0.5 text-xs font-medium ${TONES[next.tone]}`} title={next.title}><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />{next.label}</span>
                <div className="flex flex-wrap gap-2">
                  {canPreview && <button type="button" className="secondary-button h-9 w-9 px-0" aria-label={`Preview ${cycle.targetName}`} title="Preview" onClick={() => setPreviewCycle(cycle)}><Eye size={15} aria-hidden="true" /></button>}
                  {!canRestore && !canPurge && cycle.status === 'trashed' && <span className="self-center text-xs text-zinc-500" title="Only the uploader or an Owner can restore this asset.">View only</span>}
                  {canRestore && <button type="button" className={`${next.tone === 'urgent' ? 'primary-button' : 'secondary-button'} h-9`} onClick={() => startRestore(cycle)}><RotateCcw size={15} aria-hidden="true" />Restore</button>}
                  {canPurge && <button type="button" className="danger-button h-9" onClick={() => startPurge(cycle)}><Trash2 size={15} aria-hidden="true" />Delete permanently</button>}
                </div>
                {cycle.status !== 'purging' && cycle.preview && !canPreview && <span className="text-xs text-zinc-500">No preview for this file type</span>}
              </div>
            </li>;
          })}
        </ul>)}
    </div>
    {(pages > 1 || page > 1) && <nav aria-label="Recycle bin pages" className="mt-5 flex items-center gap-3"><button className="secondary-button" disabled={page <= 1 || loading} onClick={() => setPage(p => p - 1)}>Previous</button><span className="text-sm text-zinc-400">Page {page} of {pages}</span><button className="secondary-button" disabled={page >= pages || loading} onClick={() => setPage(p => p + 1)}>Next</button></nav>}
    {previewCycle && <Dialog open wide title={previewCycle.targetName} onClose={() => setPreviewCycle(null)}
      footer={(previewCycle.canRestore || previewCycle.canObject) && <><button type="button" className="secondary-button" onClick={() => setPreviewCycle(null)}>Close</button><button type="button" className="primary-button" onClick={() => startRestore(previewCycle)}><RotateCcw size={15} aria-hidden="true" />Restore</button></>}>
      <AssetPreview assetId={previewCycle.assetId} info={previewCycle.preview} recycleCycleId={previewCycle.id} />
      <div className="mt-4 flex flex-wrap items-start justify-between gap-3 text-[13px] text-zinc-400">
        <div className="min-w-0">
          <p>{[fileFacts(previewCycle.preview, previewCycle.targetName), whoDeleted(previewCycle, user?.id)].filter(Boolean).join(' · ')} · {relativeTime(previewCycle.deletedAt, now)}</p>
          {previewCycle.reason && <p className="mt-1 whitespace-pre-wrap break-words">“{previewCycle.reason}”</p>}
        </div>
        {(() => { const next = deadline(previewCycle, now, data.permanentDeletionEnabled); return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded px-2 py-0.5 text-xs font-medium ${TONES[next.tone]}`} title={next.title}><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />{next.label}</span>; })()}
      </div>
    </Dialog>}
    {restoring && <RestoreDialog cycle={restoring} onClose={() => setRestoring(null)} onRestored={finishRestore} />}
    {purging && <PurgeDialog cycle={purging} onClose={() => setPurging(null)} onRequested={finishPurge} />}
    {bulk && <BulkRestoreDialog cycles={bulk} onClose={() => setBulk(null)} onDone={finishBulk} />}
    {bulkPurge && <BulkPurgeDialog cycles={bulkPurge} onClose={() => setBulkPurge(null)} onDone={finishBulkPurge} />}
  </>;
}
