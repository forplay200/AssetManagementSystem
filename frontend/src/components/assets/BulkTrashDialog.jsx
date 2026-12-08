import { useEffect, useState } from 'react';
import Dialog from '../common/Dialog';
import { assetService } from '../../services/assetService';
import { getApiError } from '../../services/api';
import { getAssetDisplayName } from '../../utils/assetDisplayName';

const count = (number, word) => `${number} ${word}${number === 1 ? '' : 's'}`;
const lockMessage = lock => (lock.own ? 'You have an editing session open for this asset. Finish or cancel it on the asset page first.' : `${lock.holderName} is editing this asset.`);

// Moves the selected assets this member may delete to the recycle bin, then lists any that were skipped and why.
export default function BulkTrashDialog({ assets, skipped = 0, userId, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  // Assets someone is editing are found when the dialog opens, so they are listed before the move instead of failing in it.
  const [locks, setLocks] = useState(null);
  useEffect(() => {
    let active = true;
    assetService.bulkLockStatus(assets.map(asset => asset.id))
      .then(found => { if (active) setLocks(found || []); }, () => { if (active) setLocks([]); });
    return () => { active = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const checking = locks === null;
  const locked = new Map((locks || []).map(lock => [lock.id, lock]));
  const movable = assets.filter(asset => !locked.has(asset.id));
  const others = movable.filter(asset => Number(asset.userId) !== Number(userId));
  const submit = async event => {
    event.preventDefault();
    if (busy || checking || !movable.length) return;
    setBusy(true); setError('');
    try { setResult(await assetService.bulkTrash(movable.map(asset => asset.id), reason.trim())); }
    catch (requestError) { setError(getApiError(requestError, 'The selected assets could not be moved.')); }
    finally { setBusy(false); }
  };
  const nameOf = id => getAssetDisplayName(assets.find(asset => asset.id === id) || { originalname: `Asset ${id}` });

  if (result) {
    const notMoved = [...[...locked.values()].map(lock => ({ id: lock.id, message: lockMessage(lock) })), ...result.results.filter(item => item.status !== 'trashed')];
    return <Dialog open title={`Moved ${count(result.trashed, 'asset')} to the recycle bin`}
      description={notMoved.length ? `${count(notMoved.length, 'asset')} could not be moved:` : 'You can restore them from the recycle bin within 7 days.'} onClose={() => onDone(result)}>
      {notMoved.length > 0 && <ul className="max-h-48 space-y-1 overflow-y-auto text-sm text-amber-200">
        {notMoved.map(item => <li key={item.id}><span className="font-medium text-zinc-100">{nameOf(item.id)}</span>: {item.message}</li>)}
      </ul>}
      <div className="mt-4 flex justify-end"><button type="button" className="primary-button" onClick={() => onDone(result)}>Done</button></div>
    </Dialog>;
  }

  return <Dialog open title={`Move ${count(movable.length, 'asset')} to the recycle bin?`}
    description={`They will be hidden from the library and are normally recoverable for 7 days.${skipped ? ` ${skipped === 1 ? '1 other selected asset is' : `${skipped} other selected assets are`} not yours to delete and will stay.` : ''}`} busy={busy} onClose={onClose}>
    <form onSubmit={submit} className="space-y-4">
      {checking && <p role="status" className="text-xs text-zinc-400">Checking whether anyone is editing these assets…</p>}
      {locked.size > 0 && <div className="rounded border border-amber-400/20 bg-amber-400/[0.08] p-3 text-sm text-amber-200">
        <p className="font-medium">{count(locked.size, 'asset')} {locked.size === 1 ? 'is' : 'are'} being edited and will be skipped:</p>
        <ul className="mt-1 max-h-32 space-y-0.5 overflow-y-auto">
          {[...locked.values()].map(lock => <li key={lock.id}><span className="text-zinc-100">{nameOf(lock.id)}</span>: {lockMessage(lock)}</li>)}
        </ul>
      </div>}
      {!checking && !movable.length && <p className="text-sm text-zinc-300">Nothing can be moved right now. Try again when editing has finished.</p>}
      {others.length > 0 && <p className="text-sm text-zinc-300">{others.length === 1 ? '1 of them belongs' : `${others.length} of them belong`} to other members. They will be notified and can restore their assets by objecting.</p>}
      {movable.length > 0 && <label className="block"><span className="label">Deletion reason {others.length ? '(required for other members’ assets)' : '(optional)'}</span>
        <textarea className="input mt-2 min-h-24 w-full" maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} required={others.length > 0} disabled={busy} /></label>}
      {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="danger-button" disabled={busy || checking || !movable.length || (others.length > 0 && !reason.trim())}>{busy ? 'Moving…' : `Move ${count(movable.length, 'asset')}`}</button>
      </div>
    </form>
  </Dialog>;
}
