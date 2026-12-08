import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import BulkActionBar from './BulkActionBar';
import { assetService } from '../../services/assetService';

let mockUser;
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('../../services/assetService', () => ({ assetService: { bulkDownload: jest.fn(), bulkTrash: jest.fn(), bulkLockStatus: jest.fn() }, saveDownload: jest.fn() }));
beforeEach(() => { assetService.bulkLockStatus.mockResolvedValue([]); });

const own = { id: 1, originalname: 'mine.png', userId: 3, workspaceId: 8, size: 10 };
const other = { id: 2, originalname: 'theirs.png', userId: 9, workspaceId: 8, size: 10 };
const member = teamRole => ({ id: 3, teamRole, team: { id: 8, governanceEnabled: true } });

test('a Manager can download every selected asset but only move their own uploads', () => {
  mockUser = member('workspaceManager');
  render(<BulkActionBar selected={[own, other]} onClear={jest.fn()} />);
  expect(screen.getByText('2 selected')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Download ZIP \(2\)/ })).toBeEnabled();
  expect(screen.getByRole('button', { name: /Move to recycle bin \(1 of 2\)/ })).toBeInTheDocument();
});

test('a Collaborator can only copy links', () => {
  mockUser = member('collaborator');
  render(<BulkActionBar selected={[own, other]} onClear={jest.fn()} />);
  expect(screen.getByRole('button', { name: /Copy links/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Download ZIP/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Move to recycle bin/ })).not.toBeInTheDocument();
});

test('an Owner moving another member’s asset gives a reason, and skipped assets are explained', async () => {
  const user = userEvent.setup();
  const trashed = jest.fn();
  mockUser = member('workspaceOwner');
  assetService.bulkTrash.mockResolvedValue({ trashed: 1, results: [{ id: 1, status: 'trashed' }, { id: 2, status: 'skipped', message: 'Someone is already editing this asset.' }] });
  render(<BulkActionBar selected={[own, other]} onClear={jest.fn()} onTrashed={trashed} />);
  await user.click(screen.getByRole('button', { name: /Move to recycle bin \(2\)/ }));
  expect(screen.getByText(/1 of them belongs to other members/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Move 2 assets' })).toBeDisabled();
  await user.type(screen.getByLabelText(/Deletion reason/), 'Duplicate');
  await user.click(screen.getByRole('button', { name: 'Move 2 assets' }));
  expect(assetService.bulkTrash).toHaveBeenCalledWith([1, 2], 'Duplicate');
  expect(await screen.findByText('Moved 1 asset to the recycle bin')).toBeInTheDocument();
  expect(screen.getByText(/Someone is already editing this asset/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Done' }));
  expect(trashed).toHaveBeenCalled();
});

test('a download that is too large is refused before anything is requested', () => {
  mockUser = member('workspaceManager');
  render(<BulkActionBar selected={[{ ...own, size: 600 * 1024 * 1024 }]} onClear={jest.fn()} />);
  expect(screen.getByRole('button', { name: /Download ZIP/ })).toBeDisabled();
  expect(screen.getByText(/more than 500 MB/)).toBeInTheDocument();
});

test('assets someone is editing are listed before moving and left out of the move', async () => {
  const user = userEvent.setup();
  mockUser = member('workspaceOwner');
  assetService.bulkLockStatus.mockResolvedValue([{ id: 2, own: false, holderName: 'Ben' }]);
  assetService.bulkTrash.mockResolvedValue({ trashed: 1, results: [{ id: 1, status: 'trashed' }] });
  render(<BulkActionBar selected={[own, other]} onClear={jest.fn()} />);
  await user.click(screen.getByRole('button', { name: /Move to recycle bin \(2\)/ }));
  expect(await screen.findByText(/1 asset is being edited and will be skipped/)).toBeInTheDocument();
  expect(screen.getByText(/Ben is editing this asset/)).toBeInTheDocument();
  expect(screen.queryByText(/belongs to other members/)).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Move 1 asset' }));
  expect(assetService.bulkTrash).toHaveBeenCalledWith([1], '');
  expect(await screen.findByText('Moved 1 asset to the recycle bin')).toBeInTheDocument();
  expect(screen.getByText(/Ben is editing this asset/)).toBeInTheDocument();
});
