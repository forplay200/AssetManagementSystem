import { folderIndex } from './folders';
import { hasFolderPaths, pathFolders, structurePlan } from './folderStructure';

const tree = folders => ({ ...folderIndex(folders), folders });

test('a row path gives its folder names without the file name', () => {
  expect(pathFolders('Character/ Textures /hero_n.png')).toEqual(['Character', 'Textures']);
  expect(pathFolders('hero.png')).toEqual([]);
  expect(hasFolderPaths([{ path: 'a.png' }, { path: 'Art/b.png' }])).toBe(true);
  expect(hasFolderPaths([{ path: 'a.png' }])).toBe(false);
});

test('the plan reuses existing folders without regard to case and counts the new ones', () => {
  const folders = tree([{ id: 1, parentId: null, name: 'Models', assetCount: 0 }, { id: 2, parentId: 1, name: 'character', assetCount: 0 }]);
  const items = [{ id: 'a', path: 'Character/Textures/n.png' }, { id: 'b', path: 'Character/c.png' }, { id: 'c', path: 'loose.png' }, { id: 'd', path: 'Character/Textures/m.png' }];
  const plan = structurePlan(items, folders, 1);
  expect(plan.paths).toEqual([['Character', 'Textures'], ['Character']]);
  expect(plan.rowKeys.get('a')).toBe('character/textures');
  expect(plan.rowKeys.has('c')).toBe(false);
  expect(plan.newCount).toBe(1);
  expect(plan.existingCount).toBe(1);
  expect(plan.clipped).toBe(0);
});

test('files deeper than five folder levels are counted and their paths are cut at the limit', () => {
  const folders = tree([{ id: 1, parentId: null, name: 'A', assetCount: 0 }, { id: 2, parentId: 1, name: 'B', assetCount: 0 }, { id: 3, parentId: 2, name: 'C', assetCount: 0 }]);
  const plan = structurePlan([{ id: 'x', path: 'd/e/f/g.png' }], folders, 3);
  expect(plan.paths).toEqual([['d', 'e']]);
  expect(plan.clipped).toBe(1);
});
