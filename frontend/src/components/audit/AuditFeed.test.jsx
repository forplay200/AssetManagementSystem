import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import AuditFeed from './AuditFeed';
import AuditEvent from './AuditEvent';
import { auditService } from '../../services/auditService';
import { teamService } from '../../services/teamService';
jest.mock('../../services/auditService', () => ({ auditService: { workspace: jest.fn(), asset: jest.fn() } }));
jest.mock('../../services/teamService', () => ({ teamService: { current: jest.fn() } }));
const event = { id: 'one', action: 'member.role_changed', result: 'success', actorName: 'Alice', actorRole: 'workspaceOwner', occurredAt: '2026-11-04T12:00:00Z', targetName: 'Studio', before: { userId: 2, role: 'workspaceManager' }, after: { userId: 2, role: 'collaborator' }, details: { memberName: 'Ben' } };
const future = { v7_startTransition: true, v7_relativeSplatPath: true };
function Location() { const location = useLocation(); return <output data-testid="location">{location.search}</output>; }
const mount = (jsx, path = '/audit-log') => render(<MemoryRouter future={future} initialEntries={[path]}>{jsx}<Location /></MemoryRouter>);
const row = jsx => mount(<ol>{jsx}</ol>);
const startOfDay = daysAgo => { const date = new Date(); date.setDate(date.getDate() - daysAgo); date.setHours(0, 0, 0, 0); return date.toISOString(); };
beforeEach(() => {
  jest.clearAllMocks();
  auditService.workspace.mockResolvedValue({ events: [], nextCursor: null }); auditService.asset.mockResolvedValue({ events: [], nextCursor: null });
  teamService.current.mockResolvedValue({ team: { members: [{ id: 1, username: 'Alice', role: 'workspaceOwner' }, { id: 2, username: 'Ben', role: 'workspaceManager' }] } });
});

test('role history reads as one sentence with the acting Owner, the affected member and both roles', () => {
  row(<AuditEvent event={event} />);
  const item = screen.getByRole('listitem');
  expect(item).toHaveTextContent('Alice Owner changed Ben’s role');
  expect(item).toHaveTextContent('Manager → changed to Collaborator');
  expect(screen.queryByText('success')).not.toBeInTheDocument();
});

test('blocked and failed events read as attempts and carry a visible status', () => {
  row(<AuditEvent event={{ ...event, id: 'b', action: 'asset.trashed', result: 'denied', actorName: 'Ben', actorRole: 'workspaceManager', assetId: 7, assetAvailable: true, targetName: 'city.png', before: null, after: null, details: { httpStatus: 403 } }} />);
  const item = screen.getByRole('listitem');
  expect(item).toHaveTextContent('Ben Manager tried to move city.png to the recycle bin');
  expect(within(item).getByText('Blocked')).toBeInTheDocument();
});

test('renames and tag edits show what changed without opening details', () => {
  const { unmount } = row(<AuditEvent event={{ ...event, id: 'r', action: 'asset.renamed', assetId: 7, assetAvailable: true, targetName: 'hero.glb', before: { displayName: 'knight_final2.glb' }, after: { displayName: 'hero.glb' }, details: {} }} />);
  expect(screen.getByText('knight_final2.glb')).toBeInTheDocument();
  expect(screen.queryByText(/field change/)).not.toBeInTheDocument();
  unmount();
  const first = row(<AuditEvent event={{ ...event, id: 'r0', action: 'asset.renamed', assetId: 7, assetAvailable: true, targetName: 'hero.glb', before: { displayName: null }, after: { displayName: 'hero.glb' }, details: {} }} />);
  expect(screen.getByRole('listitem')).toHaveTextContent('its file name → changed to hero.glb');
  expect(screen.getByText('its file name').tagName).not.toBe('DEL');
  first.unmount();
  row(<AuditEvent event={{ ...event, id: 't', action: 'asset.tags_changed', assetId: 7, assetAvailable: true, targetName: 'tiles.png', before: { tags: ['temp'] }, after: { tags: ['forest'] }, details: { addedTags: ['forest'], removedTags: ['temp'] } }} />);
  expect(screen.getByRole('listitem')).toHaveTextContent('Added tag + forest');
  expect(screen.getByRole('listitem')).toHaveTextContent('Removed tag temp');
});

test('metadata added to an asset that had none shows only the real field change', () => {
  row(<AuditEvent event={{ ...event, id: 'm', action: 'asset.metadata_changed', assetId: 7, assetAvailable: true, targetName: 'hero.obj', before: { tags: [], metadata: null, displayName: 'hero.obj' }, after: { tags: [], metadata: { description: 'Main hero' }, displayName: 'hero.obj' }, details: {} }} />);
  const item = screen.getByRole('listitem');
  expect(item).toHaveTextContent('Description: — → changed to Main hero');
  expect(item).not.toHaveTextContent('Metadata:');
});

