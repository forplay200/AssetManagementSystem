import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CircleCheck, LoaderCircle, RefreshCw } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import PageHeader from '../components/common/PageHeader';
import RenameDialog from '../components/common/RenameDialog';
import AssetThumbnail from '../components/assets/AssetThumbnail';
import NamingSuggestion, { isNamingDismissed } from '../components/assets/NamingSuggestion';
import { useAuth } from '../context/AuthContext';
import { canManageAsset } from '../auth/assetPermissions';
import { assetService } from '../services/assetService';
import { getApiError } from '../services/api';
import { renameWithSession } from '../services/renameWithSession';
import { getAssetDisplayName } from '../utils/assetDisplayName';
import useFolders from '../hooks/useFolders';
import { pathLabel } from '../utils/folders';

const readIds = value => [...new Set(String(value || '').split(',').map(Number).filter(id => Number.isSafeInteger(id) && id > 0))].slice(0, 50);
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const isNamed = asset => Boolean(asset.namingSuggestion?.names && Object.values(asset.namingSuggestion.names).includes(getAssetDisplayName(asset)));
const lockReason = lock => (lock.own ? 'Your editing session for this asset is open elsewhere. Finish or cancel it on the asset page first.' : `${lock.holderName || 'Another member'} is editing this asset.`);

