import { useState } from 'react';
import Dialog from '../common/Dialog';
import { getApiError } from '../../services/api';

// Asks for a folder name; a refusal from the server (for example a duplicate name) is shown in place.
export default function FolderNameDialog({ title, initialName = '', confirmLabel = 'Save', onSubmit, onClose }) {
  const [name, setName] = useState(initialName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const invalid = /[\\/]/.test(name);
  const submit = async event => {
    event.preventDefault();
    const value = name.trim();
    if (!value || invalid || busy) return;
    setBusy(true); setError('');
    try { await onSubmit(value); }
    catch (requestError) { setError(getApiError(requestError, 'The folder could not be saved.')); setBusy(false); }
  };
  return <Dialog open title={title} busy={busy} onClose={onClose}>
    <form onSubmit={submit} className="space-y-3">
      <label className="block"><span className="label">Folder name</span>
        <input data-autofocus className="input mt-2 w-full" value={name} maxLength={80} onChange={event => setName(event.target.value)} placeholder="e.g. Textures" aria-describedby="folder-name-hint" aria-invalid={invalid} /></label>
      <p id="folder-name-hint" className={`text-xs ${invalid ? 'text-amber-200' : 'text-zinc-500'}`}>{invalid ? 'Folder names cannot contain slashes.' : 'Up to 80 characters.'}</p>
      {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="primary-button" disabled={busy || !name.trim() || invalid}>{busy ? 'Saving…' : confirmLabel}</button>
      </div>
    </form>
  </Dialog>;
}