test('one download and one AI request each collapse into a single row showing their progress', async () => {
  const asset = { assetId: 7, assetAvailable: true, targetName: 'hero.glb', before: null, after: null };
  auditService.workspace.mockResolvedValue({ nextCursor: null, events: [
    { ...event, ...asset, id: 'd2', action: 'asset.download', result: 'completed', correlationId: 'c1', occurredAt: '2026-11-04T12:00:05Z', details: { format: 'original' } },
    { ...event, ...asset, id: 'd1', action: 'asset.download', result: 'requested', correlationId: 'c1', occurredAt: '2026-11-04T12:00:04Z', details: { format: 'original' } },
    { ...event, ...asset, id: 'a2', action: 'asset.ai_suggestions_ready', actorName: 'System', actorRole: 'system', occurredAt: '2026-11-04T11:00:30Z', details: { requestId: 'r1', applied: false } },
    { ...event, ...asset, id: 'a1', action: 'asset.ai_requested', occurredAt: '2026-11-04T11:00:00Z', details: { requestId: 'r1' } }
  ] });
  mount(<AuditFeed />);
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2));
  const [download, ai] = screen.getAllByRole('listitem');
  expect(download).toHaveTextContent('Alice Owner downloaded hero.glb');
  expect(download).toHaveTextContent('Requested → then Sent by server');
  expect(ai).toHaveTextContent('Alice Owner requested AI suggestions for hero.glb');
  expect(ai).toHaveTextContent('Requested → then Ready → then Not applied yet');
  expect(screen.getByText('2 events')).toBeInTheDocument();
});

test('Workspace feed applies filters immediately, shows them as removable chips and paginates without duplicates', async () => {
  const user = userEvent.setup();
  auditService.workspace.mockResolvedValueOnce({ events: [event], nextCursor: 'next-page' }).mockResolvedValueOnce({ events: [event, { ...event, id: 'two', actorName: 'Other' }], nextCursor: null });
  mount(<AuditFeed />);
  await user.click(await screen.findByRole('button', { name: 'Load older activity' }));
  expect(auditService.workspace).toHaveBeenLastCalledWith({ cursor: 'next-page' });
  expect(await screen.findByText('Other')).toBeInTheDocument(); expect(screen.getAllByText('Alice')).toHaveLength(1);
  expect(screen.getByText('Start of recorded history')).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Members, roles and folders' }));
  await waitFor(() => expect(auditService.workspace).toHaveBeenLastCalledWith({ category: 'workspace' }));
  expect(screen.getByRole('button', { name: 'Members, roles and folders' })).toHaveAttribute('aria-pressed', 'true');
  await user.type(screen.getByLabelText('Object'), 'hero');
  await waitFor(() => expect(auditService.workspace).toHaveBeenLastCalledWith({ category: 'workspace', targetName: 'hero' }));
  expect(within(screen.getByRole('list', { name: 'Active filters' })).getAllByRole('button')).toHaveLength(2);

  await user.click(screen.getByRole('button', { name: 'Remove filter Object: hero' }));
  await waitFor(() => expect(auditService.workspace).toHaveBeenLastCalledWith({ category: 'workspace' }));
  expect(screen.getByLabelText('Object')).toHaveValue('');
});

test('people are chosen from the member list, with a free-text option for former members', async () => {
  const user = userEvent.setup();
  mount(<AuditFeed />);
  const person = screen.getByLabelText('Person');
  await screen.findByRole('option', { name: 'Ben (Manager)' });
  await user.selectOptions(person, 'Ben (Manager)');
  await waitFor(() => expect(auditService.workspace).toHaveBeenLastCalledWith({ actorId: '2' }));
  expect(screen.getByRole('button', { name: 'Remove filter Person: Ben' })).toBeInTheDocument();
  await user.selectOptions(person, 'Someone else…');
  await user.type(screen.getByLabelText('Person name'), 'Carol');
  await waitFor(() => expect(auditService.workspace).toHaveBeenLastCalledWith({ actorName: 'Carol' }));
});

test('date presets send a start date, and an invalid custom range is caught before any request', async () => {
  const user = userEvent.setup();
  mount(<AuditFeed />);
  await waitFor(() => expect(auditService.workspace).toHaveBeenCalledTimes(1));
  await user.selectOptions(screen.getByLabelText('Date range'), 'Last 7 days');
  await waitFor(() => expect(auditService.workspace).toHaveBeenLastCalledWith({ from: startOfDay(6) }));
  expect(screen.getByRole('button', { name: 'Remove filter Last 7 days' })).toBeInTheDocument();

  await user.selectOptions(screen.getByLabelText('Date range'), 'Custom range…');
  fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-11-01' } });
  await waitFor(() => expect(auditService.workspace.mock.calls.at(-1)[0]).toEqual({ to: new Date('2026-11-01T23:59:59.999').toISOString() }));
  const calls = auditService.workspace.mock.calls.length;
  fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-05' } });
  expect(await screen.findByRole('alert')).toHaveTextContent('start date must be on or before the end date');
  expect(auditService.workspace).toHaveBeenCalledTimes(calls);
});

