import { ArrowDown, ArrowUp, LayoutGrid, List } from 'lucide-react';

const SORTS = { name: 'Name', size: 'Size', newest: 'Upload date' };
export const defaultAssetDirection = sort => sort === 'name' ? 'asc' : 'desc';

export function readAssetSort(params, fallback = 'newest') {
  const requested = params.get('sort');
  const sort = Object.hasOwn(SORTS, requested) ? requested : fallback;
  const requestedDirection = params.get('direction');
  return { sort, direction: sort && ['asc', 'desc'].includes(requestedDirection) ? requestedDirection : defaultAssetDirection(sort) };
}

export function writeAssetSort(params, sort, direction, fallback = 'newest') {
  params.delete('sort');
  params.delete('direction');
  if (sort && sort !== fallback) params.set('sort', sort);
  if (sort && direction !== defaultAssetDirection(sort)) params.set('direction', direction);
}

export function AssetSortControls({ sort, direction, onSort, relevance = false }) {
  return <div className="flex items-end gap-2">
    <label className="block min-w-0">
      <span className="label">Sort by</span>
      <select className="input mt-2 w-full sm:min-w-36" value={sort}
        onChange={event => onSort(event.target.value, defaultAssetDirection(event.target.value))}>
        {relevance && <option value="">AI relevance</option>}
        {Object.entries(SORTS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    {sort && <button type="button" className="secondary-button" aria-label={direction === 'asc' ? 'Sort descending' : 'Sort ascending'}
      onClick={() => onSort(sort, direction === 'asc' ? 'desc' : 'asc')}>
      {direction === 'asc' ? <ArrowUp size={16} aria-hidden="true" /> : <ArrowDown size={16} aria-hidden="true" />}
    </button>}
  </div>;
}

export default function AssetViewControls({ view, onChange }) {
  return <div className="asset-view-toggle" role="group" aria-label="Asset view">
    {[['grid', 'Grid view', LayoutGrid], ['list', 'List view', List]].map(([value, label, Icon]) =>
      <button key={value} type="button" aria-pressed={view === value} onClick={() => onChange(value)}>
        <Icon size={15} aria-hidden="true" />{label}
      </button>)}
  </div>;
}
