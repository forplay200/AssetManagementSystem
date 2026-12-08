import { MAX_FOLDER_DEPTH } from './folders';

// The folder names in an upload row's path, without the file name: "Character/Textures/a.png" gives ["Character", "Textures"].
// Names are tidied the way the server does (trimmed, single spaces, at most 80 characters).
export function pathFolders(path = '') {
  return path.split('/').slice(0, -1).map(name => name.trim().replace(/\s+/g, ' ').slice(0, 80).trim()).filter(name => name && name !== '.' && name !== '..');
}

export const hasFolderPaths = items => items.some(item => pathFolders(item.path).length > 0);

const keyOf = names => names.map(name => name.toLowerCase()).join('/');

// The existing folder at names below baseId (null for the top level), matching names without regard to case.
export function findFolder(tree, baseId, names) {
  let parent = baseId ?? null;
  for (const name of names) {
    const match = tree.childrenOf(parent).find(folder => folder.name.toLowerCase() === name.toLowerCase());
    if (!match) return null;
    parent = match.id;
  }
  return parent;
}

// How keeping dropped folders works out under the chosen folder (baseId null for the top level):
// paths/keys are the distinct folder paths to create or reuse, cut to the depth limit; rowKeys maps a row ID to its path key;
// newCount and existingCount count distinct folders; clipped counts files deeper than the limit allows.
export function structurePlan(items, tree, baseId) {
  const baseDepth = baseId ? tree.pathOf(baseId).length : 0;
  const room = Math.max(0, MAX_FOLDER_DEPTH - baseDepth);
  const paths = new Map();
  const rowKeys = new Map();
  let clipped = 0;
  for (const item of items) {
    const names = pathFolders(item.path);
    if (names.length > room) clipped += 1;
    const kept = names.slice(0, room);
    if (!kept.length) continue;
    const key = keyOf(kept);
    rowKeys.set(item.id, key);
    if (!paths.has(key)) paths.set(key, kept);
  }
  const prefixes = new Map();
  for (const names of paths.values()) for (let length = 1; length <= names.length; length += 1) prefixes.set(keyOf(names.slice(0, length)), names.slice(0, length));
  let existingCount = 0;
  for (const names of prefixes.values()) if (findFolder(tree, baseId, names)) existingCount += 1;
  return { paths: [...paths.values()], keys: [...paths.keys()], rowKeys, newCount: prefixes.size - existingCount, existingCount, clipped };
}
