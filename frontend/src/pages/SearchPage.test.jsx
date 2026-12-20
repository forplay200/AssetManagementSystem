import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import SearchPage from './SearchPage';
import { assetService } from '../services/assetService';
import { teamService } from '../services/teamService';

jest.mock('../services/folderService', () => ({ folderService: { list: jest.fn(), create: jest.fn(), rename: jest.fn(), remove: jest.fn() } }));
jest.mock('../services/assetService', () => ({ assetService: { search: jest.fn(), creators: jest.fn(), suggest: jest.fn() } }));
jest.mock('../services/teamService', () => ({ teamService: { current: jest.fn() } }));
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
jest.mock('../components/assets/AssetGrid', () => ({
  __esModule: true,
  default: ({ assets }) => <div>{assets.map((asset) => <span key={asset.id}>{asset.originalname}</span>)}</div>,
  AssetGridSkeleton: () => <div>Loading results</div>,
}));

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.removeItem('aether.asset-view');
  teamService.current.mockResolvedValue({ team: { members: [] } });
  assetService.creators.mockResolvedValue({ creators: [] });
  assetService.suggest.mockResolvedValue({ items: [], hasMore: false });
});

test('requests and displays subsequent search result pages with the active filters', async () => {
  assetService.search
    .mockResolvedValueOnce({ data: [{ id: 1, originalname: 'hero-one.png' }], totalItems: 25, currentPage: 1, totalPages: 2 })
    .mockResolvedValueOnce({ data: [{ id: 2, originalname: 'hero-two.png' }], totalItems: 25, currentPage: 2, totalPages: 2 });

  render(
    <MemoryRouter initialEntries={['/search?filename=hero']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes><Route path="/search" element={<SearchPage />} /></Routes>
    </MemoryRouter>,
  );

  expect(await screen.findByText('hero-one.png')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(await screen.findByText('hero-two.png')).toBeInTheDocument();

  await waitFor(() => expect(assetService.search).toHaveBeenLastCalledWith(expect.objectContaining({ filename: 'hero', page: 2, pageSize: 24 })));
  expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
});

test('maps the AI metadata field to the canonical q backend parameter', async () => {
  assetService.search.mockResolvedValue({ data: [], totalItems: 0, currentPage: 1, totalPages: 1 });

  render(
    <MemoryRouter initialEntries={['/search']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes><Route path="/search" element={<SearchPage />} /></Routes>
    </MemoryRouter>,
  );

  fireEvent.change(screen.getByLabelText('AI metadata'), { target: { value: 'redis' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search assets' }));

  await waitFor(() => expect(assetService.search).toHaveBeenCalledWith(expect.objectContaining({ q: 'redis', page: 1, pageSize: 24 })));
});

test('validates an upload date range and keeps the local-day bounds when paging', async () => {
  assetService.search.mockImplementation(async ({ page }) => ({
    data: [{ id: page, originalname: `result-${page}.png` }], totalItems: 25, currentPage: page, totalPages: 2,
  }));
  render(<MemoryRouter initialEntries={['/search']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><SearchPage /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Advanced filters' }));
  const from = screen.getByLabelText('From', { exact: true });
  const to = screen.getByLabelText('To', { exact: true });
  fireEvent.change(from, { target: { value: '2026-11-03' } });
  fireEvent.change(to, { target: { value: '2026-11-02' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search assets' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Start date must be on or before the end date.');
  expect(assetService.search).not.toHaveBeenCalled();

  fireEvent.change(to, { target: { value: '2026-11-05' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search assets' }));
  expect(await screen.findByText('result-1.png')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(await screen.findByText('result-2.png')).toBeInTheDocument();
  expect(assetService.search).toHaveBeenLastCalledWith(expect.objectContaining({
    page: 2,
    uploadedFrom: new Date(2026, 10, 3).toISOString(),
    uploadedBefore: new Date(2026, 10, 6).toISOString(),
  }));
  expect(from).toHaveValue('2026-11-03');
  expect(to).toHaveValue('2026-11-05');
});

test('reset ignores results that arrive from an earlier search', async () => {
  let resolveSearch;
  assetService.search.mockReturnValue(new Promise(resolve => { resolveSearch = resolve; }));
  render(<MemoryRouter initialEntries={['/search?filename=old']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><SearchPage /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  await act(async () => resolveSearch({ data: [{ id: 1, originalname: 'late-result.png' }], totalItems: 1 }));
  expect(screen.queryByText('late-result.png')).not.toBeInTheDocument();
  expect(screen.getByText('Build a precise search')).toBeInTheDocument();
});

test('request failures show retry without a misleading empty-result message', async () => {
  assetService.search.mockRejectedValue(new Error('Offline'));
  render(<MemoryRouter initialEntries={['/search?filename=hero']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><SearchPage /></MemoryRouter>);
  expect(await screen.findByRole('alert')).toHaveTextContent('Search could not be completed.');
  expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  expect(screen.queryByText('No matching assets')).not.toBeInTheDocument();
});

test('Search restores the shared list preference and keeps a draft when sorting', async () => {
  localStorage.setItem('aether.asset-view', 'list');
  assetService.search.mockResolvedValue({
    data: [{ id: 1, originalname: 'scout_drone.mp4', mimetype: 'video/mp4', size: 100,
      matches: [{ kind: 'ai', field: 'videoTags', value: 'drone' }], matchCount: 3 }],
    totalItems: 1, currentPage: 1, totalPages: 1,
  });
  render(<MemoryRouter initialEntries={['/search?q=drone']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><SearchPage /></MemoryRouter>);
  expect(await screen.findByRole('columnheader', { name: 'Matched by' })).toBeInTheDocument();
  expect(screen.getAllByText('Video tag · drone')).toHaveLength(2);
  expect(assetService.search).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'drone', pageSize: 50 }));
  const input = screen.getByLabelText('AI metadata');
  fireEvent.change(input, { target: { value: 'beacon' } });
  fireEvent.click(screen.getByRole('button', { name: 'Size' }));
  await waitFor(() => expect(assetService.search).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'drone', sort: 'size', direction: 'desc' })));
  expect(input).toHaveValue('beacon');
  expect(await screen.findByRole('columnheader', { name: 'Size' })).toHaveAttribute('aria-sort', 'descending');
});

test('creator is chosen from current workspace members and searched by user ID', async () => {
  teamService.current.mockResolvedValue({ team: { members: [{ id: 5, username: 'Zoe' }, { id: 3, username: 'Ben' }] } });
  assetService.search.mockResolvedValue({ data: [], totalItems: 0, currentPage: 1, totalPages: 1 });
  render(
    <MemoryRouter initialEntries={['/search']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes><Route path="/search" element={<SearchPage />} /></Routes>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Advanced filters' }));
  const creator = screen.getByRole('combobox', { name: 'Creator' });
  await waitFor(() => expect(within(creator).getAllByRole('option').map(option => option.textContent)).toEqual(['Anyone', 'Ben', 'Zoe']));
  fireEvent.change(creator, { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: /Search assets/ }));
  await waitFor(() => expect(assetService.search).toHaveBeenCalledWith(expect.objectContaining({ creator: '3' })));
  expect(await screen.findByText('Creator: Ben')).toBeInTheDocument();
});

test('former members who still have assets are listed in their own group', async () => {
  teamService.current.mockResolvedValue({ team: { members: [{ id: 3, username: 'Ben' }] } });
  assetService.creators.mockResolvedValue({ creators: [{ id: 3, username: 'Ben', member: true }, { id: 8, username: 'Ann', member: false }] });
  render(
    <MemoryRouter initialEntries={['/search']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes><Route path="/search" element={<SearchPage />} /></Routes>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Advanced filters' }));
  const creator = screen.getByRole('combobox', { name: 'Creator' });
  const names = group => within(group).getAllByRole('option').map(option => option.textContent);
  expect(names(await within(creator).findByRole('group', { name: 'Former members' }))).toEqual(['Ann']);
  expect(names(within(creator).getByRole('group', { name: 'Members' }))).toEqual(['Ben']);
  expect(within(creator).getAllByRole('option')[0]).toHaveTextContent('Anyone');
});

test('Tags sit with the main fields and AI metadata, with its description, is under Advanced filters', async () => {
  render(<MemoryRouter initialEntries={['/search']}><SearchPage /></MemoryRouter>);
  expect(screen.getByLabelText('Tags')).toBeVisible();
  const aiMetadata = screen.getByLabelText('AI metadata');
  expect(aiMetadata).not.toBeVisible();
  expect(aiMetadata).toHaveAttribute('placeholder', 'Transcript, keyword, or video tag');
  expect(aiMetadata).toHaveAccessibleDescription('Searches text the AI keeps on the asset: audio transcripts and keywords, and video tags.');
  fireEvent.click(screen.getByRole('button', { name: 'Advanced filters' }));
  expect(aiMetadata).toBeVisible();
});

const emptyResults = { data: [], totalItems: 0, totalPages: 1, currentPage: 1 };

test('choosing a name suggestion opens the asset', async () => {
  assetService.search.mockResolvedValue(emptyResults);
  assetService.suggest.mockResolvedValue({ items: [{ id: 7, displayName: 'UAT_door.png', originalname: 'UAT_door.png', mimetype: 'image/png' }], hasMore: true });
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={['/search']}><Routes><Route path="/search" element={<SearchPage />} /><Route path="/assets/:id" element={<p>Asset page</p>} /></Routes></MemoryRouter>);
  await user.type(screen.getByRole('combobox', { name: 'Asset name or filename' }), 'u');
  expect(await screen.findByRole('option', { name: 'UAT_door.png' })).toBeInTheDocument();
  expect(screen.getByText(/Suggestions from this workspace · first 8 shown/i)).toBeInTheDocument();
  expect(assetService.suggest).toHaveBeenLastCalledWith({ field: 'name', q: 'u' });
  await user.click(screen.getByRole('option', { name: 'UAT_door.png' }));
  expect(await screen.findByText('Asset page')).toBeInTheDocument();
});

test('Search with current filters runs the full search with every form filter', async () => {
  assetService.search.mockResolvedValue(emptyResults);
  assetService.suggest.mockResolvedValue({ items: [{ id: 7, displayName: 'door_a.png', originalname: 'door_a.png', mimetype: 'image/png' }], hasMore: false });
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={['/search']}><SearchPage /></MemoryRouter>);
  await user.type(screen.getByLabelText('Metadata text'), 'castle');
  await user.type(screen.getByRole('combobox', { name: 'Asset name or filename' }), 'door');
  await user.click(await screen.findByRole('option', { name: 'Search with current filters' }));
  await waitFor(() => expect(assetService.search).toHaveBeenCalledWith(expect.objectContaining({ filename: 'door', metadata: 'castle' })));
});

test('tag suggestions are for the tag being typed and keep the earlier tags', async () => {
  assetService.suggest.mockResolvedValue({ items: [{ name: 'pixel-art', count: 3 }], hasMore: false });
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={['/search']}><SearchPage /></MemoryRouter>);
  const tags = screen.getByRole('combobox', { name: 'Tags' });
  await user.type(tags, 'environment, pix');
  await user.click(await screen.findByRole('option', { name: 'pixel-art, 3 assets' }));
  expect(assetService.suggest).toHaveBeenLastCalledWith({ field: 'tag', q: 'pix', exclude: ['environment'] });
  expect(tags).toHaveValue('environment, pixel-art');
  expect(assetService.search).not.toHaveBeenCalled();
});

test('a failed suggestion request does not stop searching', async () => {
  assetService.search.mockResolvedValue(emptyResults);
  assetService.suggest.mockRejectedValue(new Error('offline'));
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={['/search']}><SearchPage /></MemoryRouter>);
  await user.type(screen.getByRole('combobox', { name: 'Asset name or filename' }), 'door');
  await waitFor(() => expect(assetService.suggest).toHaveBeenCalled());
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Search assets' }));
  await waitFor(() => expect(assetService.search).toHaveBeenCalledWith(expect.objectContaining({ filename: 'door' })));
});

test('empty tag entries and a trailing comma are dropped when searching', async () => {
  assetService.search.mockResolvedValue(emptyResults);
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={['/search']}><SearchPage /></MemoryRouter>);
  await user.type(screen.getByRole('combobox', { name: 'Tags' }), 'qa7t1, , qa7t2, ');
  await user.click(screen.getByRole('button', { name: 'Search assets' }));
  await waitFor(() => expect(assetService.search).toHaveBeenCalledWith(expect.objectContaining({ tags: 'qa7t1, qa7t2' })));
  expect(await screen.findByText('Tags: qa7t1, qa7t2')).toBeInTheDocument();
});
