import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import RecycleBinPage, { deadline } from './RecycleBinPage';
import { recycleBinService } from '../services/recycleBinService';
import { assetService } from '../services/assetService';
jest.mock('../services/recycleBinService', () => ({ recycleBinService: { list: jest.fn(), restore: jest.fn(), purge: jest.fn() } }));
jest.mock('../services/assetService', () => ({ assetService: { getPreview: jest.fn() } }));
let mockUser = { id: 2, teamRole: 'workspaceManager' };
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: mockUser }) }));
const HOUR = 3600000; const DAY = 24 * HOUR;
// The signed-in member (id 2, Ben) uploaded city.png; Alice (id 1) deleted it.
const cycle = { id: 'cycle-one', assetId: 7, targetName: 'city.png', uploaderId: 2, uploaderName: 'Ben', deletedBy: 1, deletedByName: 'Alice', deletedAt: new Date().toISOString(), purgeAfter: new Date(Date.now() + 7 * DAY).toISOString(), status: 'trashed', reason: 'Duplicate', canRestore: false, canObject: true };
const result = cycles => ({ cycles, total: cycles.length, pageSize: 30, permanentDeletionEnabled: true });
const mount = path => render(<MemoryRouter initialEntries={[path || '/recycle-bin']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><RecycleBinPage /></MemoryRouter>);
beforeEach(() => { jest.clearAllMocks(); mockUser = { id: 2, teamRole: 'workspaceManager' }; recycleBinService.list.mockResolvedValue(result([cycle])); recycleBinService.restore.mockResolvedValue({ restored: true }); });

test('an uploader without restore rights restores by objecting, with an optional reason, and gets a link to the asset', async () => {
  const user = userEvent.setup(); mount();
  expect(await screen.findByText('Uploaded by you · deleted by Alice', { exact: false })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Restore' }));
  const dialog = screen.getByRole('dialog', { name: 'Restore city.png?' });
  expect(dialog).toHaveTextContent('Alice deleted it');
  expect(dialog).toHaveTextContent('recorded as an objection');
  expect(within(dialog).queryByRole('checkbox')).not.toBeInTheDocument();
  await user.type(within(dialog).getByLabelText(/Why should it stay/), 'Still used in level 3');
  recycleBinService.list.mockResolvedValue(result([]));
  await user.click(within(dialog).getByRole('button', { name: 'Restore' }));
  await waitFor(() => expect(recycleBinService.restore).toHaveBeenCalledWith(7, 'cycle-one', true, 'Still used in level 3'));
  expect(await screen.findByText('city.png is back in the library.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open asset' })).toHaveAttribute('href', '/assets/7');
});

test('when both restore and objection are allowed there is one Restore button, and objecting is an option that defaults on', async () => {
  const user = userEvent.setup();
  recycleBinService.list.mockResolvedValue(result([{ ...cycle, canRestore: true, canObject: true }]));
  mount();
  expect(await screen.findAllByRole('button', { name: /Restore|Object/ })).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: 'Restore' }));
  const dialog = screen.getByRole('dialog');
  const objection = within(dialog).getByRole('checkbox', { name: /Tell Alice I disagree/ });
  expect(objection).toBeChecked();
  await user.click(objection);
  expect(within(dialog).queryByLabelText(/Why should it stay/)).not.toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: 'Restore' }));
  await waitFor(() => expect(recycleBinService.restore).toHaveBeenCalledWith(7, 'cycle-one', false, undefined));
});

