import { useEffect, useState } from 'react';
import { ChevronRight, Download, Ellipsis, Folder, FolderInput, FolderOpen, FolderPlus, Inbox, Library, Pencil, Trash2 } from 'lucide-react';
import AssetActionPopover from '../assets/AssetActionPopover';
import useConfirmation from '../../hooks/useConfirmation';
import { getApiError } from '../../services/api';
import { folderService } from '../../services/folderService';
import { MAX_FOLDER_DEPTH, UNFILED } from '../../utils/folders';
import FolderNameDialog from './FolderNameDialog';
import MoveFolderDialog from './MoveFolderDialog';

const option = 'flex min-h-11 w-full items-center gap-2 rounded px-3 py-2 text-left text-sm hover:bg-white/[0.07] focus-visible:outline focus-visible:outline-violet-400 sm:min-h-9';
const rowClass = (active, dropping = false) => `group flex min-h-10 w-full items-center gap-1 rounded pr-1 text-left text-sm transition sm:min-h-9 ${dropping ? 'bg-violet-500/25 text-violet-50 ring-2 ring-inset ring-violet-400' : active ? 'bg-violet-500/15 text-violet-100' : 'text-zinc-300 hover:bg-white/[0.05] hover:text-zinc-100'}`;
const count = value => <span className="shrink-0 font-mono text-[11px] text-zinc-500">{value}</span>;