test('the workspace page restores filters from the address bar and keeps it up to date', async () => {
  const user = userEvent.setup();
  mount(<AuditFeed syncUrl />, '/audit-log?category=recycle&range=7d&person=2&bogus=1');
  await waitFor(() => expect(auditService.workspace).toHaveBeenCalledWith({ category: 'recycle', actorId: '2', from: startOfDay(6) }));
  expect(auditService.workspace).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Recycle bin' })).toHaveAttribute('aria-pressed', 'true');
  await user.click(screen.getByRole('button', { name: 'Downloads' }));
  await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('?category=downloads&person=2&range=7d'));
  await user.click(screen.getByRole('button', { name: 'Clear all' }));
  await waitFor(() => expect(screen.getByTestId('location')).toBeEmptyDOMElement());
});

test('empty results distinguish "nothing recorded" from "filters hide everything"', async () => {
  const user = userEvent.setup();
  mount(<AuditFeed />);
  expect(await screen.findByText('No activity recorded yet')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Downloads' }));
  expect(await screen.findByText('No events match these filters')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(await screen.findByText('No activity recorded yet')).toBeInTheDocument();
});

test('Asset feed uses its own endpoint, hides the object filter, leaves the URL alone and can retry a failed request', async () => {
  const user = userEvent.setup(); auditService.asset.mockRejectedValueOnce({ response: { data: { message: 'Temporarily unavailable' } } }).mockResolvedValue({ events: [{ ...event, action: 'asset.renamed', assetId: 7, assetAvailable: true, targetName: 'hero.glb', before: { displayName: 'a' }, after: { displayName: 'b' } }], nextCursor: null });
  mount(<AuditFeed assetId={7} />, '/assets/7?panel=details');
  expect(await screen.findByRole('alert')).toHaveTextContent('Temporarily unavailable');
  expect(screen.queryByLabelText('Object')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('this asset')).toBeInTheDocument();
  expect(auditService.asset).toHaveBeenCalledWith(7, {}); expect(auditService.workspace).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Comments' }));
  await waitFor(() => expect(auditService.asset).toHaveBeenLastCalledWith(7, { category: 'comments' }));
  expect(screen.getByTestId('location')).toHaveTextContent('?panel=details');
});

test('in an asset Activity, editing sessions fold into the edits, except when viewing Editing sessions', async () => {
  const user = userEvent.setup();
  const base = { ...event, assetId: 7, assetAvailable: true, targetName: 'hero.glb', actorId: 1, before: null, after: null, details: {} };
  auditService.asset.mockResolvedValue({ nextCursor: null, events: [
    { ...base, id: 'x', action: 'lock.expired', actorId: null, actorName: 'System', actorRole: 'system', occurredAt: '2026-11-04T12:40:00Z', details: { holderUserId: 2 } },
    { ...base, id: 'w', action: 'lock.acquired', actorId: 2, actorName: 'Ben', actorRole: 'workspaceManager', occurredAt: '2026-11-04T12:10:00Z' },
    { ...base, id: 'v', action: 'lock.released', occurredAt: '2026-11-04T12:05:00Z' },
    { ...base, id: 'u', action: 'lock.acquired', occurredAt: '2026-11-04T12:02:00Z' },
    { ...base, id: 't', action: 'lock.released', occurredAt: '2026-11-04T12:01:00Z' },
    { ...base, id: 's', action: 'asset.renamed', occurredAt: '2026-11-04T12:00:30Z', before: { displayName: 'a.glb' }, after: { displayName: 'hero.glb' } },
    { ...base, id: 'r', action: 'lock.acquired', occurredAt: '2026-11-04T12:00:00Z' }
  ] });
  mount(<AuditFeed assetId={7} />);
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(3));
  const [expired, quiet, renamed] = screen.getAllByRole('listitem');
  expect(expired).toHaveTextContent('Ben’s editing session on this asset expired');
  expect(quiet).toHaveTextContent('Alice Owner opened this asset for editing but saved no changes');
  expect(quiet).toHaveTextContent('· 3 min');
  expect(quiet).toHaveTextContent(/Editing session \d+:02\s?–\d+:05\s?[AP]M/);
  expect(renamed).toHaveTextContent('Alice Owner renamed this asset');
  expect(renamed).toHaveTextContent('Editing session');
  await user.click(screen.getByRole('button', { name: 'Editing sessions' }));
  await waitFor(() => expect(within(screen.getByRole('region', { name: 'Audit events' })).getAllByRole('listitem')).toHaveLength(7));
});

test('deleted assets do not link to inaccessible pages and download status never claims local saving', () => {
  row(<AuditEvent event={{ ...event, action: 'asset.download', result: 'completed', assetId: 7, assetAvailable: false, targetName: 'Deleted image' }} />);
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
  expect(screen.getByText('(no longer in library)')).toBeInTheDocument();
  expect(screen.getByText('Server finished sending the download')).toBeInTheDocument();
  expect(screen.getByText(/does not confirm the file was saved/)).toBeInTheDocument();
});
