import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MoveFolderDialog from './MoveFolderDialog';
import { folderService } from '../../services/folderService';
import { folderIndex } from '../../utils/folders';

jest.mock('../../services/folderService', () => ({ folderService: { move: jest.fn() } }));

const folders = [
  { id: 1, parentId: null, name: 'Models', assetCount: 0 }, { id: 2, parentId: 1, name: 'Props', assetCount: 0 },
  { id: 3, parentId: 2, name: 'Crates', assetCount: 0 }, { id: 4, parentId: null, name: 'Textures', assetCount: 0 },
];
const tree = { ...folderIndex(folders), folders };

test('a folder cannot be moved into itself or its subfolders, and the move reports the old and new parent', async () => {
  const user = userEvent.setup();
  const onMoved = jest.fn();
  folderService.move.mockResolvedValue({ status: 'moved' });
  render(<MoveFolderDialog tree={tree} folder={folders[1]} onClose={jest.fn()} onMoved={onMoved} />);
  expect(screen.queryByText('Crates')).not.toBeInTheDocument();
  expect(screen.getByRole('radio', { name: /Models/ })).toBeDisabled();
  await user.click(screen.getByRole('radio', { name: /Textures/ }));
  expect(screen.getByText('New location: Textures / Props')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Move here' }));
  expect(folderService.move).toHaveBeenCalledWith(2, 4);
  expect(onMoved).toHaveBeenCalledWith({ folder: folders[1], from: 1, to: 4 });
});
