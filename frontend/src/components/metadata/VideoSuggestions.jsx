import { useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, Edit3, LoaderCircle, RefreshCw, X } from 'lucide-react';
import { assetService } from '../../services/assetService';
import { getApiError } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import useConfirmation from '../../hooks/useConfirmation';

function Evidence({ assetId, jobId, frame }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const controller = new AbortController(); let active = true, value = '';
    assetService.getVideoFrame(assetId, jobId, frame.id, controller.signal).then(blob => {
      if (active) { value = URL.createObjectURL(blob); setUrl(value); }
    }).catch(() => {});
    return () => { active = false; controller.abort(); if (value) URL.revokeObjectURL(value); };
  }, [assetId, jobId, frame.id]);
  return <figure className="min-w-0">{url && <img src={url} alt={`Evidence at ${frame.timeSeconds.toFixed(2)} seconds`} className="max-h-32 w-full rounded object-contain" />}<figcaption className="mt-1 text-xs text-zinc-400">{frame.timeSeconds.toFixed(2)} s</figcaption></figure>;
}

function EvidenceDetails({ assetId, job, candidate }) {
  return <details className="mt-1.5">
    <summary className="cursor-pointer text-[11px] text-zinc-500 hover:text-zinc-300">Seen in {candidate.hitFrameCount} of {candidate.sampleCount} sampled frames</summary>
    <div className="mt-2 grid grid-cols-2 gap-2">{candidate.frameIds.map(id => { const frame = job.frames.find(item => item.id === id); return frame && <Evidence key={id} assetId={assetId} jobId={job.id} frame={frame} />; })}</div>
    <p className="mt-2 text-[11px] leading-4 text-zinc-500">Highest similarity {candidate.maxScore.toFixed(3)}. Similarity is not a probability of being correct.</p>
  </details>;
}

const STEPS = [['downloading', 'Loading video'], ['extracting', 'Sampling frames'], ['tagging', 'Matching visual concepts']];
const ENDED = { superseded: 'These suggestions were replaced by a newer analysis.', cancelled: 'This analysis was cancelled.' };

