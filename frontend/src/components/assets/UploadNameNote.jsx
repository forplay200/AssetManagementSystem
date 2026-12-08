import { Link } from 'react-router-dom';

const chip = active => `rounded-full border px-2 py-0.5 ${active ? 'border-amber-300/60 bg-amber-300/20 text-amber-50' : 'border-white/15 text-amber-100 hover:bg-white/10'}`;

// The display name a file will get at upload, and the choice to make when that name is already used in the folder it goes into.
export default function UploadNameNote({ original, entry, onChoose, disabled = false }) {
  if (!entry || (!entry.changed && !entry.clash)) return null;
  return <div className="mt-1.5 space-y-1 text-xs">
    {entry.changed && <p className="text-zinc-400 [overflow-wrap:anywhere]">Name: <span className="text-zinc-500">{original}</span> → <span className="font-medium text-zinc-200">{entry.name}</span></p>}
    {entry.clash && <div className="rounded border border-amber-400/20 bg-amber-400/[0.08] px-2.5 py-2 text-amber-100">
      <p className="[overflow-wrap:anywhere]">{entry.clash === 'library' ? `“${entry.base}” already exists in ${entry.targetLabel}.` : `Another file in this list is also named “${entry.base}” in ${entry.targetLabel}.`}</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label={`Name for ${original}`}>
        <button type="button" aria-pressed={entry.choice === 'keep'} disabled={disabled} className={chip(entry.choice === 'keep')} onClick={() => onChoose('keep')}>Keep same name</button>
        <button type="button" aria-pressed={entry.choice === 'number'} disabled={disabled} className={chip(entry.choice === 'number')} onClick={() => onChoose('number')}>Use {entry.numbered}</button>
      </div>
      {entry.clash === 'library' && entry.existingId && <p className="mt-1.5 text-amber-200/80">Uploading a revision of that asset? <Link to={`/assets/${entry.existingId}?panel=versions`} target="_blank" rel="noreferrer" className="underline hover:text-amber-50">Open it and use Upload new version</Link>.</p>}
    </div>}
  </div>;
}
