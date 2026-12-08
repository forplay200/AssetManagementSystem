import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import UserManagementPage from './UserManagementPage';
import { userService } from '../services/userService';

jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: 'systemAdministrator', accountRole: 'systemAdministrator' } }) }));
jest.mock('../services/userService', () => ({ userService: { list: jest.fn(), get: jest.fn(), setStatus: jest.fn(), deactivationImpact: jest.fn(), history: jest.fn(), workspacesWithoutActiveOwner: jest.fn() } }));

const admin = { id: 1, username: 'platform-admin', email: 'admin@example.com', role: 'systemAdministrator', isActive: true, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
const member = { id: 2, username: 'alex', email: 'alex@example.com', role: 'user', isActive: true, createdAt: '2026-02-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z' };
const studio = { id: 4, name: 'Studio One', memberCount: 3 };

beforeEach(() => {
  jest.clearAllMocks();
  userService.list.mockResolvedValue([admin, member]);
  userService.get.mockResolvedValue({ ...member, teamMemberships: [{ id: 9, role: 'workspaceManager', createdAt: '2026-02-02T00:00:00Z', team: { id: 4, name: 'Studio One' } }] });
  userService.setStatus.mockResolvedValue({ user: { ...member, isActive: false } });
  userService.deactivationImpact.mockResolvedValue({ workspaces: [] });
  userService.history.mockResolvedValue([]);
  userService.workspacesWithoutActiveOwner.mockResolvedValue([]);
});

afterEach(() => { jest.restoreAllMocks(); });

async function openDeactivation(user) {
  await screen.findByText('alex');
  await user.click(screen.getAllByRole('button', { name: 'Deactivate' })[1]);
  return screen.findByRole('dialog', { name: 'Deactivate account?' });
}

test('renders system users with account status and no legacy create/delete controls', async () => {
  render(<UserManagementPage />);
  expect(await screen.findByRole('heading', { name: 'System Users' })).toBeInTheDocument();
  expect(screen.getAllByText('System Administrator')).not.toHaveLength(0);
  expect(within(screen.getByRole('table')).getAllByText('Active')).toHaveLength(2);
  expect(screen.queryByRole('button', { name: /add system user/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /delete alex/i })).not.toBeInTheDocument();
});

test('search sends text, status, and role filters to the backend', async () => {
  const user = userEvent.setup();
  render(<UserManagementPage />);
  await screen.findByText('alex');
  await user.type(screen.getByRole('textbox', { name: 'Search users' }), 'alex');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by account status' }), 'active');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by account role' }), 'user');
  await user.click(screen.getByRole('button', { name: 'Search' }));
  await waitFor(() => expect(userService.list).toHaveBeenLastCalledWith({ q: 'alex', status: 'active', role: 'user' }));
});

test('user details show account and read-only workspace role assignments', async () => {
  const user = userEvent.setup();
  render(<UserManagementPage />);
  await screen.findByText('alex');
  const detailButtons = screen.getAllByRole('button', { name: 'Details' });
  await user.click(detailButtons[1]);
  expect(await screen.findByRole('dialog', { name: 'alex' })).toBeInTheDocument();
  expect(screen.getByText('Studio One')).toBeInTheDocument();
  expect(screen.getByText('Workspace Manager')).toBeInTheDocument();
  expect(userService.get).toHaveBeenCalledWith(2);
});

test('deactivation uses account status instead of deleting the user', async () => {
  const user = userEvent.setup();
  render(<UserManagementPage />);
  await screen.findByText('alex');
  expect(screen.getAllByRole('button', { name: 'Deactivate' })[0]).toBeDisabled();
  const dialog = await openDeactivation(user);
  expect(userService.deactivationImpact).toHaveBeenCalledWith(2);
  expect(userService.setStatus).not.toHaveBeenCalled();
  const confirm = within(dialog).getByRole('button', { name: 'Deactivate account' });
  await waitFor(() => expect(confirm).toBeEnabled());
  await user.click(confirm);
  await waitFor(() => expect(userService.setStatus).toHaveBeenCalledWith(2, 'inactive'));
  expect(await screen.findByText(/account is now inactive/i)).toBeInTheDocument();
});

test('inactive accounts expose an Activate action', async () => {
  userService.list.mockResolvedValue([{ ...member, isActive: false }]);
  userService.setStatus.mockResolvedValue({ user: { ...member, isActive: true } });
  const user = userEvent.setup();
  render(<UserManagementPage />);
  await user.click(await screen.findByRole('button', { name: 'Activate' }));
  expect(userService.setStatus).not.toHaveBeenCalled();
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Activate account' }));
  await waitFor(() => expect(userService.setStatus).toHaveBeenCalledWith(2, 'active'));
  expect(userService.deactivationImpact).not.toHaveBeenCalled();
});

