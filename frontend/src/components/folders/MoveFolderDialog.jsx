import { useState } from 'react';
import { Folder, Library } from 'lucide-react';
import Dialog from '../common/Dialog';
import { getApiError } from '../../services/api';
import { folderService } from '../../services/folderService';
import { MAX_FOLDER_DEPTH, pathLabel } from '../../utils/folders';

const TOP = 'top';

// Picks a new place for a folder: the top level, or any folder that is not the folder itself or inside it and where
// its subfolders would still fit within the depth limit. onMoved({ folder, from, to }) gets the old and new parent.
export default function MoveFolderDialog({ tree, folder, onClose, onMoved }) {
  const from = folder.parentId ?? null;
  const current = from ?? TOP;
  const height = tree.heightOf(folder.id);
  const inside = id => id === folder.id || tree.pathOf(id).some(item => item.id === folder.id);
  const options = [{ value: TOP, label: 'Top level', depth: 0, icon: Library, tooDeep: false },
    ...tree.flat().filter(({ folder: item }) => !inside(item.id)).map(({ folder: item, depth }) => ({
      value: item.id, label: item.name, depth: depth + 1, icon: Folder, tooDeep: tree.pathOf(item.id).length + height > MAX_FOLDER_DEPTH,
    }))];
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async event => {
    event.preventDefault();
    if (busy || target === null) return;
    const to = target === TOP ? null : target;
    setBusy(true); setError('');
    try {
      await folderService.move(folder.id, to);
      onMoved({ folder, from, to });
    } catch (requestError) {
      setError(getApiError(requestError, 'The folder could not be moved.'));
      setBusy(false);
    }
  };
  return <Dialog open title={`Move “${folder.name}”`} description="Its assets and subfolders move with it." busy={busy} onClose={onClose}>
    <form onSubmit={submit} className="space-y-4">
      <fieldset>
        <legend className="sr-only">Destination</legend>
        <div className="max-h-72 space-y-0.5 overflow-y-auto rounded border border-white/[0.08] bg-black/20 p-1">
          {options.map(option => {
            const Icon = option.icon;
            const isCurrent = option.value === current;
            const disabled = option.tooDeep || isCurrent;
            const checked = target === option.value;
            return <label key={option.value} className={`flex min-h-10 items-center gap-2 rounded pr-2 text-sm ${disabled ? 'cursor-not-allowed text-zinc-500' : checked ? 'cursor-pointer bg-violet-500/15 text-violet-100' : 'cursor-pointer text-zinc-300 hover:bg-white/[0.05]'}`} style={{ paddingLeft: `${8 + option.depth * 16}px` }}>
              <input type="radio" name="folder-destination" className="accent-violet-500" checked={checked} disabled={disabled} onChange={() => setTarget(option.value)} />
              <Icon size={15} className="shrink-0 text-zinc-500" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {isCurrent && <span className="shrink-0 text-xs text-zinc-500">Current</span>}
              {option.tooDeep && !isCurrent && <span className="shrink-0 text-xs text-zinc-500">Too deep</span>}
            </label>;
          })}
        </div>
      </fieldset>
      {target !== null && <p className="text-xs text-zinc-400">New location: {pathLabel([...(target === TOP ? [] : tree.pathOf(target)), folder])}</p>}
      {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="primary-button" disabled={busy || target === null}>{busy ? 'Moving…' : 'Move here'}</button>
      </div>
    </form>
  </Dialog>;
}
