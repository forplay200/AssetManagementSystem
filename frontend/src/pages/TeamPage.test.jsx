import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TeamPage from './TeamPage';
import { teamService } from '../services/teamService';

const mockActivateTeam = jest.fn();
const mockUpdateName = jest.fn();
let mockRole = 'workspaceOwner';
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 1 }, activateTeam: mockActivateTeam, token: 'session-token', updateWorkspaceName: mockUpdateName }) }));
jest.mock('../hooks/usePermissions', () => ({ usePermissions: () => ({ can: () => true, role: mockRole }) }));
jest.mock('../services/teamService', () => ({ teamService: { rename: jest.fn(), current: jest.fn(), updateMemberRole: jest.fn(), removeMember: jest.fn(), regenerateInviteCode: jest.fn() } }));

beforeEach(() => {
  jest.clearAllMocks(); mockRole = 'workspaceOwner';
  teamService.current.mockResolvedValue({ role: 'workspaceOwner', team: { id: 4, name: 'Studio', inviteCode: 'OLD-CODE', members: [{ id: 2, username: 'Alex', role: 'collaborator' }] } });
});

test('cancelling role changes preserves existing access', async () => {
  const user = userEvent.setup();
  render(<TeamPage />);
  await user.selectOptions(await screen.findByRole('combobox', { name: 'Role for Alex' }), 'workspaceManager');
  expect(teamService.updateMemberRole).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('combobox', { name: 'Role for Alex' })).toHaveValue('collaborator');
  expect(teamService.updateMemberRole).not.toHaveBeenCalled();
});

test('invitation rotation shows its impact and only changes the code after confirmation', async () => {
  teamService.regenerateInviteCode.mockResolvedValue({ inviteCode: 'NEW-CODE' });
  const user = userEvent.setup();
  render(<TeamPage />);
  await user.click(await screen.findByRole('button', { name: 'Rotate code' }));
  expect(screen.getByText(/old code will stop working immediately/i)).toBeInTheDocument();
  expect(teamService.regenerateInviteCode).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Rotate code' }));
  await user.click(await screen.findByRole('button', { name: 'Show code' }));
  expect(screen.getByText('NEW-CODE')).toBeInTheDocument();
  expect(teamService.regenerateInviteCode).toHaveBeenCalledTimes(1);
});

test('workspace rename merges name only, preserves members/invite and syncs context', async () => {
  teamService.rename.mockResolvedValue({ team: { id: 4, name: 'New studio' }, role: 'workspaceOwner' });
  const user = userEvent.setup(); render(<TeamPage />);
  await user.click(await screen.findByRole('button', { name: 'Rename workspace' }));
  await user.clear(screen.getByLabelText('Name')); await user.type(screen.getByLabelText('Name'), 'New studio');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('New studio');
  await user.click(await screen.findByRole('button', { name: 'Show code' }));
  expect(screen.getByText('OLD-CODE')).toBeInTheDocument(); expect(screen.getByText('Alex')).toBeInTheDocument();
  expect(mockUpdateName).toHaveBeenCalledWith({ id: 4, name: 'New studio' }, 'session-token');
  expect(teamService.current).toHaveBeenCalledTimes(1);
});
test.each(['workspaceManager', 'collaborator'])('workspace rename is hidden for %s', async role => {
  mockRole = role; render(<TeamPage />); await screen.findByText('Studio');
  expect(screen.queryByRole('button', { name: 'Rename workspace' })).not.toBeInTheDocument();
});

test('role changes refresh in place and lock the row while saving', async () => {
  teamService.updateMemberRole.mockResolvedValue({});
  const user = userEvent.setup();
  render(<TeamPage />);
  const select = await screen.findByRole('combobox', { name: 'Role for Alex' });
  let finishReload;
  teamService.current.mockReturnValueOnce(new Promise(resolve => { finishReload = resolve; }));
  await user.selectOptions(select, 'workspaceManager');
  await user.click(screen.getByRole('button', { name: 'Change role' }));
  expect(teamService.updateMemberRole).toHaveBeenCalledWith(2, 'workspaceManager');
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Role for Alex' })).toBeDisabled());
  expect(screen.queryByLabelText('Loading team')).not.toBeInTheDocument();
  finishReload({ role: 'workspaceOwner', team: { id: 4, name: 'Studio', inviteCode: 'OLD-CODE', members: [{ id: 2, username: 'Alex', role: 'workspaceManager' }] } });
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Role for Alex' })).toBeEnabled());
  expect(screen.getByRole('combobox', { name: 'Role for Alex' })).toHaveValue('workspaceManager');
});

test('the last owner sees a locked role instead of a role picker', async () => {
  teamService.current.mockResolvedValue({ role: 'workspaceOwner', team: { id: 4, name: 'Studio', inviteCode: 'OLD-CODE', members: [{ id: 1, username: 'Sam', role: 'workspaceOwner' }, { id: 2, username: 'Alex', role: 'collaborator' }] } });
  render(<TeamPage />);
  await screen.findByRole('combobox', { name: 'Role for Alex' });
  expect(screen.queryByRole('combobox', { name: 'Role for Sam' })).not.toBeInTheDocument();
  expect(screen.getByText(/assign another owner before changing this role/i)).toBeInTheDocument();
});

test('invitation code is hidden until revealed', async () => {
  const user = userEvent.setup();
  render(<TeamPage />);
  const reveal = await screen.findByRole('button', { name: 'Show code' });
  expect(screen.queryByText('OLD-CODE')).not.toBeInTheDocument();
  await user.click(reveal);
  expect(screen.getByText('OLD-CODE')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Hide code' }));
  expect(screen.queryByText('OLD-CODE')).not.toBeInTheDocument();
});

test('role permissions are explained under the page title, like other workspace help', async () => {
  const user = userEvent.setup();
  render(<TeamPage />);
  await user.click(await screen.findByText('What can each role do?'));
  expect(screen.getByText(/edit, version and delete the ones they uploaded/)).toBeInTheDocument();
  expect(screen.getByText(/Cannot download, upload or change them/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Role permissions' })).not.toBeInTheDocument();
});

test('page summary counts members by role', async () => {
  render(<TeamPage />);
  expect(await screen.findByText('1 member · 1 Collaborator')).toBeInTheDocument();
});

test('members can be filtered by name, email and role', async () => {
  teamService.current.mockResolvedValue({ role: 'workspaceOwner', team: { id: 4, name: 'Studio', inviteCode: 'OLD-CODE', members: [{ id: 2, username: 'Alex', email: 'alex@example.test', role: 'collaborator' }, { id: 3, username: 'Blake', email: 'blake@example.test', role: 'workspaceManager' }] } });
  const user = userEvent.setup();
  render(<TeamPage />);
  await user.type(await screen.findByRole('searchbox', { name: 'Search members' }), 'blake@');
  expect(screen.queryByText('Alex')).not.toBeInTheDocument();
  expect(screen.getByText('Blake')).toBeInTheDocument();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by role' }), 'collaborator');
  expect(screen.getByText(/No members match these filters/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(screen.getByText('Alex')).toBeInTheDocument();
  expect(screen.getByText('Blake')).toBeInTheDocument();
  expect(screen.getByRole('searchbox', { name: 'Search members' })).toHaveValue('');
});

test('a failed copy reveals the code and explains how to copy it', async () => {
  const user = userEvent.setup();
  jest.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'));
  render(<TeamPage />);
  await user.click(await screen.findByRole('button', { name: 'Copy code' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/could not be copied/);
  expect(screen.getByText('OLD-CODE')).toBeInTheDocument();
});
