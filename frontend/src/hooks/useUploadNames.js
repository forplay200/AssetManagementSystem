import { useEffect, useState } from 'react';
import { assetService } from '../services/assetService';
import { MAX_FOLDER_DEPTH, pathLabel } from '../utils/folders';
import { findFolder, pathFolders } from '../utils/folderStructure';
import { affixedName, numberedName } from '../utils/uploadNaming';

// The display name each file will get: its original name with the typed prefix and suffix, checked against the names
// already used in the folder it will actually go into and against earlier files in the list. rows are { id, file, path }.
// Returns names: Map(id → { name, base, changed, clash ('library' | 'batch' | null), numbered, choice, existingId, targetLabel })
// and setChoice(id, 'keep' | 'number').
export default function useUploadNames(rows, { prefix = '', suffix = '', tree, baseFolderId = null, keepStructure = false }) {
  const [taken, setTaken] = useState(() => new Map());
  const [choices, setChoices] = useState({});
  const room = Math.max(0, MAX_FOLDER_DEPTH - (baseFolderId ? tree.pathOf(baseFolderId).length : 0));
  const baseLabel = baseFolderId ? pathLabel(tree.pathOf(baseFolderId)) : 'Unfiled';
  // Where each file goes: an existing folder (null for unfiled), or a folder this upload will create.
  const targets = rows.map(row => {
    const names = keepStructure ? pathFolders(row.path).slice(0, room) : [];
    if (!names.length) return { key: `id:${baseFolderId ?? 'none'}`, folderId: baseFolderId, exists: true, label: baseLabel };
    const found = findFolder(tree, baseFolderId, names);
    if (found) return { key: `id:${found}`, folderId: found, exists: true, label: pathLabel(tree.pathOf(found)) };
    return { key: `new:${names.join('/').toLowerCase()}`, folderId: undefined, exists: false, label: [...(baseFolderId ? tree.pathOf(baseFolderId).map(folder => folder.name) : []), ...names].join(' / ') };
  });
  const folderIds = [...new Set(targets.filter(target => target.exists).map(target => target.folderId ?? null))];
  const folderKey = folderIds.map(id => id ?? 'none').sort().join(',');

  useEffect(() => {
    if (!folderKey) { setTaken(new Map()); return undefined; }
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const { folders = [] } = (await assetService.folderNames(folderKey.split(',').map(id => (id === 'none' ? null : Number(id))))) || {};
        if (!active) return;
        setTaken(new Map(folders.map(folder => [String(folder.folderId ?? 'none'), new Map(folder.names.map(item => [String(item.name).toLowerCase(), item.assetId]))])));
      } catch { if (active) setTaken(new Map()); }
    }, 300);
    return () => { active = false; clearTimeout(timer); };
  }, [folderKey]);

  const used = new Map();
  const names = new Map();
  rows.forEach((row, index) => {
    const target = targets[index];
    const base = affixedName(row.file.name, prefix, suffix);
    const library = target.exists ? taken.get(String(target.folderId ?? 'none')) || new Map() : new Map();
    const earlier = used.get(target.key) || new Set();
    const existingId = library.get(base.toLowerCase());
    const clash = existingId ? 'library' : earlier.has(base.toLowerCase()) ? 'batch' : null;
    const numbered = clash ? numberedName(base, new Set([...library.keys(), ...earlier])) : null;
    const choice = choices[row.id] || 'keep';
    const name = clash && choice === 'number' ? numbered : base;
    earlier.add(name.toLowerCase());
    used.set(target.key, earlier);
    names.set(row.id, { name, base, changed: name !== row.file.name, clash, numbered, choice, existingId, targetLabel: target.label });
  });
  return { names, setChoice: (id, choice) => setChoices(current => ({ ...current, [id]: choice })) };
}
