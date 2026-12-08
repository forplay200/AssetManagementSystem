// Helpers for the flat folder list the server returns ({ id, parentId, name, assetCount }).
export const UNFILED = 'unfiled';
export const MAX_FOLDER_DEPTH = 5;

export function folderIndex(folders = []) {
  const byId = new Map(folders.map(folder => [folder.id, folder]));
  const children = new Map();
  for (const folder of folders) {
    const key = folder.parentId ?? null;
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(folder);
  }
  for (const list of children.values()) list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  const childrenOf = id => children.get(id ?? null) || [];
  // The folders from the top level down to this one.
  const pathOf = id => {
    const path = [];
    const seen = new Set();
    let current = byId.get(Number(id));
    while (current && !seen.has(current.id)) { seen.add(current.id); path.unshift(current); current = byId.get(current.parentId); }
    return path;
  };
  // Folders in tree order with their depth, for indented pickers.
  const flat = () => {
    const out = [];
    const walk = (parentId, depth) => childrenOf(parentId).forEach(folder => { out.push({ folder, depth }); walk(folder.id, depth + 1); });
    walk(null, 0);
    return out;
  };
  const descendantCount = id => childrenOf(id).reduce((sum, child) => sum + child.assetCount + descendantCount(child.id), 0);
  // How many levels a folder and its subfolders take up (1 for a folder without subfolders).
  const heightOf = id => 1 + childrenOf(id).reduce((max, child) => Math.max(max, heightOf(child.id)), 0);
  return { byId, childrenOf, pathOf, flat, descendantCount, heightOf };
}

export const pathLabel = path => (path.length ? path.map(folder => folder.name).join(' / ') : 'Unfiled');