// The folder navigation beside the library: All assets, Unfiled, then the folder tree with asset counts.
// Owners and Managers can create, rename, move and delete (empty) folders here. current is null, "unfiled" or a folder ID.
// dnd (optional) connects drag and drop on the library page: dropProps(value) gives a row's drop handlers (value is a folder
// ID, "unfiled" or "top"), folderDragProps(folder) makes a folder draggable, activeTarget is the row under the pointer and
// draggingFolder is true while a folder (not assets) is dragged.
export default function FolderTree({ tree, current, onSelect, canManage = false, canDownload = false, onDownload, onChanged, dnd }) {
  const [expanded, setExpanded] = useState(() => new Set());
  const [dialog, setDialog] = useState(null);
  const [moving, setMoving] = useState(null);
  const [error, setError] = useState('');
  const { confirm, confirmation } = useConfirmation();
  // Keep the path to the selected folder open.
  useEffect(() => {
    if (typeof current !== 'number') return;
    setExpanded(open => {
      const next = new Set(open);
      tree.pathOf(current).slice(0, -1).forEach(folder => next.add(folder.id));
      return next;
    });
  }, [current, tree.folders]); // eslint-disable-line react-hooks/exhaustive-deps
  // Something held over a closed folder for a moment opens it, so a subfolder can be reached while dragging.
  const hovered = dnd?.activeTarget;
  useEffect(() => {
    if (typeof hovered !== 'number' || !tree.childrenOf(hovered).length) return undefined;
    const timer = setTimeout(() => setExpanded(open => (open.has(hovered) ? open : new Set(open).add(hovered))), 600);
    return () => clearTimeout(timer);
  }, [hovered]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = id => setExpanded(open => {
    const next = new Set(open);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const save = async name => {
    if (dialog.mode === 'rename') {
      await folderService.rename(dialog.folder.id, name);
      setDialog(null);
      onChanged?.({ renamed: dialog.folder });
      return;
    }
    const created = await folderService.create(name, dialog.parentId);
    if (dialog.parentId) setExpanded(open => new Set(open).add(dialog.parentId));
    setDialog(null);
    onChanged?.({ created });
  };
  const remove = async folder => {
    setError('');
    if (!await confirm({ title: `Delete “${folder.name}”?`, description: 'Only empty folders can be deleted. Assets are never deleted with a folder.', confirmLabel: 'Delete folder' })) return;
    try { await folderService.remove(folder.id); onChanged?.({ deleted: folder }); }
    catch (requestError) { setError(getApiError(requestError, 'The folder could not be deleted.')); }
  };

  const renderFolder = (folder, depth) => {
    const children = tree.childrenOf(folder.id);
    const open = expanded.has(folder.id);
    const active = current === folder.id;
    // Counts include subfolders, so a folder that only holds subfolders does not read as empty.
    const total = folder.assetCount + tree.descendantCount(folder.id);
    const downloadable = canDownload && total > 0;
    return <li key={folder.id}>
      <div {...(dnd?.dropProps(folder.id) || {})} className={rowClass(active, dnd?.activeTarget === folder.id)} style={{ paddingLeft: `${4 + depth * 14}px` }}>
        {children.length ? <button type="button" className="grid h-6 w-6 shrink-0 place-items-center rounded text-zinc-500 hover:text-zinc-200 focus-visible:outline focus-visible:outline-violet-400" aria-label={`${open ? 'Collapse' : 'Expand'} ${folder.name}`} aria-expanded={open} onClick={() => toggle(folder.id)}>
          <ChevronRight size={14} className={`transition ${open ? 'rotate-90' : ''}`} aria-hidden="true" />
        </button> : <span className="w-6 shrink-0" aria-hidden="true" />}
        <button type="button" {...(dnd?.folderDragProps(folder) || {})} className="flex min-w-0 flex-1 items-center gap-2 self-stretch rounded text-left focus-visible:outline focus-visible:outline-violet-400" aria-current={active ? 'page' : undefined} onClick={() => onSelect(folder.id)}>
          {active ? <FolderOpen size={15} className="shrink-0 text-violet-300" aria-hidden="true" /> : <Folder size={15} className="shrink-0 text-zinc-500" aria-hidden="true" />}
          <span className="min-w-0 flex-1 truncate">{folder.name}</span>
          {count(total)}
        </button>
        {(canManage || downloadable) && <AssetActionPopover alignRight ariaLabel={`Actions for ${folder.name}`} className="grid h-7 w-7 shrink-0 place-items-center rounded text-zinc-500 hover:bg-white/10 hover:text-zinc-100 focus-visible:outline focus-visible:outline-violet-400" label={<Ellipsis size={15} aria-hidden="true" />}>
          {close => <>
            {downloadable && <button type="button" className={option} onClick={() => { close(); onDownload?.(folder); }}><Download size={15} aria-hidden="true" /> Download as ZIP</button>}
            {canManage && <>
              {tree.pathOf(folder.id).length < MAX_FOLDER_DEPTH && <button type="button" className={option} onClick={() => { close(); setDialog({ mode: 'create', parentId: folder.id, parentName: folder.name }); }}><FolderPlus size={15} aria-hidden="true" /> New subfolder</button>}
              <button type="button" className={option} onClick={() => { close(); setDialog({ mode: 'rename', folder }); }}><Pencil size={15} aria-hidden="true" /> Rename</button>
              <button type="button" className={option} onClick={() => { close(); setMoving(folder); }}><FolderInput size={15} aria-hidden="true" /> Move to…</button>
              <button type="button" className={`${option} text-red-200`} onClick={() => { close(); remove(folder); }}><Trash2 size={15} aria-hidden="true" /> Delete</button>
            </>}
          </>}
        </AssetActionPopover>}
      </div>
      {children.length > 0 && open && <ul>{children.map(child => renderFolder(child, depth + 1))}</ul>}
    </li>;
  };

  const topDrop = dnd?.draggingFolder;
  return <nav aria-label="Folders" className="panel p-2">
    <div {...(topDrop ? dnd.dropProps('top') : {})} className={`flex min-h-9 items-center justify-between gap-2 rounded px-2 pb-1 pt-1 ${dnd?.activeTarget === 'top' ? 'bg-violet-500/25 ring-2 ring-inset ring-violet-400' : ''}`}>
      <h2 className="font-mono text-[11px] uppercase tracking-[0.16em] text-zinc-400">Folders</h2>
      {topDrop ? <span className="text-[11px] text-violet-200">Drop here for top level</span>
        : canManage && <button type="button" className="icon-action" aria-label="New folder" title="New folder" onClick={() => setDialog({ mode: 'create', parentId: null })}><FolderPlus size={16} aria-hidden="true" /></button>}
    </div>
    <ul className="space-y-0.5">
      <li><button type="button" className={`${rowClass(current === null)} px-2`} aria-current={current === null ? 'page' : undefined} onClick={() => onSelect(null)}>
        <Library size={15} className="shrink-0" aria-hidden="true" /><span className="ml-1 min-w-0 flex-1 truncate">All assets</span>{count(tree.totalCount)}
      </button></li>
      <li><button type="button" {...(dnd?.dropProps(UNFILED) || {})} className={`${rowClass(current === UNFILED, dnd?.activeTarget === UNFILED)} px-2`} aria-current={current === UNFILED ? 'page' : undefined} onClick={() => onSelect(UNFILED)}>
        <Inbox size={15} className="shrink-0" aria-hidden="true" /><span className="ml-1 min-w-0 flex-1 truncate">Unfiled</span>{count(tree.unfiledCount)}
      </button></li>
    </ul>
    {tree.folders.length > 0 && <ul className="mt-1 space-y-0.5 border-t border-white/[0.06] pt-1">{tree.childrenOf(null).map(folder => renderFolder(folder, 0))}</ul>}
    {!tree.loading && !tree.error && !tree.folders.length && <p className="border-t border-white/[0.06] px-2 pb-1 pt-3 text-xs leading-5 text-zinc-500">{canManage ? 'No folders yet. Create one to organise assets by project area.' : 'No folders yet.'}</p>}
    {dnd && canManage && tree.folders.length > 0 && <p className="px-2 pb-1 pt-2 text-[11px] leading-4 text-zinc-500">Drag assets or folders onto a folder to move them.</p>}
    {tree.error && <p role="alert" className="px-2 py-2 text-xs text-red-200">{tree.error}</p>}
    {error && <p role="alert" className="px-2 py-2 text-xs text-red-200">{error}</p>}
    {dialog && <FolderNameDialog title={dialog.mode === 'rename' ? 'Rename folder' : dialog.parentId ? `New folder in “${dialog.parentName}”` : 'New folder'}
      initialName={dialog.mode === 'rename' ? dialog.folder.name : ''} confirmLabel={dialog.mode === 'rename' ? 'Rename' : 'Create folder'} onSubmit={save} onClose={() => setDialog(null)} />}
    {moving && <MoveFolderDialog tree={tree} folder={moving} onClose={() => setMoving(null)} onMoved={result => { setMoving(null); onChanged?.({ moved: result }); }} />}
    {confirmation}
  </nav>;
}
