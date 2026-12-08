import { renderHook, waitFor } from '@testing-library/react';
import useUploadNames from './useUploadNames';
import { assetService } from '../services/assetService';
import { folderIndex } from '../utils/folders';

jest.mock('../services/assetService', () => ({ assetService: { folderNames: jest.fn() } }));
const folders = [{ id: 1, parentId: null, name: 'UI', assetCount: 1 }, { id: 2, parentId: null, name: 'Items', assetCount: 0 }];
const tree = { ...folderIndex(folders), folders };
const row = (id, name, path = name) => ({ id, file: { name }, path });

test('a name already used in the destination folder is flagged, and the numbered choice picks a free name', async () => {
  assetService.folderNames.mockResolvedValue({ folders: [{ folderId: 1, names: [{ assetId: 9, name: 'icon.png' }] }] });
  const rows = [row('a', 'icon.png'), row('b', 'button.png')];
  const { result } = renderHook(() => useUploadNames(rows, { tree, baseFolderId: 1 }));
  await waitFor(() => expect(result.current.names.get('a').clash).toBe('library'));
  expect(result.current.names.get('a')).toEqual(expect.objectContaining({ existingId: 9, numbered: 'icon_02.png', name: 'icon.png', targetLabel: 'UI' }));
  expect(result.current.names.get('b').clash).toBe(null);
});

test('the prefix and suffix apply to every file, and two files with one name in a list are flagged', async () => {
  assetService.folderNames.mockResolvedValue({ folders: [{ folderId: 2, names: [] }] });
  const rows = [row('a', 'crate.png'), row('b', 'crate.png')];
  const { result } = renderHook(() => useUploadNames(rows, { tree, baseFolderId: 2, prefix: 'LV1_', suffix: '_snow' }));
  await waitFor(() => expect(assetService.folderNames).toHaveBeenCalled());
  expect(result.current.names.get('a')).toEqual(expect.objectContaining({ name: 'LV1_crate_snow.png', changed: true, clash: null }));
  expect(result.current.names.get('b').clash).toBe('batch');
});