export default function VideoSuggestions({ assetId, sourceFilename, metadata, canEdit, active = true, editHint = '', onMetadataChange, onTagsChange }) {
  const { user } = useAuth();
  const workspaceId = user?.team?.id;
  const [job, setJob] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [editId, setEditId] = useState(''), [text, setText] = useState('');
  const [revision, setRevision] = useState(0);
  const identity = `${assetId}:${sourceFilename}:${workspaceId}`;
  const latest = useRef(identity); latest.current = identity;
  const { confirm, confirmation } = useConfirmation();
  useUnsavedChanges(Boolean(editId), 'Video suggestion edit', busy);
  useEffect(() => {
    if (!active) return undefined;
    let mounted = true, timer, failures = 0;
    const controller = new AbortController();
    const poll = async () => {
      try {
        const response = await assetService.getVideoJob(assetId, controller.signal);
        if (!mounted) return;
        setJob(response.job); setError(''); failures = 0;
        if (['queued', 'processing'].includes(response.job?.status)) timer = setTimeout(poll, 4000);
      } catch (e) {
        if (mounted) {
          setError(getApiError(e, 'Video analysis status could not be loaded.'));
          if (![401, 403, 404, 410].includes(e.response?.status)) timer = setTimeout(poll, Math.min(30000, 4000 * 2 ** Math.min(++failures, 3)));
        }
      }
    };
    poll();
    return () => { mounted = false; clearTimeout(timer); controller.abort(); };
  }, [assetId, sourceFilename, workspaceId, active, revision]);

  // Sends review decisions in groups of ten, the most the server accepts in one request.
  const submit = async decisions => {
    if (!canEdit || busy || !job || !decisions.length) return;
    setBusy(true); setError('');
    try {
      for (let index = 0; index < decisions.length; index += 10) {
        const response = await assetService.reviewVideo(assetId, job.id, decisions.slice(index, index + 10));
        if (latest.current !== identity) return;
        setJob(response.job); onMetadataChange?.(response.metadata); onTagsChange?.(response.tags);
      }
      setEditId('');
    } catch (e) { if (latest.current === identity) setError(getApiError(e, 'Review could not be saved.')); }
    finally { if (latest.current === identity) setBusy(false); }
  };
  const review = (candidate, decision) => submit([{ candidateId: candidate.id, decision, ...(decision === 'edited' ? { text } : {}) }]);
  const generate = async () => {
    if (!canEdit || busy || editId) return;
    if (job && !await confirm({ title: 'Regenerate video suggestions?', description: 'This replaces the current suggestions and evidence. Existing repository tags are kept; check whether they still suit this file.', confirmLabel: 'Regenerate', danger: false })) return;
    setBusy(true);
    try {
      const response = await assetService.generateAiTags(assetId, true);
      if (latest.current !== identity) return;
      setJob(response.job); onMetadataChange?.({ ...metadata, ai: { type: 'video', videoTags: [] } }); setRevision(n => n + 1);
    } catch (e) { if (latest.current === identity) setError(getApiError(e)); }
    finally { if (latest.current === identity) setBusy(false); }
  };

  const running = ['queued', 'processing'].includes(job?.status);
  const candidates = job?.status === 'succeeded' ? job.candidates || [] : [];
  // Like other assets, an accepted suggestion moves to Repository tags and a rejected one simply disappears.
  const pending = candidates.filter(c => c.decision === 'pending');
  const locked = busy || Boolean(editId);
  const stepIndex = job?.status === 'processing' ? STEPS.findIndex(([key]) => key === job.stage) : -1;

  return <div role="region" aria-label="Video visual suggestions" className="space-y-3">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-medium text-zinc-200">Video tag suggestions</h3>
        <p className="mt-1 text-xs leading-5 text-zinc-400">Suggested from frames sampled across the video. Review them before they become searchable tags.</p>
      </div>
      {canEdit && !running && <button type="button" className="secondary-button h-8 px-2.5 text-xs" disabled={locked} onClick={generate}><RefreshCw size={13} aria-hidden="true" />{!job ? 'Analyse video' : job.status === 'failed' ? 'Retry analysis' : 'Regenerate'}</button>}
    </div>

    {!job && !error && <p className="rounded border border-dashed border-white/10 p-3 text-sm text-zinc-400">No video analysis yet.</p>}
    {running && <div role="status" className="rounded border border-white/[0.08] bg-black/15 p-3">
      <p className="flex items-center gap-2 text-sm text-zinc-200"><LoaderCircle size={14} className="animate-spin text-violet-300" aria-hidden="true" />{job.status === 'queued' ? 'Waiting for analysis…' : 'Analysing the video…'}</p>
      <ol className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">{STEPS.map(([key, label], index) => <li key={key} className={index < stepIndex ? 'text-emerald-300' : index === stepIndex ? 'text-violet-200' : 'text-zinc-500'}>{index < stepIndex ? '✓' : `${index + 1}.`} {label}</li>)}</ol>
    </div>}
    {job?.status === 'failed' && <p role="status" className="text-sm text-amber-200">Analysis failed.</p>}
    {ENDED[job?.status] && <p role="status" className="text-sm text-zinc-400">{ENDED[job.status]}</p>}
    {job?.errorMessage && <p className="text-xs text-amber-200">{job.errorMessage}</p>}
    {job?.sampling?.failedCount > 0 && <p className="text-xs text-amber-200">Some sampled frames could not be processed.</p>}
    {error && <p role="alert" className="text-xs text-red-200">{error}</p>}

    {job?.status === 'succeeded' && (candidates.length ? <>
      {pending.length > 0
        ? <p role="status" className="text-xs text-zinc-400">{pending.length} to review</p>
        : <p role="status" className="text-sm text-zinc-400">All suggestions reviewed. Accepted ones are listed under Repository tags.</p>}
      {!canEdit && editHint && pending.length > 0 && <p className="text-xs text-zinc-400">{editHint}</p>}
      {canEdit && pending.length > 1 && <div className="flex flex-wrap gap-2">
        <button type="button" className="secondary-button h-8 px-2.5 text-xs" disabled={locked} onClick={() => submit(pending.map(c => ({ candidateId: c.id, decision: 'accepted' })))}><CheckCircle2 size={13} aria-hidden="true" />Accept all ({pending.length})</button>
        <button type="button" className="secondary-button h-8 px-2.5 text-xs" disabled={locked} onClick={() => submit(pending.map(c => ({ candidateId: c.id, decision: 'rejected' })))}><X size={13} aria-hidden="true" />Reject all</button>
      </div>}
      {pending.length > 0 && <ul className="max-h-[420px] space-y-1.5 overflow-y-auto" aria-label="Suggestions to review">
        {pending.map(c => <li key={c.id} className="rounded border border-white/[0.06] bg-black/15 px-2.5 py-2">
          {editId === c.id ? <div className="flex items-center gap-2">
            <input className="input h-7 min-w-0 flex-1 text-xs" aria-label="Edited video tag" value={text} maxLength={80} autoFocus onChange={e => setText(e.target.value)} />
            <button type="button" className="tag-action text-emerald-300" disabled={busy || !text.trim()} onClick={() => review(c, 'edited')} aria-label="Accept edited tag"><Check size={13} aria-hidden="true" /></button>
            <button type="button" className="tag-action" disabled={busy} onClick={() => setEditId('')} aria-label="Cancel tag edit"><X size={13} aria-hidden="true" /></button>
          </div> : <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 break-words text-sm text-zinc-200">{c.name}</span>
            {canEdit && <>
              <button type="button" className="tag-action text-emerald-300" disabled={locked} onClick={() => review(c, 'accepted')} aria-label={`Accept ${c.name}`} title="Accept as a repository tag"><CheckCircle2 size={14} aria-hidden="true" /></button>
              <button type="button" className="tag-action" disabled={locked} onClick={() => { setEditId(c.id); setText(c.name); }} aria-label={`Edit ${c.name}`} title="Edit before accepting"><Edit3 size={13} aria-hidden="true" /></button>
              <button type="button" className="tag-action hover:text-red-300" disabled={locked} onClick={() => review(c, 'rejected')} aria-label={`Reject ${c.name}`} title="Reject"><X size={14} aria-hidden="true" /></button>
            </>}
          </div>}
          <EvidenceDetails assetId={assetId} job={job} candidate={c} />
        </li>)}
      </ul>}
    </> : <p className="text-sm text-zinc-400">No suitable suggestions. You can still add repository tags below.</p>)}

    {job?.provenance && <details className="text-xs text-zinc-400"><summary className="cursor-pointer">Analysis details</summary><p className="mt-2 break-all">{job.provenance.model} · {job.sampling?.decodedCount} frames · {job.elapsedSeconds?.toFixed(1)} s</p><p className="mt-2">Initial thresholds; video tagging quality has not yet been evaluated.</p></details>}
    {confirmation}
  </div>;
}