test('an ordinary restore still asks for confirmation and can be cancelled', async () => {
  const user = userEvent.setup();
  recycleBinService.list.mockResolvedValue(result([{ ...cycle, uploaderId: 2, deletedBy: 2, deletedByName: 'Ben', canRestore: true, canObject: false }]));
  mount();
  expect(await screen.findByText(/Deleted by you \(uploader\)/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Restore' }));
  const dialog = screen.getByRole('dialog', { name: 'Restore city.png?' });
  expect(within(dialog).queryByRole('checkbox')).not.toBeInTheDocument();
  expect(dialog).not.toHaveTextContent('deleted it');
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(recycleBinService.restore).not.toHaveBeenCalled();
});

test('the deadline reads in plain words and is coloured by how soon the asset is gone for good', () => {
  const now = Date.parse('2026-11-12T12:00:00Z');
  const at = ms => new Date(now + ms).toISOString();
  expect(deadline({ status: 'trashed', purgeAfter: at(6.8 * DAY) }, now)).toMatchObject({ tone: 'calm', label: expect.stringMatching(/^6 days left · /) });
  expect(deadline({ status: 'trashed', purgeAfter: at(1.5 * DAY) }, now)).toMatchObject({ tone: 'soon', label: expect.stringMatching(/^1 day left · /) });
  expect(deadline({ status: 'trashed', purgeAfter: at(4.2 * HOUR) }, now)).toMatchObject({ tone: 'urgent', label: 'Deleted permanently in 5 hours' });
  expect(deadline({ status: 'trashed', purgeAfter: at(-HOUR) }, now)).toMatchObject({ tone: 'urgent', label: 'Recovery period ended' });
  expect(deadline({ status: 'trashed', holdReason: 'UPLOADER_UNAVAILABLE', purgeAfter: at(-HOUR) }, now)).toMatchObject({ tone: 'paused' });
});

test('paused permanent deletion is explained alongside the recovery deadline', async () => {
  const user = userEvent.setup();
  const soon = { ...cycle, purgeAfter: new Date(Date.now() + 4 * HOUR).toISOString() };
  recycleBinService.list.mockResolvedValue({ ...result([soon]), permanentDeletionEnabled: false });
  mount();
  expect(await screen.findByText('Recovery ends in 4 hours')).toBeInTheDocument();
  await user.click(screen.getByText('How deletion works'));
  expect(screen.getByText(/Permanent deletion is currently paused/)).toBeInTheDocument();
  expect(screen.getByText(/When permanent deletion is enabled/)).toHaveTextContent('Delete permanently');
  expect(screen.queryByRole('button', { name: 'Delete permanently' })).not.toBeInTheDocument();
});

test('an uploader can cancel and then confirm permanent deletion for their own upload', async () => {
  const user = userEvent.setup();
  recycleBinService.list.mockResolvedValue(result([
    { ...cycle, deletedBy: 2, canRestore: true, canObject: false, canPurge: true },
    { ...cycle, id: 'cycle-two', targetName: 'other.png', uploaderId: 1, canObject: false, canPurge: false }
  ]));
  recycleBinService.purge.mockResolvedValue({ status: 'purging' });
  mount();
  await user.click(await screen.findByText('How deletion works'));
  expect(screen.getByText(/If you uploaded the asset/)).toHaveTextContent('Delete permanently');
  expect(screen.getAllByRole('button', { name: 'Delete permanently' })).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: 'Delete permanently' }));
  const dialogName = 'Permanently delete city.png?';
  await user.click(within(screen.getByRole('dialog', { name: dialogName })).getByRole('button', { name: 'Cancel' }));
  expect(recycleBinService.purge).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Delete permanently' }));
  const dialog = screen.getByRole('dialog', { name: dialogName });
  expect(dialog).toHaveTextContent('all its file versions');
  recycleBinService.list.mockResolvedValue(result([{ ...cycle, status: 'purging', canObject: false, canPurge: false }]));
  await user.click(within(dialog).getByRole('button', { name: 'Delete permanently' }));
  expect(await screen.findByText('Permanently deleting city.png…')).toBeInTheDocument();
  expect(recycleBinService.purge).toHaveBeenCalledTimes(1);
  expect(recycleBinService.purge).toHaveBeenCalledWith(7, 'cycle-one');
  expect(await screen.findByText('Permanently deleting…')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Delete permanently' })).not.toBeInTheDocument();
});

test('purging and failed cleanup show their current status', async () => {
  recycleBinService.list.mockResolvedValue(result([
    { ...cycle, status: 'purging', canObject: false },
    { ...cycle, id: 'cycle-two', targetName: 'b.png', canObject: false, cleanup: { status: 'failed', nextAttemptAt: new Date().toISOString() } }
  ]));
  mount();
  expect(await screen.findByText('Permanently deleting…')).toBeInTheDocument();
  expect(screen.getByText('Permanent deletion failed · retrying')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Restore|Permanently delete|Empty bin/i })).not.toBeInTheDocument();
});

