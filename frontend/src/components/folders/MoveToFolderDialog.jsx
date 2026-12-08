import { useEffect, useState } from 'react';
import { Folder, FolderPlus, Inbox } from 'lucide-react';
import Dialog from '../common/Dialog';
import { getApiError } from '../../services/api';
import { assetService } from '../../services/assetService';
import { folderService } from '../../services/folderService';
import { getAssetDisplayName } from '../../utils/assetDisplayName';
import { MAX_FOLDER_DEPTH, UNFILED, pathLabel } from '../../utils/folders';
import { editingNote } from '../../utils/editingNote';

const count = (number, word) => `${number} ${word}${number === 1 ? '' : 's'}`;

// Picks a folder for one or more assets. Moving needs no edit session; assets this member may not move are skipped.
// onMoved(result, folderId) receives the move result and the destination (null for unfiled).
export default function MoveToFolderDialog({ tree, assets, skipped = 0, canCreate = false, onClose, onMoved }) {
  const single = assets.length === 1 ? assets[0] : null;
  const currentValue = single ? (single.folderId ?? UNFILED) : null;
  // One asset starts at its current folder; several start with nothing chosen, so a click is always a deliberate choice.
  const [target, setTarget] = useState(currentValue);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  // Assets open in someone's editing session can still be moved; the dialog says so instead of leaving people to wait.
  const [locks, setLocks] = useState([]);
  useEffect(() => {
    let active = true;
    Promise.resolve(assetService.bulkLockStatus?.(assets.map(asset => asset.id))).then(found => { if (active) setLocks(found || []); }, () => {});
    return () => { active = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const note = editingNote(locks, assets.length);
  const options = [{ value: UNFILED, label: 'Unfiled', depth: 0, icon: Inbox }, ...tree.flat().map(({ folder, depth }) => ({ value: folder.id, label: folder.name, depth, icon: Folder }))];
  const targetDepth = typeof target === 'number' ? tree.pathOf(target).length : 0;
  const destination = target === UNFILED || target === null ? 'Unfiled' : pathLabel(tree.pathOf(target));
  const done = moved => onMoved?.(moved, target === UNFILED ? null : target);

  const createFolder = async () => {
    const name = newName.trim();
    if (!name || busy || /[\\/]/.test(name)) return;
    setBusy(true); setError('');
    try {
      const folder = await folderService.create(name, typeof target === 'number' ? target : null);
      await tree.refresh();
      setTarget(folder.id); setCreating(false); setNewName('');
    } catch (requestError) { setError(getApiError(requestError, 'The folder could not be created.')); }
    finally { setBusy(false); }
  };
  const submit = async event => {
    event.preventDefault();
    if (busy || target === null) return;
    const folderId = target === UNFILED ? null : target;
    setBusy(true); setError('');
    try {
      if (single) {
        await assetService.moveToFolder(single.id, folderId);
        done({ moved: 1, results: [{ id: single.id, status: 'moved' }] });
        return;
      }
      setResult(await assetService.bulkMove(assets.map(asset => asset.id), folderId));
    } catch (requestError) { setError(getApiError(requestError, 'The assets could not be moved.')); }
    finally { setBusy(false); }
  };
  const nameOf = id => getAssetDisplayName(assets.find(asset => asset.id === id) || { originalname: `Asset ${id}` });

  if (result) {
    const notMoved = result.results.filter(item => item.status === 'skipped');
    const unchanged = result.results.filter(item => item.status === 'unchanged').length;
    const description = [unchanged ? `${count(unchanged, 'asset')} ${unchanged === 1 ? 'was' : 'were'} already there.` : '', notMoved.length ? `${count(notMoved.length, 'asset')} could not be moved:` : ''].filter(Boolean).join(' ');
    return <Dialog open title={`Moved ${count(result.moved, 'asset')} to ${destination}`} description={description || 'Their content, versions and history are unchanged.'} onClose={() => done(result)}>
      {notMoved.length > 0 && <ul className="max-h-48 space-y-1 overflow-y-auto text-sm text-amber-200">
        {notMoved.map(item => <li key={item.id}><span className="font-medium text-zinc-100">{nameOf(item.id)}</span>: {item.message}</li>)}
      </ul>}
      <div className="mt-4 flex justify-end"><button type="button" className="primary-button" onClick={() => done(result)}>Done</button></div>
    </Dialog>;
  }

  return <Dialog open title={single ? `Move “${getAssetDisplayName(single)}”` : `Move ${count(assets.length, 'asset')} to a folder`}
    description={`Choose where ${single ? 'it' : 'they'} should be filed.${skipped ? ` ${skipped === 1 ? '1 other selected asset is' : `${skipped} other selected assets are`} not yours to move and will stay.` : ''}`} busy={busy} onClose={onClose}>
    <form onSubmit={submit} className="space-y-4">
      {note && <p role="status" className="rounded border border-sky-400/20 bg-sky-400/[0.08] px-3 py-2 text-xs leading-5 text-sky-100">{note}</p>}
      <fieldset>
        <legend className="sr-only">Destination folder</legend>
        <div className="max-h-72 space-y-0.5 overflow-y-auto rounded border border-white/[0.08] bg-black/20 p-1">
          {options.map(option => {
            const Icon = option.icon;
            const checked = target === option.value;
            return <label key={option.value} className={`flex min-h-10 cursor-pointer items-center gap-2 rounded pr-2 text-sm ${checked ? 'bg-violet-500/15 text-violet-100' : 'text-zinc-300 hover:bg-white/[0.05]'}`} style={{ paddingLeft: `${8 + option.depth * 16}px` }}>
              <input type="radio" name="destination-folder" className="accent-violet-500" checked={checked} onChange={() => setTarget(option.value)} />
              <Icon size={15} className="shrink-0 text-zinc-500" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {currentValue === option.value && <span className="shrink-0 text-xs text-zinc-500">Current</span>}
            </label>;
          })}
        </div>
      </fieldset>
      {canCreate && (creating
        ? <div className="flex flex-wrap gap-2">
          <input autoFocus className="input min-w-0 flex-1" aria-label="New folder name" value={newName} maxLength={80} placeholder={typeof target === 'number' ? `New folder in ${tree.byId.get(target)?.name || 'selected folder'}` : 'New folder name'}
            onChange={event => setNewName(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); createFolder(); } }} />
          <button type="button" className="secondary-button" disabled={busy || !newName.trim() || /[\\/]/.test(newName)} onClick={createFolder}>Create</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => { setCreating(false); setNewName(''); }}>Cancel</button>
        </div>
        : targetDepth < MAX_FOLDER_DEPTH && <button type="button" className="secondary-button" onClick={() => setCreating(true)}><FolderPlus size={15} aria-hidden="true" /> {typeof target === 'number' ? 'New folder inside selected' : 'New folder'}</button>)}
      {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="primary-button" disabled={busy || target === null || (single && target === currentValue)}>{busy ? 'Moving…' : single ? 'Move here' : `Move ${count(assets.length, 'asset')}`}</button>
      </div>
    </form>
  </Dialog>;
}
