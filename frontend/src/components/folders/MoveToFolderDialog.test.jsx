import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MoveToFolderDialog from './MoveToFolderDialog';
import { assetService } from '../../services/assetService';
import { folderIndex } from '../../utils/folders';

jest.mock('../../services/assetService', () => ({ assetService: { moveToFolder: jest.fn(), bulkMove: jest.fn(), bulkLockStatus: jest.fn() } }));
jest.mock('../../services/folderService', () => ({ folderService: { create: jest.fn() } }));

const folders = [{ id: 1, parentId: null, name: 'Models', assetCount: 2 }, { id: 2, parentId: 1, name: 'Props', assetCount: 1 }];
const tree = { loading: false, folders, refresh: jest.fn(), ...folderIndex(folders) };

test('one asset is moved to the chosen folder; its current folder is marked', async () => {
  const user = userEvent.setup();
  const onMoved = jest.fn();
  assetService.moveToFolder.mockResolvedValue({ status: 'moved' });
  render(<MoveToFolderDialog tree={tree} assets={[{ id: 7, originalname: 'crate.fbx', folderId: 1 }]} onClose={jest.fn()} onMoved={onMoved} />);
  expect(screen.getByRole('button', { name: 'Move here' })).toBeDisabled();
  expect(screen.getByText('Current')).toBeInTheDocument();
  await user.click(screen.getByRole('radio', { name: /Props/ }));
  await user.click(screen.getByRole('button', { name: 'Move here' }));
  expect(assetService.moveToFolder).toHaveBeenCalledWith(7, 2);
  expect(onMoved).toHaveBeenCalledWith(expect.objectContaining({ moved: 1 }), 2);
});

test('several assets are moved together and skipped ones are explained', async () => {
  const user = userEvent.setup();
  assetService.bulkMove.mockResolvedValue({ moved: 1, results: [{ id: 7, status: 'moved' }, { id: 8, status: 'skipped', message: 'Only the uploader or a workspace owner can move this asset.' }] });
  render(<MoveToFolderDialog tree={tree} assets={[{ id: 7, originalname: 'a.png' }, { id: 8, originalname: 'b.png' }]} onClose={jest.fn()} onMoved={jest.fn()} />);
  await user.click(screen.getByRole('radio', { name: /Models/ }));
  await user.click(screen.getByRole('button', { name: 'Move 2 assets' }));
  expect(assetService.bulkMove).toHaveBeenCalledWith([7, 8], 1);
  expect(await screen.findByText('Moved 1 asset to Models')).toBeInTheDocument();
  expect(screen.getByText(/Only the uploader or a workspace owner/)).toBeInTheDocument();
});

test('moving an asset someone is editing says their changes are not affected', async () => {
  const { assetService } = require('../../services/assetService');
  assetService.bulkLockStatus.mockResolvedValue([{ id: 7, own: false, holderName: 'Aria' }]);
  render(<MoveToFolderDialog tree={tree} assets={[{ id: 7, originalname: 'hero.png', folderId: null }]} onClose={jest.fn()} onMoved={jest.fn()} />);
  expect(await screen.findByText('Aria is editing this asset. Their changes aren’t affected by the move.')).toBeInTheDocument();
});
