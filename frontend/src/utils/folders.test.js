import { folderIndex, pathLabel } from './folders';

const folders = [
  { id: 1, parentId: null, name: 'textures', assetCount: 2 },
  { id: 2, parentId: null, name: 'Models', assetCount: 1 },
  { id: 3, parentId: 2, name: 'Props', assetCount: 4 },
  { id: 4, parentId: 3, name: 'Crates', assetCount: 3 },
];

test('folders are ordered by name, with paths, depths and totals for whole subtrees', () => {
  const tree = folderIndex(folders);
  expect(tree.childrenOf(null).map(folder => folder.name)).toEqual(['Models', 'textures']);
  expect(pathLabel(tree.pathOf(4))).toBe('Models / Props / Crates');
  expect(tree.flat().map(({ folder, depth }) => `${depth}:${folder.name}`)).toEqual(['0:Models', '1:Props', '2:Crates', '0:textures']);
  expect(tree.descendantCount(2)).toBe(7);
  expect(pathLabel([])).toBe('Unfiled');
});

test('a folder height counts its deepest chain of subfolders', () => {
  const index = folderIndex([{ id: 1, parentId: null, name: 'A', assetCount: 0 }, { id: 2, parentId: 1, name: 'B', assetCount: 0 }, { id: 3, parentId: 2, name: 'C', assetCount: 0 }, { id: 4, parentId: 1, name: 'D', assetCount: 0 }]);
  expect(index.heightOf(1)).toBe(3);
  expect(index.heightOf(4)).toBe(1);
});
