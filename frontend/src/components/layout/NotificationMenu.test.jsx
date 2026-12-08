import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import NotificationMenu from './NotificationMenu';
import { recycleBinService } from '../../services/recycleBinService';
jest.mock('../../services/recycleBinService', () => ({ recycleBinService: { notifications: jest.fn(), markRead: jest.fn(), markAllRead: jest.fn() } }));

const notice = (id, type, content = {}) => ({ id, cycleId: `cycle-${id}`, type, createdAt: new Date().toISOString(), readAt: null, content: { name: `${id}.png`, purgeAfter: new Date(Date.now() + 6.5 * 86400000).toISOString(), assetId: 9, ...content } });
const mount = () => render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><NotificationMenu /></MemoryRouter>);
const respond = (notifications, unread = notifications.filter((item) => !item.readAt).length) => recycleBinService.notifications.mockResolvedValue({ notifications, unread, total: notifications.length, pageSize: 30 });

beforeEach(() => { jest.clearAllMocks(); recycleBinService.markRead.mockResolvedValue({}); recycleBinService.markAllRead.mockResolvedValue({ read: 2 }); });

test('a trashed notification links to its deletion cycle; the unread dot marks it read without approving anything', async () => {
  respond([notice('city', 'asset.trashed')]);
  const user = userEvent.setup();
  mount();
  await user.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
  const link = screen.getByRole('link', { name: /city\.png/ });
  expect(link).toHaveAttribute('href', '/recycle-bin?cycle=cycle-city');
  expect(link).toHaveTextContent('Review in recycle bin');
  expect(link).toHaveTextContent('6 days left to recover');
  await user.click(screen.getByRole('button', { name: 'Mark city.png as read' }));
  await waitFor(() => expect(recycleBinService.markRead).toHaveBeenCalledWith('city'));
  expect(screen.getByRole('button', { name: 'Notifications, 0 unread' })).toBeInTheDocument();
  expect(screen.queryByText(/approved/i)).not.toBeInTheDocument();
});

test('the bell shows an unread badge and mark all as read clears it in one request', async () => {
  respond([notice('a', 'asset.trashed'), notice('b', 'asset.restored')]);
  const user = userEvent.setup();
  mount();
  const bell = await screen.findByRole('button', { name: 'Notifications, 2 unread' });
  expect(bell).toHaveTextContent('2');
  await user.click(bell);
  await user.click(screen.getByRole('button', { name: /Mark all as read/ }));
  expect(recycleBinService.markAllRead).toHaveBeenCalledTimes(1);
  expect(recycleBinService.markRead).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Notifications, 0 unread' })).not.toHaveTextContent('2');
  expect(screen.queryByRole('button', { name: 'Mark a.png as read' })).not.toBeInTheDocument();
});

test('restored notifications open the asset itself', async () => {
  respond([notice('hero', 'asset.objected_restored', { reason: 'Still used in level 3' })]);
  const user = userEvent.setup();
  mount();
  await user.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
  const link = screen.getByRole('link', { name: /hero\.png/ });
  expect(link).toHaveAttribute('href', '/assets/9');
  expect(link).toHaveTextContent('View asset');
  expect(link).toHaveTextContent('Still used in level 3');
});

test('the panel is a popover that closes with Escape and returns focus to the bell', async () => {
  respond([]);
  const user = userEvent.setup();
  mount();
  const bell = await screen.findByRole('button', { name: 'Notifications, 0 unread' });
  await user.click(bell);
  expect(screen.getByRole('dialog', { name: 'Notifications' })).toBeInTheDocument();
  expect(await screen.findByText("You're all caught up")).toBeInTheDocument();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog', { name: 'Notifications' })).not.toBeInTheDocument();
  expect(bell).toHaveFocus();
});

test('a recycle bin notice for an asset that was since restored stops counting down and opens the asset', async () => {
  respond([{ ...notice('menu', 'asset.trashed'), cycle: { status: 'restored', purgeAfter: new Date(Date.now() + 6.5 * 86400000).toISOString(), paused: false } }]);
  const user = userEvent.setup();
  mount();
  await user.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
  const link = screen.getByRole('link', { name: /menu\.png/ });
  expect(link).toHaveTextContent('Asset restored');
  expect(link).not.toHaveTextContent('left to recover');
  expect(link).toHaveAttribute('href', '/assets/9');
  expect(screen.queryByText(/Recovery deadlines can change/)).not.toBeInTheDocument();
});

test('a paused deletion case says so instead of showing a deadline', async () => {
  respond([{ ...notice('paused', 'asset.trashed'), cycle: { status: 'trashed', purgeAfter: null, paused: true } }]);
  const user = userEvent.setup();
  mount();
  await user.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
  const link = screen.getByRole('link', { name: /paused\.png/ });
  expect(link).toHaveTextContent('Deletion paused');
  expect(link).toHaveAttribute('href', '/recycle-bin?cycle=cycle-paused');
});
