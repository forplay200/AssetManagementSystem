import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronDown, Download, Folder, FolderOpen, FolderSearch, Inbox, ListChecks, Plus, RefreshCw, Search, Undo2, X } from 'lucide-react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import AssetGrid, { AssetGridSkeleton } from '../components/assets/AssetGrid';
import AssetList, { AssetListSkeleton } from '../components/assets/AssetList';
import AssetViewControls, { AssetSortControls, readAssetSort, writeAssetSort } from '../components/assets/AssetViewControls';
import { useAssetView } from '../hooks/useAssetView';
import useAssetSelection from '../hooks/useAssetSelection';
import useFolders from '../hooks/useFolders';
import BulkActionBar from '../components/assets/BulkActionBar';
import FolderTree from '../components/folders/FolderTree';
import FolderBreadcrumb from '../components/folders/FolderBreadcrumb';
import EmptyState from '../components/common/EmptyState';
import PageHeader from '../components/common/PageHeader';
import { assetService, saveDownload } from '../services/assetService';
import { getApiError } from '../services/api';
import { usePermissions } from '../hooks/usePermissions';
import { MAX_FOLDER_DEPTH, UNFILED, pathLabel } from '../utils/folders';
import { useAuth } from '../context/AuthContext';
import { canManageAsset } from '../auth/assetPermissions';
import { folderService } from '../services/folderService';
import { currentDrag, endDrag, startDrag } from '../utils/folderDrag';
import { editingNote } from '../utils/editingNote';

import { assetTypeOptions, legacyTextOption } from '../utils/textAssets';

// ?folder= is a folder ID or "unfiled"; without it the library shows every asset, as before folders existed.
const readFolder = value => (value === UNFILED ? UNFILED : Number(value) > 0 ? Number(value) : null);
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const toastClass = error => `pointer-events-auto flex w-full items-center gap-3 rounded-lg border bg-zinc-900 px-4 py-3 text-sm shadow-2xl sm:w-[min(560px,calc(100vw-3rem))] ${error ? 'border-red-400/30 text-red-200' : 'border-violet-400/30 text-zinc-100'}`;

const assetTypes = [
  ['', 'All types'],
  ['image', 'Images'],
  ['model', '3D models'],
  ['audio', 'Audio'],
  ['video', 'Videos'],
  ['text', 'Scripts & data'],
];

const assetSorts = [
  ['newest', 'Newest upload'],
  ['name', 'Name (A–Z)'],
  ['size', 'Largest file first'],
];