test('a notification link whose deletion is already resolved explains it, points to the activity and can be dismissed', async () => {
  const user = userEvent.setup();
  recycleBinService.list.mockImplementation(params => Promise.resolve(result(params.cycleId ? [] : [cycle])));
  mount('/recycle-bin?cycle=old-cycle');
  expect(await screen.findByText('This deletion has already been resolved')).toBeInTheDocument();
  expect(recycleBinService.list).toHaveBeenCalledWith({ page: 1 });
  expect(recycleBinService.list).toHaveBeenCalledWith({ cycleId: 'old-cycle' });
  expect(screen.getByRole('link', { name: 'See recycle bin activity' })).toHaveAttribute('href', '/audit-log?category=recycle');
  expect(screen.getByText('city.png')).toBeInTheDocument(); // the rest of the bin is still listed
  await user.click(screen.getByRole('button', { name: 'Dismiss' }));
  await waitFor(() => expect(screen.queryByText('This deletion has already been resolved')).not.toBeInTheDocument());
});

test('a notification link highlights its deletion inside the full list, even when it is on another page', async () => {
  const other = { ...cycle, id: 'cycle-two', targetName: 'other.png' };
  recycleBinService.list.mockImplementation(params => Promise.resolve(params.cycleId ? result([cycle]) : { cycles: [other], total: 31, pageSize: 30 }));
  mount('/recycle-bin?cycle=cycle-one');
  const list = await screen.findByRole('list', { name: 'Deleted assets' });
  const items = within(list).getAllByRole('listitem');
  expect(items).toHaveLength(2);
  expect(items[0]).toHaveTextContent('city.png');
  expect(items[0]).toHaveTextContent('From your notification');
  expect(items[0]).toHaveAttribute('aria-current', 'true');
  expect(items[1]).not.toHaveAttribute('aria-current');
  expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
});

test('the page explains itself by role and hides paging and extra links when there is one page', async () => {
  const { unmount } = mount();
  expect(await screen.findByText(/Deleted assets are normally recoverable for 7 days.*You can restore the ones you uploaded/)).toBeInTheDocument();
  expect(screen.getByText('How deletion works')).toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Recycle bin pages' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Library' })).not.toBeInTheDocument();
  unmount();
  mockUser = { id: 1, teamRole: 'workspaceOwner' };
  recycleBinService.list.mockResolvedValue(result([]));
  mount();
  expect(await screen.findByText(/You can restore any of them/)).toBeInTheDocument();
  expect(await screen.findByText('Nothing in the recycle bin')).toBeInTheDocument();
  expect(screen.getByText('Assets moved to the recycle bin will appear here.')).toBeInTheDocument();
});

test("a Collaborator sees other members' deleted assets as view only, and can preview them", async () => {
  mockUser = { id: 3, teamRole: 'collaborator' };
  assetService.getPreview.mockReturnValue(new Promise(() => {}));
  recycleBinService.list.mockResolvedValue(result([{ ...cycle, canRestore: false, canObject: false, preview: { originalname: 'city.png', mimetype: 'image/png', size: 5 } }]));
  mount();
  expect(await screen.findByText(/You can view them, and object if one of your own uploads was deleted/)).toBeInTheDocument();
  expect(await screen.findByText('Uploaded by Ben · deleted by Alice', { exact: false })).toBeInTheDocument();
  expect(screen.getByText('View only')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Restore|Object/ })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Preview city.png' })).toBeInTheDocument();
});

test('the preview shows who deleted the asset and why, and can start a restore', async () => {
  const user = userEvent.setup();
  assetService.getPreview.mockReturnValue(new Promise(() => {}));
  recycleBinService.list.mockResolvedValue(result([{ ...cycle, preview: { originalname: 'city.png', mimetype: 'image/png', size: 5 } }]));
  mount();
  await user.click(await screen.findByRole('button', { name: 'Preview city.png' }));
  const preview = screen.getByRole('dialog', { name: 'city.png' });
  expect(preview).toHaveTextContent('Uploaded by you · deleted by Alice');
  expect(preview).toHaveTextContent('“Duplicate”');
  await user.click(within(preview).getByRole('button', { name: 'Restore' }));
  expect(screen.getByRole('dialog', { name: 'Restore city.png?' })).toBeInTheDocument();
  expect(screen.queryByRole('dialog', { name: 'city.png' })).not.toBeInTheDocument();
});

