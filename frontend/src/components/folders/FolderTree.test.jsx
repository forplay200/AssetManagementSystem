import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FolderTree from './FolderTree';
import { folderService } from '../../services/folderService';
import { folderIndex } from '../../utils/folders';

jest.mock('../../services/folderService', () => ({ folderService: { create: jest.fn(), rename: jest.fn(), remove: jest.fn() } }));

const folders = [{ id: 1, parentId: null, name: 'Models', assetCount: 2 }, { id: 2, parentId: 1, name: 'Props', assetCount: 1 }];
const tree = { loading: false, error: '', folders, totalCount: 6, unfiledCount: 3, refresh: jest.fn(), ...folderIndex(folders) };

test('the tree shows counts, opens the path to the current folder, and selects folders', async () => {
  const user = userEvent.setup();
  const onSelect = jest.fn();
  render(<FolderTree tree={tree} current={2} onSelect={onSelect} />);
  expect(screen.getByRole('button', { name: /All assets/ })).toHaveTextContent('6');
  expect(screen.getByRole('button', { name: /Unfiled/ })).toHaveTextContent('3');
  expect(screen.getByRole('button', { name: /Props/ })).toHaveAttribute('aria-current', 'page');
  await user.click(screen.getByRole('button', { name: /Unfiled/ }));
  expect(onSelect).toHaveBeenCalledWith('unfiled');
  expect(screen.queryByRole('button', { name: 'New folder' })).not.toBeInTheDocument();
});

test('a Manager creates a folder and a failed delete explains why', async () => {
  const user = userEvent.setup();
  const onChanged = jest.fn();
  folderService.create.mockResolvedValue({ id: 3, parentId: null, name: 'Audio', assetCount: 0 });
  folderService.remove.mockRejectedValue({ response: { status: 409, data: { message: 'Only empty folders can be deleted. Move or delete the 2 assets inside “Models” first.' } } });
  render(<FolderTree tree={tree} current={null} onSelect={jest.fn()} canManage onChanged={onChanged} />);
  await user.click(screen.getByRole('button', { name: 'New folder' }));
  await user.type(screen.getByLabelText('Folder name'), 'Audio');
  await user.click(screen.getByRole('button', { name: 'Create folder' }));
  expect(folderService.create).toHaveBeenCalledWith('Audio', null);
  expect(onChanged).toHaveBeenCalledWith({ created: { id: 3, parentId: null, name: 'Audio', assetCount: 0 } });
  await user.click(screen.getByRole('button', { name: 'Actions for Models' }));
  await user.click(screen.getByRole('button', { name: /Delete/ }));
  await user.click(screen.getByRole('button', { name: 'Delete folder' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Only empty folders can be deleted');
});
