import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import AssetsPage from './AssetsPage';
import { assetService } from '../services/assetService';

jest.mock('../services/folderService', () => ({ folderService: { list: jest.fn(), create: jest.fn(), rename: jest.fn(), remove: jest.fn() } }));
jest.mock('../services/assetService', () => ({ assetService: { search: jest.fn(), remove: jest.fn(), getThumbnail: jest.fn() } }));
jest.mock('../hooks/usePermissions', () => ({ usePermissions: () => ({ can: () => false }) }));
let mockAccount;
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: mockAccount }) }));
jest.mock('../components/assets/AssetThumbnail', () => () => null);

let scrollTo;
beforeEach(() => {
  assetService.search.mockClear();
  assetService.remove.mockReset();
  assetService.getThumbnail.mockReset();
  mockAccount = null;
  localStorage.removeItem('aether.asset-view');
  scrollTo = jest.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => scrollTo.mockRestore());

function TestDetail() {
  const { state } = useLocation();
  return <Link to={state.from} state={{ restoreScroll: state.scrollY }}>Library</Link>;
}

test('filtering resets pagination, and opening an asset preserves its filtered library page', async () => {
  const user = userEvent.setup();
  assetService.search.mockImplementation(async ({ page, type }) => ({
    data: [{ id: page, originalname: type === 'image' ? `Sprite ${page}.png` : 'Asset.wav', mimetype: type === 'image' ? 'image/png' : 'audio/wav' }],
    totalItems: 30, totalPages: 3, currentPage: page,
  }));
  render(<MemoryRouter initialEntries={['/assets?page=3']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <Routes><Route path="/assets" element={<AssetsPage />} /><Route path="/assets/:assetId" element={<TestDetail />} /></Routes>
  </MemoryRouter>);
  await screen.findByRole('link', { name: 'Open Asset.wav' });
  expect(assetService.search).toHaveBeenLastCalledWith({ page: 3, pageSize: 24 });

  await user.click(screen.getByRole('button', { name: 'Images' }));
  await screen.findByRole('link', { name: 'Open Sprite 1.png' });
  expect(assetService.search).toHaveBeenLastCalledWith({ page: 1, pageSize: 24, type: 'image' });
  await user.click(screen.getByRole('button', { name: 'Next' }));
  await user.click(await screen.findByRole('link', { name: 'Open Sprite 2.png' }));

  const back = screen.getByRole('link', { name: 'Library' });
  expect(back).toHaveAttribute('href', '/assets?type=image&page=2');
  await user.click(back);
  await waitFor(() => expect(assetService.search).toHaveBeenLastCalledWith({ page: 2, pageSize: 24, type: 'image' }));
  expect(screen.getByRole('button', { name: 'Images' })).toHaveAttribute('aria-pressed', 'true');
});

test('library search and sort reset the page and survive opening an asset', async () => {
  const user = userEvent.setup();
  const previousScroll = window.scrollY;
  assetService.search.mockImplementation(async ({ page, filename, sort }) => ({
    data: [{ id: page, originalname: `${filename || 'All'} ${sort || 'newest'} ${page}.obj`, mimetype: 'model/obj' }],
    totalItems: 30, totalPages: 3, currentPage: page,
  }));
  try {
    render(<MemoryRouter initialEntries={['/assets?type=model&page=3']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes><Route path="/assets" element={<AssetsPage />} /><Route path="/assets/:assetId" element={<TestDetail />} /></Routes>
    </MemoryRouter>);
    await screen.findByRole('link', { name: 'Open All newest 3.obj' });
    const search = screen.getByRole('searchbox', { name: 'Search library' });
    await user.type(search, 'car');
    await screen.findByRole('link', { name: 'Open car newest 1.obj' });
    expect(assetService.search).toHaveBeenLastCalledWith({ page: 1, pageSize: 24, type: 'model', filename: 'car' });
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('link', { name: 'Open car newest 2.obj' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'size');
    await screen.findByRole('link', { name: 'Open car size 1.obj' });
    await user.click(screen.getByRole('button', { name: 'Next' }));
    const asset = await screen.findByRole('link', { name: 'Open car size 2.obj' });
    window.scrollY = 240;
    await user.click(asset);
    const back = screen.getByRole('link', { name: 'Library' });
    expect(back).toHaveAttribute('href', '/assets?type=model&filename=car&sort=size&page=2');
    await user.click(back);
    await screen.findByRole('link', { name: 'Open car size 2.obj' });
    expect(assetService.search).toHaveBeenLastCalledWith({ page: 2, pageSize: 24, type: 'model', filename: 'car', sort: 'size' });
    expect(screen.getByRole('searchbox', { name: 'Search library' })).toHaveValue('car');
    expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveValue('size');
    expect(screen.getByRole('button', { name: '3D models' })).toHaveAttribute('aria-pressed', 'true');
    expect(scrollTo).toHaveBeenCalledWith(0, 240);
  } finally {
    window.scrollY = previousScroll;
  }
});

test('switching layouts retains the asset anchor when a grid page lands inside a list page', async () => {
  const user = userEvent.setup();
  assetService.search.mockImplementation(async ({ page, pageSize }) => ({
    data: Array.from({ length: pageSize }, (_, index) => {
      const id = (page - 1) * pageSize + index + 1;
      return { id, originalname: `Asset ${id}.obj`, mimetype: 'model/obj', size: 1024, package: { totalSize: 2048 } };
    }),
    totalItems: 100, totalPages: Math.ceil(100 / pageSize), currentPage: page,
  }));
  render(<MemoryRouter initialEntries={['/assets?page=3']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><AssetsPage /></MemoryRouter>);
  await screen.findByRole('link', { name: 'Open Asset 49.obj' });
  const list = screen.getByRole('button', { name: 'List view' });
  await user.click(list);
  expect(await screen.findByRole('table', { name: 'Assets' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open Asset 49.obj' })).toBeInTheDocument();
  expect(list).toHaveFocus();
  expect(assetService.search).toHaveBeenLastCalledWith({ page: 1, pageSize: 50 });
  expect(localStorage.getItem('aether.asset-view')).toBe('list');
  await user.click(screen.getByRole('button', { name: 'Grid view' }));
  await screen.findByRole('link', { name: 'Open Asset 49.obj' });
  expect(assetService.search).toHaveBeenLastCalledWith({ page: 3, pageSize: 24 });
});

test('moving an asset to the recycle bin refreshes the same filtered list', async () => {
  const user = userEvent.setup();
  mockAccount = { id: 1, teamRole: 'workspaceOwner', team: { id: 8, governanceEnabled: true } };
  assetService.search
    .mockResolvedValueOnce({
      data: [{ id: 7, userId: 2, workspaceId: 8, originalname: 'se_bus_engine.mp3', mimetype: 'audio/mpeg' }],
      totalItems: 1, currentPage: 1, totalPages: 1,
    })
    .mockResolvedValueOnce({ data: [], totalItems: 0, currentPage: 1, totalPages: 1 });
  assetService.remove.mockResolvedValueOnce({});
  render(<MemoryRouter initialEntries={['/assets?view=list&type=audio']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><AssetsPage /></MemoryRouter>);
  await user.click(await screen.findByRole('button', { name: 'Actions for se_bus_engine.mp3' }));
  await user.click(screen.getByRole('button', { name: 'Move to Recycle Bin' }));
  const confirm = screen.getByRole('button', { name: 'Move to recycle bin' });
  expect(confirm).toBeDisabled();
  await user.type(screen.getByRole('textbox', { name: /Deletion reason/ }), 'Duplicate');
  await user.click(confirm);
  expect(await screen.findByText('No matching assets')).toBeInTheDocument();
  expect(assetService.remove).toHaveBeenCalledWith(7, 'Duplicate', { recycleBinOnly: true });
  expect(assetService.search).toHaveBeenLastCalledWith({ page: 1, pageSize: 50, type: 'audio' });
});

test.each([
  ['collaborator', true],
  ['workspaceManager', true],
  ['workspaceOwner', false],
])('the list hides recycle actions for %s with governance %s when unavailable', async (role, governanceEnabled) => {
  mockAccount = { id: 1, teamRole: role, team: { id: 8, governanceEnabled } };
  assetService.search.mockResolvedValueOnce({
    data: [{ id: 7, userId: 2, workspaceId: 8, originalname: 'hero.png', mimetype: 'image/png' }],
    totalItems: 1, currentPage: 1, totalPages: 1,
  });
  render(<MemoryRouter initialEntries={['/assets?view=list']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><AssetsPage /></MemoryRouter>);
  await userEvent.click(await screen.findByRole('button', { name: 'Actions for hero.png' }));
  expect(screen.queryByRole('button', { name: 'Move to Recycle Bin' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open in new tab' })).toBeInTheDocument();
});

test('keyboard preview waits before requesting a thumbnail and aborts it on Escape', async () => {
  jest.useFakeTimers();
  assetService.search.mockResolvedValueOnce({
    data: [{ id: 7, originalname: 'hero.png', mimetype: 'image/png' }],
    totalItems: 1, currentPage: 1, totalPages: 1,
  });
  assetService.getThumbnail.mockImplementation(() => new Promise(() => {}));
  try {
    render(<MemoryRouter initialEntries={['/assets?view=list']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><AssetsPage /></MemoryRouter>);
    const link = await screen.findByRole('link', { name: 'Open hero.png' });
    jest.spyOn(link, 'matches').mockReturnValue(true);
    fireEvent.focus(link);
    act(() => jest.advanceTimersByTime(299));
    fireEvent.blur(link);
    act(() => jest.advanceTimersByTime(1));
    expect(assetService.getThumbnail).not.toHaveBeenCalled();
    fireEvent.focus(link);
    act(() => jest.advanceTimersByTime(300));
    expect(assetService.getThumbnail).toHaveBeenCalledTimes(1);
    const [id, signal] = assetService.getThumbnail.mock.calls[0];
    expect(id).toBe(7);
    expect(signal.aborted).toBe(false);
    fireEvent.keyDown(link, { key: 'Escape' });
    expect(signal.aborted).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

test('after a list upload the library says how many assets were added, and the message can be dismissed', async () => {
  const user = userEvent.setup();
  assetService.search.mockResolvedValue({ data: [], totalItems: 0, currentPage: 1, totalPages: 1 });
  render(<MemoryRouter initialEntries={[{ pathname: '/assets', state: { uploadedCount: 3 } }]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Routes><Route path="/assets" element={<AssetsPage />} /></Routes></MemoryRouter>);
  expect(await screen.findByText('3 assets uploaded. AI analysis continues in the background.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Dismiss upload message' }));
  expect(screen.queryByText(/assets uploaded/)).not.toBeInTheDocument();
});

test('Select mode turns cards into checkboxes, shows the bulk bar, and Escape leaves it', async () => {
  const user = userEvent.setup();
  mockAccount = { id: 3, teamRole: 'workspaceManager', team: { id: 8, governanceEnabled: true } };
  assetService.search.mockResolvedValue({ data: [{ id: 1, originalname: 'coin.png', mimetype: 'image/png', workspaceId: 8, userId: 3, size: 10 }], totalItems: 1, currentPage: 1, totalPages: 1 });
  render(<MemoryRouter initialEntries={['/assets']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Routes><Route path="/assets" element={<AssetsPage />} /><Route path="/assets/:id" element={<p>Asset page</p>} /></Routes></MemoryRouter>);
  await user.click(await screen.findByRole('button', { name: /Select/ }));
  await user.click(screen.getByRole('link', { name: 'Select coin.png' }));
  expect(screen.queryByText('Asset page')).not.toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Selected assets' })).toHaveTextContent('1 selected');
  expect(screen.getByRole('link', { name: 'Deselect coin.png' })).toBeInTheDocument();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('region', { name: 'Selected assets' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open coin.png' })).toBeInTheDocument();
});

test('Select all on page works in the grid and can be undone', async () => {
  const user = userEvent.setup();
  mockAccount = { id: 3, teamRole: 'workspaceManager', team: { id: 8, governanceEnabled: true } };
  assetService.search.mockResolvedValue({ data: [
    { id: 1, originalname: 'coin.png', mimetype: 'image/png', workspaceId: 8, userId: 3, size: 10 },
    { id: 2, originalname: 'gem.png', mimetype: 'image/png', workspaceId: 8, userId: 3, size: 10 },
  ], totalItems: 2, currentPage: 1, totalPages: 1 });
  render(<MemoryRouter initialEntries={['/assets']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Routes><Route path="/assets" element={<AssetsPage />} /></Routes></MemoryRouter>);
  await user.click(await screen.findByRole('button', { name: /^Select$/ }));
  await user.click(screen.getByRole('button', { name: 'Select all on page' }));
  expect(screen.getByRole('region', { name: 'Selected assets' })).toHaveTextContent('2 selected');
  await user.click(screen.getByRole('button', { name: 'Deselect page' }));
  expect(screen.queryByRole('region', { name: 'Selected assets' })).not.toBeInTheDocument();
});

test('a folder shows its path, subfolders and contents, and opening a subfolder searches inside it', async () => {
  const user = userEvent.setup();
  const { folderService } = require('../services/folderService');
  folderService.list.mockResolvedValue({ folders: [{ id: 4, parentId: null, name: 'Models', assetCount: 0 }, { id: 5, parentId: 4, name: 'Props', assetCount: 2 }], unfiledCount: 1, totalCount: 3 });
  assetService.search.mockResolvedValue({ data: [], totalItems: 0, currentPage: 1, totalPages: 1 });
  render(<MemoryRouter initialEntries={['/assets?folder=4']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Routes><Route path="/assets" element={<AssetsPage />} /></Routes></MemoryRouter>);
  await waitFor(() => expect(screen.getByRole('navigation', { name: 'Folder path' })).toHaveTextContent('All assetsModels'));
  await waitFor(() => expect(assetService.search).toHaveBeenCalledWith(expect.objectContaining({ folderId: 4 })));
  const subfolders = await screen.findByRole('region', { name: 'Subfolders' });
  expect(subfolders).toHaveTextContent('Props2 assets');
  expect(screen.getByText(/No assets are filed directly in Models/)).toBeInTheDocument();
  await user.click(within(subfolders).getByRole('button', { name: /Props/ }));
  await waitFor(() => expect(assetService.search).toHaveBeenLastCalledWith(expect.objectContaining({ folderId: 5 })));
  expect(await screen.findByText('This folder is empty')).toBeInTheDocument();
});