test('deleted images show a protected thumbnail and preview through the recycle-bin route only', async () => {
  const user = userEvent.setup();
  const create = URL.createObjectURL;
  const revoke = URL.revokeObjectURL;
  URL.createObjectURL = jest.fn(() => 'blob:deleted-image');
  URL.revokeObjectURL = jest.fn();
  try {
    assetService.getPreview.mockResolvedValue(new Blob(['image'], { type: 'image/png' }));
    recycleBinService.list.mockResolvedValue(result([{
      ...cycle, deletedBy: 2, deletedByName: 'Ben', canObject: false, canRestore: true,
      preview: { originalname: 'city.png', mimetype: 'image/png', size: 5 }
    }]));
    const { unmount } = mount();
    expect(await screen.findByText('PNG · 5 B')).toBeInTheDocument();
    await waitFor(() => expect(assetService.getPreview).toHaveBeenCalledWith(7, expect.any(AbortSignal), { recycleCycleId: 'cycle-one' }));
    await user.click(screen.getByRole('button', { name: 'Preview city.png' }));
    expect(await within(screen.getByRole('dialog', { name: 'city.png' })).findByRole('img')).toHaveAttribute('src', 'blob:deleted-image');
    expect(assetService.getPreview.mock.calls.every(call => call[2]?.recycleCycleId === 'cycle-one')).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:deleted-image');
    unmount();
  } finally {
    URL.createObjectURL = create;
    URL.revokeObjectURL = revoke;
  }
});

function Location() { const location = useLocation(); return <output data-testid="location">{location.search}</output>; }
const mountWithUrl = path => render(<MemoryRouter initialEntries={[path || '/recycle-bin']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><RecycleBinPage /><Location /></MemoryRouter>);

test('search, filter and sort are sent to the server and kept in the address bar', async () => {
  const user = userEvent.setup();
  mountWithUrl();
  await screen.findByText('city.png');
  await user.type(screen.getByLabelText('Search deleted assets'), 'city');
  await waitFor(() => expect(recycleBinService.list).toHaveBeenLastCalledWith({ page: 1, q: 'city' }));
  await user.selectOptions(screen.getByLabelText('Show'), 'My uploads');
  await waitFor(() => expect(recycleBinService.list).toHaveBeenLastCalledWith({ page: 1, q: 'city', scope: 'my-uploads' }));
  await user.selectOptions(screen.getByLabelText('Sort'), 'Name (A–Z)');
  await waitFor(() => expect(recycleBinService.list).toHaveBeenLastCalledWith({ page: 1, q: 'city', scope: 'my-uploads', sort: 'name' }));
  expect(screen.getByTestId('location')).toHaveTextContent('?q=city&filter=my-uploads&sort=name');
});

test('filters are restored from the address bar, and a filtered empty result offers to clear them', async () => {
  const user = userEvent.setup();
  recycleBinService.list.mockImplementation(params => Promise.resolve(result(params.q ? [] : [cycle])));
  mountWithUrl('/recycle-bin?q=lava&filter=my-uploads&sort=newest');
  await waitFor(() => expect(recycleBinService.list).toHaveBeenCalledWith({ page: 1, q: 'lava', scope: 'my-uploads', sort: 'newest' }));
  expect(screen.getByLabelText('Search deleted assets')).toHaveValue('lava');
  expect(await screen.findByText('No deleted assets match')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(await screen.findByText('city.png')).toBeInTheDocument();
  expect(screen.getByTestId('location')).toHaveTextContent('?sort=newest');
});

test('Collaborators are not offered a "Deleted by me" filter', async () => {
  mockUser = { id: 3, teamRole: 'collaborator' };
  recycleBinService.list.mockResolvedValue(result([{ ...cycle, canObject: false }]));
  mount();
  await screen.findByText('city.png');
  expect(within(screen.getByLabelText('Show')).queryByRole('option', { name: 'Deleted by me' })).not.toBeInTheDocument();
});

test('an Owner can restore several assets at once and sees which ones failed', async () => {
  const user = userEvent.setup();
  mockUser = { id: 1, teamRole: 'workspaceOwner' };
  const second = { ...cycle, id: 'cycle-two', assetId: 8, targetName: 'tiles.png' };
  const third = { ...cycle, id: 'cycle-three', assetId: 9, targetName: 'boss.json' };
  recycleBinService.list.mockResolvedValue(result([{ ...cycle, canRestore: true, canObject: false }, { ...second, canRestore: true, canObject: false }, { ...third, canRestore: true, canObject: false }]));
  recycleBinService.restore.mockImplementation(assetId => (assetId === 9 ? Promise.reject({ response: { data: { message: 'Permission changed' } } }) : Promise.resolve({})));
  mount();
  await user.click(await screen.findByLabelText('Select all'));
  expect(screen.getByText('3 selected')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Restore (3)' }));
  const dialog = screen.getByRole('dialog', { name: 'Restore 3 assets?' });
  expect(within(dialog).getByText('tiles.png')).toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: 'Restore 3 assets' }));
  await waitFor(() => expect(recycleBinService.restore).toHaveBeenCalledTimes(3));
  expect(recycleBinService.restore).toHaveBeenCalledWith(8, 'cycle-two', false);
  expect(await screen.findByText('2 assets are back in the library.')).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('boss.json: Permission changed');
});