test('cancelling deactivation leaves the account active', async () => {
  const user = userEvent.setup();
  render(<UserManagementPage />);
  const dialog = await openDeactivation(user);
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(userService.setStatus).not.toHaveBeenCalled();
  expect(within(screen.getByRole('table')).getAllByText('Active')).toHaveLength(2);
});

test('deactivating the only active Owner lists the workspaces and requires a reason', async () => {
  userService.deactivationImpact.mockResolvedValue({ workspaces: [studio] });
  const user = userEvent.setup();
  render(<UserManagementPage />);
  const dialog = await openDeactivation(user);
  expect(await within(dialog).findByText('Studio One')).toBeInTheDocument();
  expect(within(dialog).getByText('3 members')).toBeInTheDocument();
  expect(within(dialog).getByText(/1 workspace will have no active Owner/)).toBeInTheDocument();
  const confirm = within(dialog).getByRole('button', { name: 'Deactivate anyway' });
  expect(confirm).toBeDisabled();
  await user.type(within(dialog).getByRole('textbox', { name: 'Reason' }), 'Left the studio');
  expect(confirm).toBeEnabled();
  await user.click(confirm);
  await waitFor(() => expect(userService.setStatus).toHaveBeenCalledWith(2, 'inactive', 'Left the studio'));
});

test('a server-side Owner check updates the warning instead of deactivating', async () => {
  userService.setStatus.mockRejectedValue({ response: { status: 400, data: { message: 'This account is the only active Owner of 1 workspace. Enter a reason to continue.', code: 'REASON_REQUIRED', workspaces: [studio] } } });
  const user = userEvent.setup();
  render(<UserManagementPage />);
  const dialog = await openDeactivation(user);
  const confirm = within(dialog).getByRole('button', { name: 'Deactivate account' });
  await waitFor(() => expect(confirm).toBeEnabled());
  await user.click(confirm);
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('only active Owner of 1 workspace');
  expect(within(dialog).getByText('Studio One')).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Deactivate anyway' })).toBeDisabled();
});

test('account details show the platform account history', async () => {
  userService.history.mockResolvedValue([{ id: 'e1', action: 'account.deactivated', actorName: 'platform-admin', reason: 'Left the studio', details: { workspacesWithoutActiveOwner: [{ id: 4, name: 'Studio One' }] }, occurredAt: '2026-12-01T06:00:00Z' }]);
  const user = userEvent.setup();
  render(<UserManagementPage />);
  await screen.findByText('alex');
  await user.click(screen.getAllByRole('button', { name: 'Details' })[1]);
  const dialog = await screen.findByRole('dialog', { name: 'alex' });
  expect(userService.history).toHaveBeenCalledWith(2);
  expect(within(dialog).getByRole('heading', { name: 'Account history' })).toBeInTheDocument();
  expect(within(dialog).getByText('Deactivated')).toBeInTheDocument();
  expect(within(dialog).getByText(/by platform-admin/)).toBeInTheDocument();
  expect(within(dialog).getByText('Reason: Left the studio')).toBeInTheDocument();
  expect(within(dialog).getByText('Left without an active Owner: Studio One')).toBeInTheDocument();
});

test('workspaces without an active Owner are flagged and open the inactive Owner account', async () => {
  userService.workspacesWithoutActiveOwner.mockResolvedValue([{ id: 4, name: 'Studio One', memberCount: 3, owners: [{ id: 2, username: 'alex', isActive: false }] }]);
  const user = userEvent.setup();
  render(<UserManagementPage />);
  expect(await screen.findByRole('heading', { name: 'Workspaces without an active Owner (1)' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'View inactive Owner alex' }));
  expect(await screen.findByRole('dialog', { name: 'alex' })).toBeInTheDocument();
  expect(userService.get).toHaveBeenCalledWith(2);
});

test('a status change refreshes the list of workspaces without an active Owner', async () => {
  const user = userEvent.setup();
  render(<UserManagementPage />);
  await screen.findByText('alex');
  await waitFor(() => expect(userService.workspacesWithoutActiveOwner).toHaveBeenCalledTimes(1));
  const dialog = await openDeactivation(user);
  const confirm = within(dialog).getByRole('button', { name: 'Deactivate account' });
  await waitFor(() => expect(confirm).toBeEnabled());
  await user.click(confirm);
  await waitFor(() => expect(userService.workspacesWithoutActiveOwner).toHaveBeenCalledTimes(2));
});

test('cancelling deactivation leaves the account active', async () => {
  const user = userEvent.setup();
  render(<UserManagementPage />);
  await screen.findByText('alex');
  await user.click(screen.getAllByRole('button', { name: 'Deactivate' })[1]);
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
  expect(userService.setStatus).not.toHaveBeenCalled();
  expect(within(screen.getByRole('table')).getAllByText('Active')).toHaveLength(2);
});
