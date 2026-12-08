import { useState } from 'react';
import { ChevronDown, CircleAlert, CircleCheck, CircleMinus, FileUp, LoaderCircle, WandSparkles, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatBytes } from '../../utils/formatters';
import UploadNameNote from './UploadNameNote';

const STATUS = {
  ready: ['Ready', 'text-zinc-400', FileUp],
  waiting: ['Waiting', 'text-zinc-400', FileUp],
  uploading: ['Uploading', 'text-violet-200', LoaderCircle],
  done: ['Uploaded', 'text-emerald-300', CircleCheck],
  failed: ['Failed', 'text-red-200', CircleAlert],
  skipped: ['Skipped', 'text-amber-200', CircleMinus],
};
const REASON_TONE = { done: 'text-amber-200', failed: 'text-red-200', skipped: 'text-zinc-400' };
const CHIP = { violet: 'border-violet-400/25 bg-violet-400/10 text-violet-200', amber: 'border-amber-400/25 bg-amber-400/10 text-amber-200' };

// One row per file in a batch upload: its status, why it was skipped or failed, its own settings, and a link once uploaded.
// nameFor(item) gives the display name it will get (see useUploadNames); onNameChoice(id, choice) answers a duplicate name.
export default function BatchUploadList({ items, running, onRemove, settingsFor = () => null, summaryFor = () => null, onSetUpSprite, nameFor, onNameChoice }) {
  const [open, setOpen] = useState(() => new Set());
  const toggle = (id, force) => setOpen(current => {
    const next = new Set(current);
    if (force ?? !next.has(id)) next.add(id); else next.delete(id);
    return next;
  });
  return <ul aria-label="Files to upload" className="max-h-[520px] divide-y divide-white/[0.06] overflow-y-auto rounded-lg border border-white/[0.08] bg-zinc-950/60">
    {items.map(item => {
      const [label, tone, Icon] = STATUS[item.status] || STATUS.ready;
      const editable = !running && ['ready', 'failed'].includes(item.status);
      const settings = editable ? settingsFor(item) : null;
      const expanded = Boolean(settings) && open.has(item.id);
      const summary = summaryFor(item);
      const hint = editable && item.hint && !item.settings?.sprite?.enabled;
      return <li key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
        <Icon size={17} aria-hidden="true" className={`shrink-0 ${tone} ${item.status === 'uploading' ? 'animate-spin' : ''}`} />
        <div className="min-w-0 flex-1 basis-48">
          <p className="text-sm text-zinc-100 [overflow-wrap:anywhere]">{item.path}</p>
          <p className="mt-0.5 font-mono text-xs uppercase text-zinc-500">{formatBytes(item.file.size)} · <span className={tone}>{item.status === 'uploading' ? `${label} ${item.progress}%` : label}</span></p>
          {editable && <UploadNameNote original={item.file.name} entry={nameFor?.(item)} onChoose={choice => onNameChoice?.(item.id, choice)} />}
          {(summary || hint) && <div className="mt-1.5 flex flex-wrap gap-1.5">
            {summary && <span className={`rounded-full border px-2 py-0.5 text-[11px] ${CHIP[summary.tone] || CHIP.violet}`}>{summary.label}</span>}
            {hint && <button type="button" className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] hover:bg-violet-400/20 ${CHIP.violet}`} onClick={() => { onSetUpSprite?.(item); toggle(item.id, true); }}>
              <WandSparkles size={12} aria-hidden="true" />Looks like a sprite sheet · Set up
            </button>}
          </div>}
          {item.reason && <p className={`mt-1 text-xs ${REASON_TONE[item.status] || 'text-zinc-400'}`}>{item.reason}</p>}
          {item.status === 'uploading' && <div className="mt-2 h-1 overflow-hidden rounded-full bg-zinc-800"><div className="h-full bg-aether-primary transition-all" style={{ width: `${item.progress}%` }} /></div>}
        </div>
        {item.status === 'done' && item.assetId && <Link to={`/assets/${item.assetId}`} className="shrink-0 text-xs font-medium text-violet-300 hover:text-violet-200">Open asset</Link>}
        {settings && <button type="button" className="secondary-button h-8 shrink-0 px-2.5 text-xs" aria-label={`Settings for ${item.path}`} aria-expanded={expanded} aria-controls={`batch-settings-${item.id}`} onClick={() => toggle(item.id)}>
          Settings<ChevronDown size={14} aria-hidden="true" className={`transition ${expanded ? 'rotate-180' : ''}`} />
        </button>}
        {!running && (editable || item.status === 'skipped') && <button type="button" className="icon-action shrink-0" onClick={() => onRemove(item.id)} aria-label={`Remove ${item.path}`}><X size={16} aria-hidden="true" /></button>}
        {expanded && <div id={`batch-settings-${item.id}`} className="w-full border-t border-white/[0.06] pt-3">{settings}</div>}
      </li>;
    })}
  </ul>;
}
