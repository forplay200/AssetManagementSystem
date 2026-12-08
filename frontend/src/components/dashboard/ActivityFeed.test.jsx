import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ActivityFeed from './ActivityFeed';
import { auditService } from '../../services/auditService';
import { useAuth } from '../../context/AuthContext';
jest.mock('../../services/auditService', () => ({ auditService: { workspace: jest.fn() } }));
jest.mock('../../context/AuthContext', () => ({ useAuth: jest.fn() }));
const mount = props => render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><ActivityFeed {...props} /></MemoryRouter>);
const legacy = { recentUploads: [{ id: 3, originalname: 'boss_theme.ogg', uploadedAt: '2026-11-04T10:00:00Z', uploader: { username: 'Ben' } }], recentUsers: [] };
beforeEach(() => jest.clearAllMocks());

test('with the audit log on, the dashboard shows the latest recorded events and links to the full log', async () => {
  useAuth.mockReturnValue({ user: { team: { governanceEnabled: true } } });
  auditService.workspace.mockResolvedValue({ events: [{ id: 'e1', action: 'asset.trashed', result: 'success', actorName: 'Alice', actorRole: 'workspaceOwner', occurredAt: '2026-11-04T12:00:00Z', assetId: 7, assetAvailable: false, targetName: 'old.psd', details: {} }], nextCursor: null });
  mount(legacy);
  expect(await screen.findByRole('listitem')).toHaveTextContent('Alice Owner moved old.psd');
  expect(auditService.workspace).toHaveBeenCalledWith({ limit: 5 });
  expect(screen.getByRole('link', { name: /View audit log/ })).toHaveAttribute('href', '/audit-log');
});

test('falls back to recent uploads when the audit log is off or cannot be read', async () => {
  useAuth.mockReturnValue({ user: { team: { governanceEnabled: true } } });
  auditService.workspace.mockRejectedValue(new Error('offline'));
  const { unmount } = mount(legacy);
  expect(await screen.findByText('Recent uploads and members')).toBeInTheDocument();
  unmount();
  useAuth.mockReturnValue({ user: { team: { governanceEnabled: false } } });
  mount(legacy);
  expect(screen.getByText('Ben uploaded an asset')).toBeInTheDocument();
  expect(auditService.workspace).toHaveBeenCalledTimes(1);
});
