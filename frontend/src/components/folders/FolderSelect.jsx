import { UNFILED, pathLabel } from '../../utils/folders';

// A native select of folders, each shown by its full path so the closed select is unambiguous. "" is any folder (only when anyLabel is given) and "unfiled" is no folder.
export default function FolderSelect({ id, tree, value, onChange, label = 'Folder', anyLabel, unfiledLabel = 'Unfiled', disabled = false }) {
  const missing = value && value !== UNFILED && !tree.loading && !tree.byId.has(Number(value));
  return <label className="block min-w-0" htmlFor={id}>
    <span className="label">{label}</span>
    <select id={id} className="input mt-2 w-full min-w-0" value={value} disabled={disabled || tree.loading} onChange={event => onChange(event.target.value)}>
      {anyLabel && <option value="">{anyLabel}</option>}
      <option value={UNFILED}>{unfiledLabel}</option>
      {tree.flat().map(({ folder }) => <option key={folder.id} value={String(folder.id)}>{pathLabel(tree.pathOf(folder.id))}</option>)}
      {missing && <option value={value}>Folder no longer exists</option>}
    </select>
  </label>;
}
