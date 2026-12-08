import { useId, useRef, useState } from 'react';
import Dialog from './Dialog';
import useConfirmation from '../../hooks/useConfirmation';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import { getApiError } from '../../services/api';

// currentName is the saved name when the field starts with something else (for example a suggested name), so Save
// is available as soon as the field differs from what is saved. extension (for example ".png") is shown next to the
// field and always kept, so renaming an asset never removes the extension it needs to open after download.
export default function RenameDialog({ title, initialName, currentName, minLength = 1, maxLength, sourceName, extension = '', onSave, onClose }) {
  const strip = value => (extension && value.toLowerCase().endsWith(extension.toLowerCase()) ? value.slice(0, -extension.length) : value);
  const [name, setName] = useState(() => strip(initialName));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  const id = useId();
  const { confirm, confirmation } = useConfirmation();
  // Typing the extension again is tolerated: it is not added twice.
  const typed = strip(name.trim()).trim();
  const normalized = extension ? `${typed}${extension}` : name.trim();
  // Compare without the extension, so an older name saved without one does not count as a change just by opening the dialog.
  const dirty = extension ? typed !== strip((currentName ?? initialName).trim()).trim() : normalized !== (currentName ?? initialName).trim();
  // Explicitly reject controls to match the API, including raw leading/trailing newlines.
  // eslint-disable-next-line no-control-regex
  const valid = typed.length >= minLength && normalized.length <= maxLength && !/[\u0000-\u001f\u007f-\u009f]/.test(name);
  const clearSelf = useUnsavedChanges(dirty, title, pending);
  const close = async () => {
    if (running.current) return;
    if (dirty && !await confirm({ title: 'Discard name changes?', description: 'Your unsaved name will be lost.', confirmLabel: 'Discard changes', cancelLabel: 'Keep editing' })) return;
    clearSelf(); onClose();
  };
  const save = async event => {
    event.preventDefault();
    if (running.current || !dirty || !valid) return;
    running.current = true; setPending(true); setError('');
    try { await onSave(normalized); clearSelf(); onClose(); }
    catch (failure) { setError(failure.response?.data?.errors?.[0]?.message || getApiError(failure, 'The name could not be saved. Please try again.')); }
    finally { running.current = false; setPending(false); }
  };
  return <><Dialog open title={title} busy={pending} onClose={close} description={sourceName ? 'Change the display name used in the library, search and downloads.' : 'Change the name shown to workspace members.'} footer={<><button type="button" className="secondary-button" disabled={pending} onClick={close}>Cancel</button><button type="submit" form={id} className="primary-button" disabled={pending || !dirty || !valid}>{pending ? 'Saving…' : 'Save'}</button></>}>
    <form id={id} aria-label={title} onSubmit={save}>
      <label htmlFor={`${id}-name`} className="label">Name</label>
      <div className="mt-2 flex items-stretch">
        <input id={`${id}-name`} data-autofocus className={`input min-w-0 flex-1 ${extension ? 'rounded-r-none' : ''}`} value={name} maxLength={extension ? Math.max(1, maxLength - extension.length) : maxLength} disabled={pending} onChange={event => { setName(event.target.value); setError(''); }} aria-describedby={`${id}-hint`} />
        {extension && <span className="flex shrink-0 items-center rounded-r border border-l-0 border-white/10 bg-white/[0.04] px-3 font-mono text-sm text-zinc-400" title="The file extension stays the same">{extension}</span>}
      </div>
      <p id={`${id}-hint`} className="mt-2 text-xs text-zinc-400">{normalized.length} / {maxLength} characters · minimum {minLength}{extension ? ` · The ${extension} extension stays the same so the file still opens after download.` : ''}</p>
      {sourceName && <p className="mt-4 text-sm text-zinc-400 [overflow-wrap:anywhere]">Source file: {sourceName}</p>}
      {error && <p role="alert" className="mt-4 text-sm text-red-200">{error}</p>}
    </form>
  </Dialog>{confirmation}</>;
}
