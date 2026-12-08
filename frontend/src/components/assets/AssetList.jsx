import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Ellipsis, Trash2 } from 'lucide-react';
import { useHref } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { canDeleteAsset, canDownloadAsset } from '../../auth/assetPermissions';
import { assetService, saveDownload } from '../../services/assetService';
import { getApiError } from '../../services/api';
import { getAssetDisplayName } from '../../utils/assetDisplayName';
import { formatBytes, formatDate, formatDateTime } from '../../utils/formatters';
import AssetTypeIcon from './AssetTypeIcon';
import { spriteConfig } from '../../utils/spriteSheet';
import AssetActionPopover from './AssetActionPopover';
import AssetResultLink from './AssetResultLink';
import AssetMatch from './AssetMatch';
import { pageCountLabel, pdfPageCount } from '../../utils/pdfAssets';
import AssetHoverPreview, { supportsHoverPreview } from './AssetHoverPreview';
import TrashAssetDialog from './TrashAssetDialog';
import { defaultAssetDirection } from './AssetViewControls';

const optionClass = 'block w-full rounded px-3 py-2 text-left text-sm text-zinc-200 hover:bg-white/[0.08]';

function SortColumn({ field, sort, direction, onSort, className, children }) {
  const selected = field === sort;
  const Icon = direction === 'asc' ? ArrowUp : ArrowDown;
  const next = selected ? (direction === 'asc' ? 'desc' : 'asc') : defaultAssetDirection(field);
  return <th scope="col" className={className} aria-sort={selected ? (direction === 'asc' ? 'ascending' : 'descending') : undefined}>
    <button className="asset-list-sort" type="button" onClick={() => onSort(field, next)}>
      {children}{selected && <Icon size={13} aria-hidden="true" />}
    </button>
  </th>;
}

function AssetRowActions({ asset, user, report, onTrash }) {
  const href = useHref(`/assets/${asset.id}`);
  const [busy, setBusy] = useState(false);
  const name = getAssetDisplayName(asset);
  async function download(main) {
    setBusy(true);
    try {
      saveDownload(await assetService.download(asset.id, { main, filename: asset.originalname }));
    } catch (error) {
      report(getApiError(error, 'Download failed.'), true);
    } finally {
      setBusy(false);
    }
  }
  return <AssetActionPopover alignRight className="asset-row-action" label={<Ellipsis size={17} aria-hidden="true" />}
    ariaLabel={`Actions for ${name}`}>
    {close => <>
      {canDownloadAsset(user, asset) && <>
        <button className={optionClass} disabled={busy} type="button" onClick={() => { close(); download(false); }}>
          {asset.package ? 'Download ZIP' : 'Download file'}
        </button>
        {asset.package && <button className={optionClass} disabled={busy} type="button"
          onClick={() => { close(); download(true); }}>Original main file</button>}
      </>}
      <a className={optionClass} href={href} target="_blank" rel="noopener noreferrer" onClick={close}>Open in new tab</a>
      {navigator.clipboard?.writeText && <button className={optionClass} type="button" onClick={async () => {
        close();
        try {
          await navigator.clipboard.writeText(new URL(href, window.location.href).href);
          report('Link copied.');
        } catch {
          report('Could not copy the asset link.', true);
        }
      }}>Copy link</button>}
      {user?.team?.governanceEnabled === true && canDeleteAsset(user, asset) && (
        <button className={optionClass + ' flex items-center gap-2 text-red-200'} type="button"
          onClick={() => { close(); onTrash(asset); }}>
          <Trash2 size={15} aria-hidden="true" />Move to Recycle Bin
        </button>
      )}
    </>}
  </AssetActionPopover>;
}

function AssetRow({ asset, user, showMatches, report, onTrash, onPreview, onDismissPreview, previewOpen, selection, drag }) {
  const name = getAssetDisplayName(asset);
  const extension = asset.originalname?.match(/\.([^.]+)$/)?.[1]?.toUpperCase() || '—';
  const split = name.length > 16 ? name.length - 14 : name.length;
  return <tr className={showMatches && asset.matches?.length ? 'asset-row asset-row-with-match' : 'asset-row'}
    data-preview-open={previewOpen || undefined} aria-selected={selection ? selection.selected : undefined}>
    {selection && <td className="asset-list-select"><input type="checkbox" className="h-4 w-4 accent-violet-500" aria-label={`Select ${name}`} checked={selection.selected} onChange={() => {}} onClick={selection.onToggle} /></td>}
    <td>
      <AssetResultLink asset={asset} className="asset-row-link" onSelect={selection?.onToggle}
        {...(drag?.canDrag(asset) ? { draggable: true, onDragStart: event => { onDismissPreview(event.currentTarget.closest('tr')); drag.onDragStart(event, asset); }, onDragEnd: drag.onDragEnd } : {})} label={selection ? `${selection.selected ? 'Deselect' : 'Select'} ${name}` : undefined}
        onPointerEnter={event => {
          if (event.pointerType === 'mouse') onPreview(asset, event.currentTarget.closest('tr'));
        }}
        onPointerLeave={event => onDismissPreview(event.currentTarget.closest('tr'))}
        onFocus={event => {
          if (event.currentTarget.matches(':focus-visible')) onPreview(asset, event.currentTarget.closest('tr'));
        }}
        onBlur={event => onDismissPreview(event.currentTarget.closest('tr'))}>
        <AssetTypeIcon asset={asset} size={16} />
        <span className="asset-row-name" aria-hidden="true">
          <span className="truncate">{name.slice(0, split)}</span><span className="asset-row-tail">{name.slice(split)}</span>
        </span>
        <span className="asset-row-tooltip" aria-hidden="true">
          {name}{asset.uploadedAt && <span className="block text-zinc-400">{formatDateTime(asset.uploadedAt)}</span>}
        </span>
      </AssetResultLink>
      {showMatches && asset.matches?.length > 0 && <div className="asset-match-mobile"><AssetMatch asset={asset} /></div>}
    </td>
    <td className="asset-list-type">{extension}{spriteConfig(asset) && <span className="block text-xs normal-case text-zinc-400">Sprite sheet</span>}{pdfPageCount(asset) && <span className="block text-xs normal-case text-zinc-400">{pageCountLabel(pdfPageCount(asset))}</span>}</td>
    <td className="asset-list-size">{formatBytes(asset.package?.totalSize ?? asset.size)}</td>
    <td className="asset-list-date" title={formatDateTime(asset.uploadedAt)}>{formatDate(asset.uploadedAt)}</td>
    {showMatches && <td className="asset-list-match"><AssetMatch asset={asset} /></td>}
    <td className="asset-list-action"><AssetRowActions asset={asset} user={user} report={report} onTrash={onTrash} /></td>
  </tr>;
}

