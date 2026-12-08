import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import WorkspaceSwitcher from './WorkspaceSwitcher';
import { teamService } from '../../services/teamService';

const mockActivateTeam = jest.fn();
let mockNames = {};
let mockTeam;
const memberships = [
  { id: 2, name: 'Northstar', role: 'workspaceOwner' },
  { id: 8, name: 'Side Quest', role: 'workspaceManager' },
];

jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 7, team: mockTeam, teamRole: 'workspaceOwner' },
    activateTeam: mockActivateTeam, workspaceNames: mockNames,
  }),
}));

jest.mock('../../services/teamService', () => ({
  teamService: { list: jest.fn() },
}));

beforeEach(() => {
  jest.clearAllMocks(); mockNames = {};
  mockTeam = { id: 2, name: 'Northstar' };
  teamService.list.mockResolvedValue({ teams: memberships });
});

test('loads memberships and identifies the active workspace', async () => {
  render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><WorkspaceSwitcher /></MemoryRouter>);
  expect(await screen.findByRole('option', { name: /side quest.*manager/i })).toBeInTheDocument();
  const selector = screen.getByRole('combobox', { name: /active workspace/i });
  expect(selector).toHaveValue('2');
  expect(screen.getByText(/workspace owner access/i)).toBeInTheDocument();
});

test('persists the selected workspace context before navigation', async () => {
  const onNavigate = jest.fn();
  render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><WorkspaceSwitcher onNavigate={onNavigate} /></MemoryRouter>);
  await screen.findByRole('option', { name: /side quest.*manager/i });
  const selector = screen.getByRole('combobox', { name: /active workspace/i });
  fireEvent.change(selector, { target: { value: '8' } });
  await waitFor(() => expect(mockActivateTeam).toHaveBeenCalledWith({ id: 8, name: 'Side Quest' }, 'workspaceManager'));
  expect(onNavigate).toHaveBeenCalled();
});

test('name overlay wins over a delayed old list response without refetching or selecting a workspace', async () => {
  let resolve; teamService.list.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  const view = render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><WorkspaceSwitcher /></MemoryRouter>);
  mockNames = { 2: 'Updated workspace' }; view.rerender(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><WorkspaceSwitcher /></MemoryRouter>);
  await act(async () => resolve({ teams: [{ id: 2, name: 'Old workspace', role: 'workspaceOwner' }] }));
  expect(screen.getByRole('option', { name: /Updated workspace/ })).toBeInTheDocument();
  expect(teamService.list).toHaveBeenCalledTimes(1); expect(mockActivateTeam).not.toHaveBeenCalled();
});

test('shows a newly activated workspace before the membership request finishes', async () => {
  const switcher = <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><WorkspaceSwitcher /></MemoryRouter>;
  const view = render(switcher);
  await screen.findByRole('option', { name: /side quest/i });

  let finishRefresh;
  teamService.list.mockImplementationOnce(() => new Promise(resolve => { finishRefresh = resolve; }));
  mockTeam = { id: 12, name: 'New studio' };
  view.rerender(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><WorkspaceSwitcher /></MemoryRouter>);
  const selector = screen.getByRole('combobox', { name: /active workspace/i });
  expect(selector).toHaveValue('12');
  expect(screen.getByRole('option', { name: /new studio.*owner/i })).toBeInTheDocument();
  expect(screen.getByRole('option', { name: /northstar/i })).toBeInTheDocument();
  expect(teamService.list).toHaveBeenCalledTimes(2);

  await act(async () => finishRefresh({ teams: [...memberships, { ...mockTeam, role: 'workspaceOwner' }] }));
  expect(screen.getAllByRole('option', { name: /new studio/i })).toHaveLength(1);
  expect(selector).toHaveValue('12');
});

test('a late membership response from the previous workspace cannot replace a newer list', async () => {
  let finishOld;
  teamService.list.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }));
  const view = render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><WorkspaceSwitcher /></MemoryRouter>);

  mockTeam = { id: 12, name: 'New studio' };
  teamService.list.mockResolvedValue({ teams: [...memberships, { ...mockTeam, role: 'workspaceOwner' }] });
  view.rerender(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><WorkspaceSwitcher /></MemoryRouter>);
  await screen.findByRole('option', { name: /side quest/i });
  await act(async () => finishOld({ teams: [memberships[0]] }));

  expect(screen.getByRole('combobox', { name: /active workspace/i })).toHaveValue('12');
  expect(screen.getByRole('option', { name: /side quest/i })).toBeInTheDocument();
});
