import { useState } from 'react';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import { getApiError } from '../../services/api';
import { assetService } from '../../services/assetService';
import { spriteDraft, spriteInput } from '../../utils/spriteSheet';
import SpriteSheetFields from './SpriteSheetFields';

export default function SpriteSheetEditor({ assetId, filename, config, canEdit, onSaved }) {
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(Boolean(config));
  const [draft, setDraft] = useState(() => spriteDraft(config));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const dirty = open && (enabled !== Boolean(config) || (enabled && JSON.stringify(draft) !== JSON.stringify(spriteDraft(config))));
  const markClean = useUnsavedChanges(dirty, 'Sprite sheet settings', saving);
  const input = enabled ? spriteInput(draft) : null;
  const reset = () => { setDraft(spriteDraft(config)); setEnabled(Boolean(config)); setError(''); };
  const save = async event => {
    event.preventDefault();
    if (!canEdit || !dirty || saving || (enabled && !input)) return;
    setSaving(true); setError(''); setMessage('');
    try {
      const result = await assetService.saveSpriteSheet(assetId, input);
      markClean();
      setOpen(false);
      setMessage('Sprite sheet settings saved.');
      await onSaved(result);
    } catch (e) { setError(getApiError(e, 'Sprite sheet settings could not be saved.')); }
    finally { setSaving(false); }
  };
  return <section className="panel p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-sm font-semibold text-zinc-200">Sprite sheet</h2>
        <p className="mt-1 text-xs text-zinc-400">{config ? `${config.frameWidth} × ${config.frameHeight} px · ${config.frameCount} frames · ${config.fps} FPS` : 'This PNG is an ordinary image.'}</p></div>
      {canEdit && !open && <button type="button" className="secondary-button" onClick={() => { reset(); setMessage(''); setOpen(true); }}>Configure sprite sheet</button>}
    </div>
    {message && <p role="status" className="mt-3 text-xs text-emerald-300">{message}</p>}
    {open && <form className="mt-4 space-y-3" onSubmit={save}>
      <SpriteSheetFields enabled={enabled} onEnabled={setEnabled} value={draft} onChange={setDraft} disabled={!canEdit || saving}
        image={{ key: `${assetId}:${config?.sourceContentVersionId || ''}`, name: filename, load: () => assetService.getPreview(assetId) }} />
      {error && <p role="alert" className="text-xs text-red-200">{error}</p>}
      {!canEdit && <p className="text-xs text-amber-200">Start editing again before saving this draft.</p>}
      <div className="flex flex-wrap gap-2"><button type="button" className="secondary-button" disabled={saving} onClick={() => { reset(); setOpen(false); }}>Cancel</button>
        <button type="submit" className="primary-button" disabled={!canEdit || !dirty || saving || (enabled && !input)}>{saving ? 'Saving…' : 'Save sprite sheet'}</button></div>
    </form>}
  </section>;
}
