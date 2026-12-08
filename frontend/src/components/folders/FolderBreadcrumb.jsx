import { ChevronRight } from 'lucide-react';
import { UNFILED } from '../../utils/folders';

// "All assets / Models / Characters": every part except the last opens that level. With dropProps, the earlier parts
// also accept dragged items ("All assets" stands for the top level, which only folders can be moved to).
export default function FolderBreadcrumb({ path = [], unfiled = false, onSelect, dropProps, activeTarget }) {
  const items = [{ key: 'all', label: 'All assets', value: null, drop: 'top' },
    ...(unfiled ? [{ key: UNFILED, label: 'Unfiled', value: UNFILED, drop: UNFILED }] : path.map(folder => ({ key: folder.id, label: folder.name, value: folder.id, drop: folder.id })))];
  return <nav aria-label="Folder path" className="min-w-0">
    <ol className="flex flex-wrap items-center gap-1 text-sm">
      {items.map((item, index) => {
        const last = index === items.length - 1;
        const dropping = activeTarget === item.drop;
        return <li key={item.key} className="flex min-w-0 items-center gap-1">
          {index > 0 && <ChevronRight size={14} className="shrink-0 text-zinc-600" aria-hidden="true" />}
          {last ? <span aria-current="page" className="truncate font-medium text-zinc-100">{item.label}</span>
            : <button type="button" {...(dropProps ? dropProps(item.drop) : {})} className={`truncate rounded px-1 focus-visible:outline focus-visible:outline-violet-400 ${dropping ? 'bg-violet-500/25 text-violet-50 ring-2 ring-violet-400' : 'text-zinc-400 hover:text-zinc-100'}`} onClick={() => onSelect(item.value)}>{item.label}</button>}
        </li>;
      })}
    </ol>
  </nav>;
}