// The suggested names for one upload, reviewed together instead of opening each asset page. Every suggestion is still
// applied one at a time, with the same permissions and edit lock as on the asset page; there is no "apply all".
export default function ReviewNamesPage() {
  const [params] = useSearchParams();
  const ids = useMemo(() => readIds(params.get('ids')), [params]);
  const { user } = useAuth();
  const folders = useFolders();
  const [state, setState] = useState({ loading: true, assets: [], error: '' });
  const [locks, setLocks] = useState(() => new Map());
  const [rows, setRows] = useState({});
  const [editing, setEditing] = useState(null);

  const load = useCallback(async (quiet = false) => {
    if (!ids.length) { setState({ loading: false, assets: [], error: '' }); return; }
    if (!quiet) setState(current => ({ ...current, loading: true, error: '' }));
    try {
      const [review, found] = await Promise.all([assetService.namingReview(ids), assetService.bulkLockStatus(ids).catch(() => [])]);
      setState({ loading: false, assets: review?.assets || [], error: '' });
      setLocks(new Map((found || []).map(lock => [lock.id, lock])));
    } catch (error) {
      setState(current => ({ ...current, loading: false, error: getApiError(error, 'The uploaded assets could not be loaded.') }));
    }
  }, [ids]);
  useEffect(() => { load(); }, [load]);

  // While any image is still being analysed, check again every few seconds so its suggestion appears by itself.
  const analysing = state.assets.filter(asset => asset.aiProcessing).length;
  useEffect(() => {
    if (!analysing) return undefined;
    const timer = setTimeout(() => load(true), 4000);
    return () => clearTimeout(timer);
  }, [analysing, load, state.assets]);

  const patchRow = (id, patch) => setRows(current => ({ ...current, [id]: { ...current[id], ...patch } }));
  const saved = renamed => setState(current => ({ ...current, assets: current.assets.map(item => (item.id === renamed.id ? { ...item, displayName: renamed.displayName } : item)) }));
  const applyName = async (asset, name) => {
    patchRow(asset.id, { busy: true, error: '' });
    try {
      const response = await renameWithSession(asset, name);
      saved(response?.asset || { id: asset.id, displayName: name });
      patchRow(asset.id, { busy: false });
    } catch (error) {
      patchRow(asset.id, { busy: false, error: getApiError(error, 'The name could not be saved.') });
      load(true);
    }
  };

  const named = state.assets.filter(isNamed).length;
  const description = state.loading ? 'Loading your upload…'
    : `${plural(state.assets.length, 'asset')} from your upload${named ? `, ${named} already named` : ''}. Apply, edit or dismiss each suggestion; original file names stay unchanged.`;

  const status = asset => {
    const row = rows[asset.id] || {};
    const lock = locks.get(asset.id);
    if (!canManageAsset(user, asset)) return <p className="text-sm text-zinc-400">View only. Only the uploader or a workspace owner can rename this asset.</p>;
    if (isNamed(asset)) return <p className="flex items-center gap-1.5 text-sm text-emerald-300"><CircleCheck size={15} aria-hidden="true" /> Named</p>;
    if (asset.namingSuggestion && (row.dismissed || isNamingDismissed(asset.id, asset.namingSuggestion))) return <p className="text-sm text-zinc-500">Suggestion dismissed.</p>;
    if (asset.namingSuggestion) {
      return <>
        <NamingSuggestion compact key={`${asset.id}:${asset.namingSuggestion.createdAt}`} assetId={asset.id} suggestion={asset.namingSuggestion}
          disabled={Boolean(row.busy) || Boolean(lock)} disabledReason={lock ? lockReason(lock) : undefined}
          onApply={name => applyName(asset, name)} onEdit={name => setEditing({ asset, name: name || getAssetDisplayName(asset) })}
          onDismiss={() => patchRow(asset.id, { dismissed: true })} />
        {lock && <p className="mt-1.5 text-xs text-amber-200">{lockReason(lock)}</p>}
        {row.busy && <p role="status" className="mt-1.5 text-xs text-zinc-400">Saving…</p>}
        {row.error && <p role="alert" className="mt-1.5 text-xs text-red-200">{row.error}</p>}
      </>;
    }
    if (asset.aiProcessing) return <p className="flex items-center gap-1.5 text-sm text-zinc-400"><LoaderCircle size={15} className="animate-spin" aria-hidden="true" /> Analysing…</p>;
    return <p className="text-sm text-zinc-500">No naming suggestion for this file.</p>;
  };

  return <>
    <PageHeader eyebrow="Upload" title="Review suggested names" description={description}
      actions={<Link to="/assets" className="secondary-button"><ArrowLeft size={16} aria-hidden="true" /> Library</Link>} />
    {analysing > 0 && <p role="status" className="mb-4 flex items-center gap-2 text-sm text-zinc-300"><LoaderCircle size={15} className="animate-spin" aria-hidden="true" /> {plural(analysing, 'image')} still being analysed. {analysing === 1 ? 'Its suggestion appears' : 'Their suggestions appear'} here when ready.</p>}
    {state.error && <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-200">
      <span>{state.error}</span><button type="button" className="flex items-center gap-2 font-medium" onClick={() => load()}><RefreshCw size={14} aria-hidden="true" /> Retry</button>
    </div>}
    {!state.loading && !state.error && !state.assets.length && <p className="panel p-6 text-sm text-zinc-400">There are no uploaded assets to review here. They may have been moved to the recycle bin.</p>}
    {state.assets.length > 0 && <ul aria-label="Uploaded assets" className="panel divide-y divide-white/[0.06]">
      {state.assets.map(asset => {
        const name = getAssetDisplayName(asset);
        return <li key={asset.id} className="flex flex-col gap-3 p-4 md:flex-row md:items-start">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="relative grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded border border-white/[0.08] bg-zinc-950"><AssetThumbnail asset={asset} name={name} /></div>
            <div className="min-w-0">
              <Link to={`/assets/${asset.id}`} className="block truncate text-sm font-medium text-zinc-100 hover:underline">{name}</Link>
              <p className="truncate text-xs text-zinc-500">{asset.originalname && asset.originalname !== name ? `${asset.originalname} · ` : ''}{asset.folderId ? pathLabel(folders.pathOf(asset.folderId)) : 'Unfiled'}</p>
            </div>
          </div>
          <div className="min-w-0 md:w-[440px] md:shrink-0">{status(asset)}</div>
        </li>;
      })}
    </ul>}
    {editing && <RenameDialog title="Rename asset" initialName={editing.name} currentName={getAssetDisplayName(editing.asset)} sourceName={editing.asset.originalname} extension={(editing.asset.originalname || '').match(/\.[A-Za-z0-9]+$/)?.[0] || ''} maxLength={200}
      onClose={() => setEditing(null)} onSave={async name => { const response = await renameWithSession(editing.asset, name); saved(response?.asset || { id: editing.asset.id, displayName: name }); }} />}
  </>;
}
