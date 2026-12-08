import { useState } from 'react';
import { Copy, Download, FolderInput, LoaderCircle, Trash2, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { canDeleteAsset, canDownloadAsset, canManageAsset } from '../../auth/assetPermissions';
import { hasPermission } from '../../auth/permissions';
import MoveToFolderDialog from '../folders/MoveToFolderDialog';
import { getApiError } from '../../services/api';
import { assetService, saveDownload } from '../../services/assetService';
import BulkTrashDialog from './BulkTrashDialog';

const MAX_ASSETS = 50;
const MAX_BYTES = 500 * 1024 * 1024;
const sizeOf = asset => Number(asset.package?.totalSize ?? asset.size ?? 0);
const count = (number, word) => `${number} ${word}${number === 1 ? '' : 's'}`;

// Shown while assets are selected. Each action counts only the selected assets this member may use it on.
// folders is the page's useFolders() result; without it the bar offers no Move to folder.
export default function BulkActionBar({ selected, onClear, onTrashed, folders, onMoved }) {
  const { user } = useAuth();
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null);
  const [trashing, setTrashing] = useState(false);
  const [moving, setMoving] = useState(false);
  const canOrganise = hasPermission(user?.teamRole, 'manageMetadata');
  const movable = folders && canOrganise ? selected.filter(asset => canManageAsset(user, asset)) : [];
  const downloadable = selected.filter(asset => canDownloadAsset(user, asset));
  const deletable = user?.team?.governanceEnabled === true ? selected.filter(asset => canDeleteAsset(user, asset)) : [];
  const bytes = downloadable.reduce((sum, asset) => sum + sizeOf(asset), 0);
  const downloadProblem = downloadable.length > MAX_ASSETS ? `Download up to ${MAX_ASSETS} assets at a time.`
    : bytes > MAX_BYTES ? 'The selected assets add up to more than 500 MB. Download fewer at a time.' : '';
  const share = part => (part.length === selected.length ? `${part.length}` : `${part.length} of ${selected.length}`);

  const copyLinks = async () => {
    try {
      await navigator.clipboard.writeText(selected.map(asset => `${window.location.origin}/assets/${asset.id}`).join('\n'));
      setMessage({ text: `Copied ${count(selected.length, 'link')}.` });
    } catch {
      setMessage({ text: 'The links could not be copied. The browser blocked clipboard access.', error: true });
    }
  };
  const download = async () => {
    if (!downloadable.length || downloadProblem || busy) return;
    setBusy('download'); setMessage(null);
    try {
      saveDownload(await assetService.bulkDownload(downloadable.map(asset => asset.id)));
      setMessage({ text: `Downloaded ${count(downloadable.length, 'asset')} as a ZIP.` });
    } catch (error) {
      setMessage({ text: getApiError(error, 'The selected assets could not be downloaded.'), error: true });
    } finally { setBusy(''); }
  };

  return <>
    <div role="region" aria-label="Selected assets" className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-zinc-950/95 px-4 py-3 shadow-2xl backdrop-blur sm:inset-x-auto sm:bottom-6 sm:right-6 sm:max-w-[min(720px,calc(100vw-3rem))] sm:rounded-lg sm:border">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-sm font-medium text-zinc-100">{selected.length} selected</p>
        <button type="button" className="secondary-button h-9 px-3" onClick={copyLinks}><Copy size={14} aria-hidden="true" /> Copy links</button>
        {downloadable.length > 0 && <button type="button" className="secondary-button h-9 px-3" disabled={Boolean(busy) || Boolean(downloadProblem)} onClick={download}>
          {busy === 'download' ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> : <Download size={14} aria-hidden="true" />} Download ZIP ({share(downloadable)})
        </button>}
        {movable.length > 0 && <button type="button" className="secondary-button h-9 px-3" disabled={Boolean(busy)} onClick={() => setMoving(true)}>
          <FolderInput size={14} aria-hidden="true" /> Move to folder ({share(movable)})
        </button>}
        {deletable.length > 0 && <button type="button" className="danger-button h-9 px-3" disabled={Boolean(busy)} onClick={() => setTrashing(true)}>
          <Trash2 size={14} aria-hidden="true" /> Move to recycle bin ({share(deletable)})
        </button>}
        <button type="button" className="icon-action" onClick={onClear} aria-label="Clear selection"><X size={16} aria-hidden="true" /></button>
      </div>
      {downloadProblem && <p className="mt-2 text-xs text-amber-200">{downloadProblem}</p>}
      {message && <p role={message.error ? 'alert' : 'status'} className={`mt-2 text-xs ${message.error ? 'text-red-200' : 'text-emerald-200'}`}>{message.text}</p>}
    </div>
    {moving && <MoveToFolderDialog tree={folders} assets={movable} skipped={selected.length - movable.length} canCreate={canOrganise} onClose={() => setMoving(false)}
      onMoved={result => { setMoving(false); onMoved?.(result); }} />}
    {trashing && <BulkTrashDialog assets={deletable} skipped={selected.length - deletable.length} userId={user?.id} onClose={() => setTrashing(false)}
      onDone={result => { setTrashing(false); window.dispatchEvent(new Event('aether:notifications-changed')); onTrashed?.(result); }} />}
  </>;
}
