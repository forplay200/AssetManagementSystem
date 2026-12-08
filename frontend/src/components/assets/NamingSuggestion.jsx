import { useState } from 'react';
import { Sparkles } from 'lucide-react';

export const USAGE_LABELS = {
  normal: 'Normal map', height: 'Height map', roughness: 'Roughness map', metallic: 'Metallic map', mask: 'Mask',
  albedo: 'Base colour texture', trim: 'Trim sheet', ui: 'UI / menu', background: 'Background', sprite: 'Sprite', icon: 'Icon',
};
const sourceText = suggestion => (suggestion.source === 'user' ? 'from the texture use set at upload'
  : suggestion.source === 'filename' ? 'from the file name'
    : `from the image, ${Math.round((suggestion.confidence || 0) * 100)}% sure`);
const storageKey = (assetId, suggestion) => `aether.naming-dismissed.${assetId}.${suggestion.sourceFilename}`;
const readDismissed = key => { try { return window.localStorage.getItem(key) === '1'; } catch { return false; } };
// Whether this suggestion was dismissed in this browser (for lists that show their own "Dismissed" state).
export const isNamingDismissed = (assetId, suggestion) => readDismissed(storageKey(assetId, suggestion));

// AI-assisted naming: a display name built from the image's game use. Members who may rename the asset can apply it,
// edit it first, or dismiss it (remembered in this browser). When the use is unclear, they choose it and the name follows.
// compact drops the outer spacing for use inside a list row; onDismiss lets the list show its own "Dismissed" state.
export default function NamingSuggestion({ assetId, suggestion, disabled = false, disabledReason, onApply, onEdit, compact = false, onDismiss }) {
  const key = storageKey(assetId, suggestion);
  const [dismissed, setDismissed] = useState(() => readDismissed(key));
  const [choice, setChoice] = useState('');
  if (dismissed) return null;
  const decided = Boolean(suggestion.usage);
  const usage = decided ? suggestion.usage : choice;
  const name = usage ? suggestion.names?.[usage] : '';
  const likely = (suggestion.alternatives || []).filter(value => suggestion.names?.[value]);
  const others = Object.keys(USAGE_LABELS).filter(value => suggestion.names?.[value] && !likely.includes(value));
  const dismiss = () => {
    try { window.localStorage.setItem(key, '1'); } catch { /* still hidden until the page reloads */ }
    setDismissed(true);
    onDismiss?.();
  };

  return <section aria-label="AI-assisted naming" className={`rounded-lg border border-violet-400/20 bg-violet-500/[0.06] ${compact ? 'px-3 py-2.5' : 'mt-3 max-w-3xl px-4 py-3'}`}>
    <div className="flex items-start gap-3">
      <Sparkles size={16} className="mt-0.5 shrink-0 text-violet-300" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        {decided ? <>
          <p className="text-sm text-zinc-200">Suggested name <span className="font-mono text-violet-100 [overflow-wrap:anywhere]">{name}</span></p>
          <p className="mt-0.5 text-xs text-zinc-400">{USAGE_LABELS[usage] || usage}, {sourceText(suggestion)}. The original file name stays unchanged.</p>
        </> : <>
          <p className="text-sm text-zinc-200">AI couldn’t tell what this image is used for.</p>
          <p className="mt-0.5 text-xs text-zinc-400">{suggestion.reason || 'Choose its use and the name follows.'}</p>
          <label className="mt-2 flex flex-wrap items-center gap-2 text-sm text-zinc-300">
            <span>Use</span>
            <select className="input h-9 min-w-0 py-1" value={choice} onChange={event => setChoice(event.target.value)} disabled={disabled}>
              <option value="">Choose a use…</option>
              {likely.length > 0 && <optgroup label="Most likely">{likely.map(value => <option key={value} value={value}>{USAGE_LABELS[value] || value}</option>)}</optgroup>}
              <optgroup label={likely.length ? 'Other uses' : 'Uses'}>{others.map(value => <option key={value} value={value}>{USAGE_LABELS[value] || value}</option>)}</optgroup>
            </select>
          </label>
          {name && <p className="mt-2 text-sm text-zinc-200">Name <span className="font-mono text-violet-100 [overflow-wrap:anywhere]">{name}</span></p>}
        </>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" className="primary-button h-8 px-3 text-sm" disabled={disabled || !name} title={disabled ? disabledReason : undefined} onClick={() => onApply(name)}>Apply</button>
          <button type="button" className="secondary-button h-8 px-3 text-sm" disabled={disabled} title={disabled ? disabledReason : undefined} onClick={() => onEdit(name || undefined)}>Edit…</button>
          <button type="button" className="h-8 rounded px-2 text-sm text-zinc-400 hover:text-zinc-100 focus-visible:outline focus-visible:outline-violet-400" onClick={dismiss}>Dismiss</button>
        </div>
      </div>
    </div>
  </section>;
}