test('assets that can only be restored with an objection are left out of bulk selection', async () => {
  recycleBinService.list.mockResolvedValue(result([cycle]));
  mount();
  await screen.findByText('city.png');
  expect(screen.queryByLabelText('Select city.png')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Select all')).not.toBeInTheDocument();
});

test('the uploader can permanently delete several assets at once, only after confirming', async () => {
  const user = userEvent.setup();
  const mine = { ...cycle, deletedBy: 2, canRestore: true, canObject: false, canPurge: true };
  const second = { ...mine, id: 'cycle-two', assetId: 8, targetName: 'tiles.png' };
  const others = { ...cycle, id: 'cycle-three', assetId: 9, targetName: 'boss.json', uploaderId: 1, canRestore: true, canObject: false, canPurge: false };
  recycleBinService.list.mockResolvedValue(result([mine, second, others]));
  recycleBinService.purge.mockResolvedValue({ status: 'purging' });
  mount();
  await user.click(await screen.findByLabelText('Select all'));
  expect(screen.getByText('3 selected')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Restore (3)' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Delete permanently (2)' }));
  const dialog = screen.getByRole('dialog', { name: 'Permanently delete 2 assets?' });
  expect(within(dialog).getByText('tiles.png')).toBeInTheDocument();
  expect(within(dialog).queryByText('boss.json')).not.toBeInTheDocument();
  const confirm = within(dialog).getByRole('button', { name: 'Delete 2 assets permanently' });
  expect(confirm).toBeDisabled();
  await user.click(within(dialog).getByLabelText('I understand these assets can’t be restored'));
  recycleBinService.list.mockResolvedValue(result([{ ...mine, status: 'purging', canPurge: false, canRestore: false }, { ...second, status: 'purging', canPurge: false, canRestore: false }, others]));
  await user.click(confirm);
  await waitFor(() => expect(recycleBinService.purge).toHaveBeenCalledTimes(2));
  expect(recycleBinService.purge).toHaveBeenCalledWith(8, 'cycle-two');
  expect(await screen.findByText('Permanently deleting 2 assets…')).toBeInTheDocument();
});

test('a requested permanent deletion reports when it has finished', async () => {
  const user = userEvent.setup();
  const mine = { ...cycle, deletedBy: 2, canRestore: true, canObject: false, canPurge: true };
  recycleBinService.list.mockResolvedValue(result([mine]));
  recycleBinService.purge.mockResolvedValue({ status: 'purging' });
  mount();
  await user.click(await screen.findByRole('button', { name: 'Delete permanently' }));
  recycleBinService.list.mockImplementation(params => Promise.resolve(params?.cycleId ? { cycles: [] } : result([])));
  await user.click(within(screen.getByRole('dialog', { name: 'Permanently delete city.png?' })).getByRole('button', { name: 'Delete permanently' }));
  expect(await screen.findByText('city.png was permanently deleted.', {}, { timeout: 4000 })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Dismiss message' }));
  expect(screen.queryByText('city.png was permanently deleted.')).not.toBeInTheDocument();
});