export default function AssetsPage() {
  const { can } = usePermissions();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const sequence = useRef(0);
  const restored = useRef(false);
  const assetTypes = params.get('type') === 'text' ? [...assetTypeOptions, legacyTextOption] : assetTypeOptions;
  const type = assetTypes.find(([value]) => value === params.get('type'))?.[0] || '';
  const { sort, direction } = readAssetSort(params);
  const filename = params.get('filename')?.trim() || '';
  const folder = readFolder(params.get('folder'));
  const subfolders = typeof folder === 'number' && params.get('subfolders') === '1';
  const tree = useFolders();
  const [foldersOpen, setFoldersOpen] = useState(false);
  const selection = useAssetSelection(`${type}|${filename}|${sort}|${direction}|${folder}|${subfolders}`);
  const { view, page, pageSize, key, resultsRef, changeView, changePage, keepView, restoreAnchor } = useAssetView(params, setParams);
  const [searchInput, setSearchInput] = useState(filename);
  const [state, setState] = useState({ loading: true, data: [], total: 0, page: 1, totalPages: 1, error: '' });
  // A list upload arrives here with how many assets it added; the message can be dismissed.
  const [dismissedUpload, setDismissedUpload] = useState(null);
  const uploadedCount = Number(location.state?.uploadedCount) || 0;
  // Images from a list upload get naming suggestions after analysis; they can be reviewed together.
  const reviewIds = Array.isArray(location.state?.reviewIds) ? location.state.reviewIds : [];
  const searchTerm = searchInput.trim();
  const searchPending = searchTerm !== filename;
  const filtered = Boolean(filename || type);
  const loading = state.loading || state.key !== key;
  const missingFolder = typeof folder === 'number' && !tree.loading && !tree.error && !tree.byId.has(folder);
  const folderPath = typeof folder === 'number' ? tree.pathOf(folder) : [];
  const folderLabel = folder === UNFILED ? 'Unfiled' : folder === null ? 'All assets' : pathLabel(folderPath);
  const subfolderList = typeof folder === 'number' ? tree.childrenOf(folder) : [];
  const showSubfolders = subfolderList.length > 0 && !filtered && !subfolders && page === 1;
  const uploadHref = typeof folder === 'number' ? `/upload?folder=${folder}` : '/upload';
  const canManageFolders = can('manageMetadata');
  const nestedCount = typeof folder === 'number' ? tree.descendantCount(folder) : 0;
  const folderTotal = typeof folder === 'number' ? (tree.byId.get(folder)?.assetCount || 0) + nestedCount : 0;
  const canDownload = can('downloadAsset');
  // A folder ZIP can take a while to prepare, so the page says which one is on its way.
  const [folderDownload, setFolderDownload] = useState({ id: null, name: '', error: '' });
  const { user } = useAuth();
  // Drag and drop: the row under the pointer, whether a folder (not assets) is being dragged, and the last move's result.
  const [dropTarget, setDropTarget] = useState(undefined);
  const [draggingFolder, setDraggingFolder] = useState(false);
  const [moveNotice, setMoveNotice] = useState(null);
  // Results float above the page as a toast, so the library never jumps when one appears. A success fades after a few
  // seconds (longer when it offers Undo) unless the pointer or keyboard focus is on it; errors stay until dismissed.
  const [noticeHeld, setNoticeHeld] = useState(false);
  useEffect(() => {
    if (!moveNotice || moveNotice.error || moveNotice.busy || noticeHeld) return undefined;
    const timer = setTimeout(() => setMoveNotice(null), moveNotice.undo ? 8000 : 4000);
    return () => clearTimeout(timer);
  }, [moveNotice, noticeHeld]);

  const load = useCallback(async () => {
    const request = ++sequence.current;
    setState((current) => ({ ...current, loading: true, error: '' }));
    try {
      const result = await assetService.search({
        page, pageSize, ...(type && { type }), ...(filename && { filename }), ...(params.has('sort') && { sort }),
        ...(params.has('direction') && { sort, direction }),
        ...(folder !== null && { folderId: folder }), ...(subfolders && { subfolders: 'true' }),
      });
      if (request !== sequence.current) return;
      setState({ key, loading: false, data: result.data || [], total: result.totalItems || 0, page: result.currentPage || page, totalPages: result.totalPages || 1, error: '' });
    } catch (error) {
      if (request !== sequence.current) return;
      setState((current) => ({ ...current, key, loading: false, error: getApiError(error, 'Unable to load the asset repository.') }));
    }
  }, [direction, filename, folder, key, page, pageSize, params, sort, subfolders, type]);

  useEffect(() => { const counter = sequence; load(); return () => { counter.current++; }; }, [load]);
  useEffect(() => {
    if (loading || state.error) return;
    if (page > state.totalPages) { changePage(state.totalPages); return; }
    if (!restored.current && Number.isFinite(location.state?.restoreScroll)) { window.scrollTo?.(0, location.state.restoreScroll); restored.current = true; }
    restoreAnchor();
  }, [loading, location.state, restoreAnchor, page, state.totalPages, state.error, changePage]);

  const updateCriteria = useCallback((changes, options) => {
    const criteria = { type, filename, sort, direction, folder, subfolders, ...changes };
    const next = keepView(new URLSearchParams());
    if (criteria.folder !== null && criteria.folder !== undefined) next.set('folder', String(criteria.folder));
    if (criteria.subfolders && typeof criteria.folder === 'number') next.set('subfolders', '1');
    if (criteria.type) next.set('type', criteria.type);
    if (criteria.filename) next.set('filename', criteria.filename);
    writeAssetSort(next, criteria.sort, criteria.direction);
    if (next.toString() !== params.toString()) setParams(next, options);
  }, [direction, filename, folder, keepView, params, setParams, sort, subfolders, type]);

  useEffect(() => {
    setSearchInput(current => current.trim() === filename ? current : filename);
  }, [filename]);
  useEffect(() => {
    if (!searchPending) return;
    const timer = setTimeout(() => updateCriteria({ filename: searchTerm }, { replace: true }), 300);
    return () => clearTimeout(timer);
  }, [searchPending, searchTerm, updateCriteria]);

  const onSort = (nextSort, nextDirection) => updateCriteria({ sort: nextSort, direction: nextDirection, filename: searchTerm });
  const clearFilters = () => {
    setSearchInput('');
    updateCriteria({ filename: '', type: '' });
  };
  const openFolder = value => {
    setFoldersOpen(false);
    updateCriteria({ folder: value, subfolders: false, filename: searchTerm });
  };
  // After a folder is created, open it; after the open folder is deleted, go up one level.
  const onFoldersChanged = ({ created, deleted, moved } = {}) => {
    tree.refresh();
    if (created) openFolder(created.id);
    else if (deleted && deleted.id === folder) openFolder(deleted.parentId ?? null);
    if (moved) {
      setMoveNotice({ text: `Moved “${moved.folder.name}” to ${moved.to === null ? 'the top level' : pathLabel(tree.pathOf(moved.to))}.`,
        undo: async () => { await folderService.move(moved.folder.id, moved.from); tree.refresh(); } });
    }
  };
  const refreshAll = () => { load(); tree.refresh(); };
  const downloadFolder = async target => {
    if (!target || folderDownload.id) return;
    setFolderDownload({ id: target.id, name: target.name, error: '' });
    try {
      saveDownload(await assetService.folderDownload(target.id));
      setFolderDownload({ id: null, name: '', error: '' });
    } catch (error) {
      setFolderDownload({ id: null, name: '', error: getApiError(error, `“${target.name}” could not be downloaded.`) });
    }
  }, [filename, page, sort, type]);

  // Drag and drop. Assets (one, or every selected one) go to a folder or Unfiled; a folder goes into another folder or to
  // the top level ("top"). Drop targets only accept what can really move there, so the pointer shows where a drop works.
  const toParent = value => (value === 'top' || value === UNFILED ? null : value);
  const canDragAsset = asset => canManageFolders && canManageAsset(user, asset);
  const startAssetDrag = (event, asset) => {
    const pool = selection.active && selection.isSelected(asset.id) ? selection.selected : [asset];
    const movable = pool.filter(item => canManageAsset(user, item));
    if (!canManageFolders || !movable.length) { event.preventDefault(); return; }
    setMoveNotice(null);
    startDrag(event, { kind: 'assets', assets: movable, skipped: pool.length - movable.length }, `Move ${plural(movable.length, 'asset')}`);
  };
  const stopDrag = () => { endDrag(); setDraggingFolder(false); setDropTarget(undefined); };
  const folderDragProps = item => (canManageFolders ? {
    draggable: true,
    onDragStart: event => { event.stopPropagation(); setMoveNotice(null); setDraggingFolder(true); startDrag(event, { kind: 'folder', folder: item }, `Move “${item.name}”`); },
    onDragEnd: stopDrag,
  } : {});
  const canDropOn = value => {
    const drag = currentDrag();
    if (!drag) return false;
    if (drag.kind === 'assets') return value !== 'top' && drag.assets.some(asset => (asset.folderId ?? null) !== toParent(value));
    if (value === UNFILED) return false;
    const moving = drag.folder;
    const to = toParent(value);
    if (to === (moving.parentId ?? null)) return false;
    if (to !== null && (to === moving.id || tree.pathOf(to).some(item => item.id === moving.id))) return false;
    return (to === null ? 0 : tree.pathOf(to).length) + tree.heightOf(moving.id) <= MAX_FOLDER_DEPTH;
  };
  const describeTarget = value => (value === UNFILED ? 'Unfiled' : value === 'top' ? 'the top level' : pathLabel(tree.pathOf(value)));
  const dropOn = async value => {
    const drag = currentDrag();
    const allowed = canDropOn(value);
    stopDrag();
    if (!drag || !allowed) return;
    const to = toParent(value);
    const where = describeTarget(value);
    try {
      if (drag.kind === 'assets') {
        const assets = drag.assets.filter(asset => (asset.folderId ?? null) !== to);
        const result = await assetService.bulkMove(assets.map(asset => asset.id), to);
        const movedIds = new Set(result.results.filter(item => item.status === 'moved').map(item => item.id));
        const moved = assets.filter(asset => movedIds.has(asset.id));
        const skipped = drag.skipped + result.results.filter(item => item.status === 'skipped').length;
        selection.clear();
        refreshAll();
        const skippedText = skipped ? ` ${plural(skipped, 'selected asset')} ${skipped === 1 ? 'was' : 'were'} not moved: only the uploader or a workspace owner can move ${skipped === 1 ? 'it' : 'them'}.` : '';
        if (!moved.length) { setMoveNotice({ error: true, text: `Nothing was moved.${skippedText}` }); return; }
        const locks = await Promise.resolve(assetService.bulkLockStatus?.(moved.map(asset => asset.id))).catch(() => []);
        const editingText = editingNote(locks, moved.length) ? ` ${editingNote(locks, moved.length)}` : '';
        setMoveNotice({ text: `Moved ${plural(moved.length, 'asset')} to ${where}.${editingText}${skippedText}`, undo: async () => {
          const groups = new Map();
          moved.forEach(asset => { const back = asset.folderId ?? null; groups.set(back, [...(groups.get(back) || []), asset.id]); });
          for (const [back, ids] of groups) await assetService.bulkMove(ids, back);
          refreshAll();
        } });
      } else {
        const from = drag.folder.parentId ?? null;
        await folderService.move(drag.folder.id, to);
        tree.refresh();
        setMoveNotice({ text: `Moved “${drag.folder.name}” to ${where}.`, undo: async () => { await folderService.move(drag.folder.id, from); tree.refresh(); } });
      }
    } catch (error) {
      setMoveNotice({ error: true, text: getApiError(error, 'The move could not be completed.') });
    }
  };
  const dropProps = value => ({
    onDragOver: event => {
      if (!canDropOn(value)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      setDropTarget(value);
    },
    onDragLeave: event => { if (!event.currentTarget.contains(event.relatedTarget)) setDropTarget(target => (target === value ? undefined : target)); },
    onDrop: event => { event.preventDefault(); event.stopPropagation(); dropOn(value); },
  });
  const undoMove = async () => {
    const undo = moveNotice?.undo;
    if (!undo) return;
    setMoveNotice({ text: 'Undoing…', busy: true });
    try { await undo(); setMoveNotice({ text: 'Move undone.' }); }
    catch (error) { setMoveNotice({ error: true, text: getApiError(error, 'The move could not be undone.') }); }
  };
  // A drag that ends anywhere (even outside a target) clears the highlight.
  useEffect(() => {
    const clear = () => { endDrag(); setDraggingFolder(false); setDropTarget(undefined); };
    window.addEventListener('dragend', clear);
    return () => window.removeEventListener('dragend', clear);
  }, []);
  const assetDrag = { canDrag: canDragAsset, onDragStart: startAssetDrag, onDragEnd: stopDrag };

  const description = loading ? 'Loading assets…'
    : folder === null ? `${state.total} ${state.total === 1 ? 'asset' : 'assets'} ${filtered ? 'matching your filters' : 'available across your workspace'}.`
      : `${plural(state.total, 'asset')} in ${folderLabel}${subfolders ? ' and its subfolders' : ''}${filtered ? ' matching your filters' : ''}.${nestedCount && !subfolders && !filtered ? ` ${nestedCount} more in its subfolders.` : ''}`;

  return (
    <>
      <PageHeader
        eyebrow="Repository"
        title="Asset Library"
        description={description}
        actions={can('uploadAsset') && <Link to={uploadHref} className="primary-button"><Plus size={17} /> Upload asset</Link>}
      />
      {uploadedCount > 0 && dismissedUpload !== location.key && <div className="mb-4 flex items-center gap-2 rounded border border-emerald-400/20 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-200">
        <CheckCircle2 size={16} className="shrink-0" aria-hidden="true" />
        <p role="status" className="min-w-0 flex-1">{uploadedCount} {uploadedCount === 1 ? 'asset' : 'assets'} uploaded. AI analysis continues in the background.</p>
        {reviewIds.length > 0 && <Link to={`/assets/review-names?ids=${reviewIds.join(',')}`} className="secondary-button h-8 shrink-0 px-3 text-xs">Review suggested names</Link>}
        <button type="button" className="icon-action shrink-0" onClick={() => setDismissedUpload(location.key)} aria-label="Dismiss upload message"><X size={15} aria-hidden="true" /></button>
      </div>}
      <div className="grid gap-5 lg:grid-cols-[232px_minmax(0,1fr)] lg:items-start">
        <aside className="min-w-0 lg:sticky lg:top-4">
          <button type="button" className="secondary-button mb-3 w-full justify-between lg:hidden" aria-expanded={foldersOpen} aria-controls="library-folders" onClick={() => setFoldersOpen(open => !open)}>
            <span className="flex min-w-0 items-center gap-2"><FolderOpen size={16} aria-hidden="true" /><span className="truncate">{folderLabel}</span></span>
            <ChevronDown size={15} className={`shrink-0 transition ${foldersOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          <div id="library-folders" className={`${foldersOpen ? 'block' : 'hidden'} lg:block`}>
            <FolderTree tree={tree} current={folder} onSelect={openFolder} canManage={canManageFolders} canDownload={canDownload} onDownload={downloadFolder} onChanged={onFoldersChanged}
              dnd={{ dropProps, folderDragProps, activeTarget: dropTarget, draggingFolder }} />
          </div>
        </aside>
        <div className="min-w-0">
          {folder !== null && <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <FolderBreadcrumb path={folderPath} unfiled={folder === UNFILED} onSelect={openFolder} dropProps={dropProps} activeTarget={dropTarget} />
            {typeof folder === 'number' && !missingFolder && <div className="flex flex-wrap items-center gap-3">
              {subfolderList.length > 0 && <label className="flex items-center gap-2 text-sm text-zinc-300">
                <input type="checkbox" className="accent-violet-500" checked={subfolders} onChange={event => updateCriteria({ subfolders: event.target.checked, filename: searchTerm })} /> Include subfolders
              </label>}
              {canDownload && <button type="button" className="secondary-button h-9 px-3" disabled={Boolean(folderDownload.id) || !folderTotal}
                title={folderTotal ? `Download ${folderLabel} and its subfolders as one ZIP` : 'This folder has no assets to download yet.'} onClick={() => downloadFolder(tree.byId.get(folder))}>
                <Download size={14} aria-hidden="true" /> {folderDownload.id === folder ? 'Preparing ZIP…' : 'Download ZIP'}
              </button>}
            </div>}
          </div>}
          {missingFolder ?<EmptyState icon={FolderSearch} title="This folder no longer exists" description="It may have been deleted. Assets are never deleted with a folder, so they are still in the library."
            action={<button type="button" className="secondary-button" onClick={() => openFolder(null)}>Show all assets</button>} /> : <>
            <form role="search" aria-label="Asset Library" className="mb-4 flex flex-col gap-3 xl:flex-row xl:items-end" onSubmit={event => {
              event.preventDefault();
              updateCriteria({ filename: searchTerm });
            }}>
              <div className="min-w-0 flex-1">
                <label htmlFor="library-filename" className="label">{folder === null ? 'Search library' : `Search in ${folderLabel}`}</label>
                <div className="mt-2 flex gap-2">
                  <div className="relative min-w-0 flex-1">
                    <Search size={17} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                    <input id="library-filename" type="search" className="input w-full pl-9" value={searchInput} onChange={event => setSearchInput(event.target.value)} placeholder="Asset name or filename" />
                  </div>
                  <button type="submit" className="secondary-button">Search</button>
                </div>
              </div>
              <AssetSortControls sort={sort} direction={direction} onSort={onSort} />
            </form>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2" role="group" aria-label="Filter assets by type">
                {assetTypes.map(([value, label]) => (
                  <button key={value} type="button" aria-pressed={type === value}
                    className={type === value ? 'primary-button' : 'secondary-button'} onClick={() => { if (value !== type) updateCriteria({ type: value, filename: searchTerm }); }}>
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <button type="button" className={selection.active ? 'primary-button' : 'secondary-button'} aria-pressed={selection.active} onClick={selection.active ? selection.stop : selection.start}><ListChecks size={16} aria-hidden="true" /> {selection.active ? 'Done selecting' : 'Select'}</button>
                {selection.active && state.data.length > 0 && <button type="button" className="secondary-button" onClick={() => selection.setPage(state.data, !state.data.every(asset => selection.isSelected(asset.id)))}>{state.data.every(asset => selection.isSelected(asset.id)) ? 'Deselect page' : 'Select all on page'}</button>}
                <AssetViewControls view={view} onChange={changeView} />
              </div>
            </div>
            {!loading && state.error && (
              <div className="mb-5 flex items-center justify-between rounded border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-200" role="alert">
                <span>{state.error}</span><button onClick={load} className="flex items-center gap-2 font-medium"><RefreshCw size={14} /> Retry</button>
              </div>
            )}
            {showSubfolders && <section aria-label="Subfolders" className="mb-5">
              <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {subfolderList.map(child => {
                  const total = child.assetCount + tree.descendantCount(child.id);
                  return <li key={child.id}><button type="button" onClick={() => openFolder(child.id)} {...dropProps(child.id)} {...folderDragProps(child)} className={`flex min-h-12 w-full items-center gap-3 rounded-lg border px-4 py-3 text-left transition focus-visible:outline focus-visible:outline-violet-400 ${dropTarget === child.id ? 'border-violet-400 bg-violet-500/20 ring-2 ring-violet-400' : 'border-white/[0.08] bg-zinc-950/60 hover:border-violet-400/40 hover:bg-violet-500/[0.06]'}`}>
                    <Folder size={18} className="shrink-0 text-violet-300" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-100">{child.name}</span>
                    <span className="shrink-0 font-mono text-xs text-zinc-500">{plural(total, 'asset')}</span>
                  </button></li>;
                })}
              </ul>
            </section>}
            <div ref={resultsRef} className="asset-results">
              {loading ? (view === 'list' ? <AssetListSkeleton /> : <AssetGridSkeleton />) : state.error ? null : state.data.length ? (
                view === 'list' ? <AssetList assets={state.data} sort={sort} direction={direction} onSort={onSort} onTrashed={refreshAll} selection={selection} drag={assetDrag} /> : <AssetGrid assets={state.data} selection={selection} drag={assetDrag} />
              ) : filtered ? <EmptyState icon={FolderSearch} title="No matching assets" description="Try another asset name or clear the search and type filters."
                action={<button type="button" className="secondary-button" onClick={clearFilters}>Clear filters</button>} />
                : folder === UNFILED ? <EmptyState icon={Inbox} title="Nothing is unfiled" description="Every asset is in a folder." />
                  : typeof folder === 'number' ? (showSubfolders
                    ? <p className="text-sm text-zinc-500">No assets are filed directly in {folderLabel}. Open a subfolder above{can('uploadAsset') ? <>, or <Link to={uploadHref} className="text-violet-300 hover:text-violet-200 hover:underline">upload to this folder</Link></> : ''}.</p>
                    : <EmptyState icon={FolderOpen} title="This folder is empty" description={can('uploadAsset') ? 'Upload assets here, or select assets elsewhere in the library and choose Move to folder.' : 'Nothing has been filed here yet.'}
                      action={can('uploadAsset') && <Link to={uploadHref} className="primary-button"><Plus size={16} /> Upload to this folder</Link>} />)
                    : <EmptyState icon={FolderSearch} title="No assets yet" description="The first uploaded file will begin your team's searchable asset library." action={can('uploadAsset') && <Link to="/upload" className="primary-button"><Plus size={16} /> Upload asset</Link>} />}
            </div>
            {!loading && !state.error && state.totalPages > 1 && (
              <nav className="mt-6 flex items-center justify-between border-t border-white/[0.08] pt-5" aria-label="Asset pages">
                <button className="secondary-button" disabled={searchPending || state.page <= 1} onClick={() => changePage(state.page - 1)}>Previous</button>
                <span className="font-mono text-xs uppercase tracking-wider text-zinc-400">Page {state.page} / {state.totalPages}</span>
                <button className="secondary-button" disabled={searchPending || state.page >= state.totalPages} onClick={() => changePage(state.page + 1)}>Next</button>
              </nav>
            )}
          </>}
        </div>
      </div>
      {/* Toasts sit at the bottom centre, above the selection bar while it is shown. */}
      <div aria-live="polite" className={`pointer-events-none fixed inset-x-4 z-40 flex flex-col items-center gap-2 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 ${selection.active && selection.count > 0 ? 'bottom-28' : 'bottom-4 sm:bottom-6'}`}>
        {folderDownload.id && <div className={toastClass(false)}>
          <p className="min-w-0 flex-1">Preparing “{folderDownload.name}.zip”. Large folders can take a minute; you can keep browsing.</p>
        </div>}
        {folderDownload.error && <div role="alert" className={toastClass(true)}>
          <p className="min-w-0 flex-1">{folderDownload.error}</p>
          <button type="button" className="icon-action shrink-0" onClick={() => setFolderDownload({ id: null, name: '', error: '' })} aria-label="Dismiss download error"><X size={15} aria-hidden="true" /></button>
        </div>}
        {moveNotice && <div role={moveNotice.error ? 'alert' : undefined} className={toastClass(moveNotice.error)}
          onMouseEnter={() => setNoticeHeld(true)} onMouseLeave={() => setNoticeHeld(false)} onFocus={() => setNoticeHeld(true)} onBlur={() => setNoticeHeld(false)}>
          <p className="min-w-0 flex-1">{moveNotice.text}</p>
          {moveNotice.undo && <button type="button" className="secondary-button h-8 shrink-0 px-3 text-xs" onClick={undoMove}><Undo2 size={14} aria-hidden="true" /> Undo</button>}
          {!moveNotice.busy && <button type="button" className="icon-action shrink-0" onClick={() => { setNoticeHeld(false); setMoveNotice(null); }} aria-label="Dismiss move message"><X size={15} aria-hidden="true" /></button>}
        </div>}
      </div>
      {selection.active && selection.count > 0 && <>
        <div className="h-28" aria-hidden="true" />
        <BulkActionBar selected={selection.selected} folders={tree} onClear={selection.clear} onTrashed={() => { selection.clear(); refreshAll(); }} onMoved={() => { selection.clear(); refreshAll(); }} />
      </>}
    </>
  );
}