export default function AssetList({ assets, sort, direction, onSort, onTrashed, showMatches = false, selection, drag }) {
  const { user } = useAuth();
  const [notice, setNotice] = useState(null);
  const [trashAsset, setTrashAsset] = useState(null);
  const [preview, setPreview] = useState(null);
  const pending = useRef(null);
  const sortProps = { sort, direction, onSort };

  const dismissPreview = useCallback(anchor => {
    if (!pending.current || (anchor && pending.current.anchor !== anchor)) return;
    clearTimeout(pending.current.timer);
    pending.current = null;
    setPreview(null);
  }, []);

  function schedulePreview(asset, anchor) {
    if (pending.current?.anchor === anchor) return;
    dismissPreview();
    if (!supportsHoverPreview(asset)) return;
    const timer = setTimeout(() => setPreview({ asset, anchor }), 300);
    pending.current = { anchor, timer };
  }

  useEffect(() => {
    const dismiss = () => dismissPreview();
    const escape = event => { if (event.key === 'Escape') dismiss(); };
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    window.addEventListener('blur', dismiss);
    window.addEventListener('keydown', escape);
    return () => {
      clearTimeout(pending.current?.timer);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('keydown', escape);
    };
  }, [dismissPreview]);

  return <>
    <table className="asset-list" aria-label={showMatches ? 'Matching assets' : 'Assets'} onPointerDown={() => dismissPreview()}>
      <thead><tr>
        {selection?.active && <th scope="col" className="asset-list-select"><input type="checkbox" className="h-4 w-4 accent-violet-500" aria-label="Select all on this page"
          checked={assets.length > 0 && assets.every(asset => selection.isSelected(asset.id))} onChange={event => selection.setPage(assets, event.target.checked)} /></th>}
        <SortColumn field="name" {...sortProps}>Name</SortColumn>
        <th scope="col" className="asset-list-type">Format</th>
        <SortColumn field="size" className="asset-list-size" {...sortProps}>Size</SortColumn>
        <SortColumn field="newest" className="asset-list-date" {...sortProps}>Uploaded</SortColumn>
        {showMatches && <th scope="col" className="asset-list-match">Matched by</th>}
        <th scope="col" className="asset-list-action"><span className="sr-only">Actions</span></th>
      </tr></thead>
      <tbody>{assets.map(asset => <AssetRow key={asset.id} asset={asset} user={user} showMatches={showMatches} onTrash={setTrashAsset} drag={drag}
        selection={selection?.active ? { selected: selection.isSelected(asset.id), onToggle: event => selection.toggle(asset, event, assets) } : undefined}
        onPreview={schedulePreview} onDismissPreview={dismissPreview} previewOpen={preview?.asset.id === asset.id}
        report={(text, error = false) => setNotice({ text, error })} />)}</tbody>
    </table>
    {preview && <AssetHoverPreview key={preview.asset.id} asset={preview.asset} anchor={preview.anchor} onUnavailable={dismissPreview} />}
    {notice && <p className={notice.error ? 'mt-2 text-sm text-red-200' : 'mt-2 text-sm text-zinc-300'}
      role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
    {trashAsset && <TrashAssetDialog asset={trashAsset} userId={user?.id} onClose={() => setTrashAsset(null)} onTrashed={() => {
      setTrashAsset(null);
      window.dispatchEvent(new Event('aether:notifications-changed'));
      onTrashed();
    }} />}
  </>;
}

export function AssetListSkeleton() {
  return <div role="status" aria-label="Loading assets" className="asset-list-skeleton">
    <div className="asset-list-skeleton-heading" />
    {Array.from({ length: 12 }, (_, index) => <div className="asset-row-skeleton" key={index} aria-hidden="true">
      <span /><span /><span />
    </div>)}
  </div>;
}
