import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Filter, ListChecks, RotateCcw, Search as SearchIcon } from 'lucide-react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import AssetGrid, { AssetGridSkeleton } from '../components/assets/AssetGrid';
import AssetList, { AssetListSkeleton } from '../components/assets/AssetList';
import AssetViewControls, { AssetSortControls, readAssetSort, writeAssetSort } from '../components/assets/AssetViewControls';
import { useAssetView } from '../hooks/useAssetView';
import useAssetSelection from '../hooks/useAssetSelection';
import useFolders from '../hooks/useFolders';
import FolderSelect from '../components/folders/FolderSelect';
import { UNFILED, pathLabel } from '../utils/folders';
import BulkActionBar from '../components/assets/BulkActionBar';
import EmptyState from '../components/common/EmptyState';
import PageHeader from '../components/common/PageHeader';
import SuggestInput, { Highlight } from '../components/common/SuggestInput';
import AssetTypeIcon from '../components/assets/AssetTypeIcon';
import { currentTagToken, earlierTags, tagTokens, withChosenTag } from '../utils/tagInput';
import { getApiError } from '../services/api';
import { assetService } from '../services/assetService';
import { teamService } from '../services/teamService';

import { assetTypeOptions, legacyTextOption } from '../utils/textAssets';
import { CATEGORY_OPTIONS } from '../utils/metadataFields';

const suggestNames = query => assetService.suggest({ field: 'name', q: query });
const suggestTags = (query, text) => assetService.suggest({ field: 'tag', q: query, exclude: earlierTags(text) });

function renderNameSuggestion(item, query) {
  return <>
    <span className="shrink-0 text-zinc-400" aria-hidden="true"><AssetTypeIcon asset={item} size={16} /></span>
    <span className="min-w-0 flex-1 truncate"><Highlight text={item.displayName} query={query} />{item.matchedFilename && <span className="ml-2 text-xs text-zinc-500"><Highlight text={item.matchedFilename} query={query} /></span>}</span>
  </>;
}

const nameSuggestionLabel = item => item.matchedFilename ? `${item.displayName}, file ${item.matchedFilename}` : item.displayName;
const tagSuggestionLabel = item => `${item.name}, ${item.count} ${item.count === 1 ? 'asset' : 'assets'}`;

function renderTagSuggestion(item, query) {
  return <>
    <span className="min-w-0 flex-1 truncate"><Highlight text={item.name} query={query} /></span>
    <span className="shrink-0 font-mono text-xs text-zinc-400">· {item.count}</span>
  </>;
}

// folder is "" (any), "unfiled" or a folder ID; subfolders is "" (included) or "no".
const initialFilters = { filename: '', metadata: '', q: '', documentContent: '', tags: '', category: '', type: '', dateFrom: '', dateTo: '', creator: '', folder: '', subfolders: '' };

function localUploadDay(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const day = new Date(`${value}T00:00:00`);
  return day.getDate() === Number(value.slice(-2)) ? day : null;
}

function uploadDateRange(dateFrom, dateTo) {
  const start = localUploadDay(dateFrom);
  const end = localUploadDay(dateTo);
  if ((dateFrom && !start) || (dateTo && !end)) return { error: 'Enter valid upload dates.' };
  if (start && end && start > end) return { error: 'Start date must be on or before the end date.' };
  if (end) {
    end.setDate(end.getDate() + 1);
    end.setHours(0, 0, 0, 0);
  }
  return { ...(start && { uploadedFrom: start.toISOString() }), ...(end && { uploadedBefore: end.toISOString() }) };
}

export default function SearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const legacyDate = searchParams.has('dateFrom') || searchParams.has('dateTo') ? '' : searchParams.get('date');
  const filterKey = new URLSearchParams(Object.keys(initialFilters).map(key => [
    key, searchParams.get(key) ?? (key === 'dateFrom' || key === 'dateTo' ? legacyDate || '' : ''),
  ])).toString();
  const urlFilters = useMemo(() => Object.fromEntries(new URLSearchParams(filterKey)), [filterKey]);
  const [filters, setFilters] = useState(urlFilters);
  const location = useLocation();
  const navigate = useNavigate();
  const openSuggestedAsset = item => navigate(`/assets/${item.id}`, { state: { from: location.pathname + location.search } });
  const sequence = useRef(0);
  const restored = useRef(false);
  const { view, page, pageSize, key, resultsRef, changeView, changePage, keepView, restoreAnchor } = useAssetView(searchParams, setSearchParams);
  const submitted = searchParams.get('submitted') === '1' || Object.values(urlFilters).some(Boolean);
  const [advanced, setAdvanced] = useState(Boolean(urlFilters.tags || urlFilters.category || urlFilters.type || urlFilters.dateFrom || urlFilters.dateTo || urlFilters.creator || urlFilters.folder));
  const folders = useFolders();
  const [result, setResult] = useState({ loading: false, searched: false, data: [], total: 0, page: 1, totalPages: 1, error: '' });
  const sortDefault = urlFilters.q.trim() ? '' : 'newest';
  const { sort, direction } = readAssetSort(searchParams, sortDefault);
  const selection = useAssetSelection(`${filterKey}|${sort}|${direction}`);
  const loading = submitted && (result.loading || result.key !== key);
  const showMatches = Boolean(urlFilters.filename.trim() || urlFilters.metadata.trim() || urlFilters.q.trim() || urlFilters.documentContent.trim() || urlFilters.tags.trim());
  const { error: dateError } = uploadDateRange(filters.dateFrom, filters.dateTo);

  useEffect(() => { setFilters(urlFilters); }, [urlFilters]);
  // Current members, plus former members who still have assets in the library.
  const [creators, setCreators] = useState({ members: [], former: [] });
  useEffect(() => {
    let live = true;
    const settle = async load => { try { return await load(); } catch { return null; } };
    Promise.all([settle(teamService.current), settle(assetService.creators)]).then(([team, library]) => {
      if (!live) return;
      const byName = (a, b) => a.username.localeCompare(b.username);
      const members = (team?.team?.members || []).map(member => ({ id: member.id, username: member.username })).sort(byName);
      const former = (library?.creators || [])
        .filter(creator => !creator.member && !members.some(member => member.id === creator.id))
        .map(creator => ({ id: creator.id, username: creator.username })).sort(byName);
      setCreators({ members, former });
    });
    return () => { live = false; };
  }, []);
  const allCreators = [...creators.members, ...creators.former];
  const creatorName = value => allCreators.find(creator => String(creator.id) === value)?.username || value;
  const creatorOption = creator => <option key={creator.id} value={String(creator.id)}>{creator.username}</option>;

  const runSearch = useCallback(async (params, page = 1) => {
    const request = ++sequence.current;
    const { dateFrom, dateTo, folder, subfolders, ...query } = params;
    const folderQuery = folder ? { folderId: folder, ...(folder !== UNFILED && subfolders !== 'no' && { subfolders: 'true' }) } : {};
    const { error, ...dateBounds } = uploadDateRange(dateFrom, dateTo);
    if (error) {
      setResult({ key, loading: false, searched: true, data: [], total: 0, page, totalPages: 1, error });
      return;
    }
    setResult((current) => ({ ...current, loading: true, searched: true, error: '' }));
    try {
      const response = await assetService.search({ ...query, ...folderQuery, ...dateBounds, page, pageSize, ...(sort && { sort, direction }) });
      if (request !== sequence.current) return;
      setResult({
        key, loading: false,
        searched: true,
        data: response.data || [],
        total: response.totalItems || 0,
        page: response.currentPage || page,
        totalPages: response.totalPages || 1,
        error: '',
      });
    } catch (error) {
      if (request !== sequence.current) return;
      setResult((current) => ({ ...current, key, loading: false, data: [], error: getApiError(error, 'Search could not be completed.') }));
    }
  }, [key, pageSize, sort, direction]);

  useEffect(() => {
    const counter = sequence;
    if (submitted) runSearch(urlFilters, page);
    else { sequence.current++; setResult({ loading: false, searched: false, data: [], total: 0, page: 1, totalPages: 1, error: '' }); }
    return () => { counter.current++; };
  }, [urlFilters, page, submitted, runSearch]);
  useEffect(() => {
    if (loading || !submitted || !result.searched || result.error) return;
    if (page > result.totalPages) { changePage(result.totalPages); return; }
    if (!restored.current && Number.isFinite(location.state?.restoreScroll)) { window.scrollTo?.(0, location.state.restoreScroll); restored.current = true; }
    restoreAnchor();
  }, [loading, submitted, result.searched, result.error, result.totalPages, page, changePage, restoreAnchor, location.state]);

  const submit = (event) => {
    event.preventDefault();
    if (dateError) { setAdvanced(true); return; }
    // Tags are tidied to "a, b": a typed trailing comma or empty entries mean nothing.
    const clean = Object.fromEntries(Object.entries(filters)
      .map(([key, value]) => [key, key === 'tags' ? tagTokens(value).filter(Boolean).join(', ') : value.trim()])
      .filter(([, value]) => value));
    const next = keepView(new URLSearchParams({ ...clean, submitted: '1' }));
    for (const param of ['sort', 'direction']) {
      if (searchParams.has(param)) next.set(param, searchParams.get(param));
    }
    if (next.toString() === searchParams.toString()) runSearch(clean, 1); else setSearchParams(next);
  };

  const reset = () => {
    sequence.current++;
    setFilters(initialFilters);
    setSearchParams(keepView(new URLSearchParams()));
    setResult({ loading: false, searched: false, data: [], total: 0, page: 1, totalPages: 1, error: '' });
  };
  const onSort = (nextSort, nextDirection) => {
    const next = keepView(new URLSearchParams(searchParams));
    next.delete('page');
    writeAssetSort(next, nextSort, nextDirection, sortDefault);
    setSearchParams(next);
  };

  return (
    <>
      <PageHeader eyebrow="Advanced retrieval" title="Search Assets" description="Find assets by display name or filename, metadata, AI enrichment, extracted document text, tag, type, upload date, or creator." />
      <form className="panel mb-6 p-5" onSubmit={submit}>
        <div className="grid gap-4 lg:grid-cols-3">
          <div>
            <label htmlFor="search-name" className="label">Asset name or filename</label>
            <div className="relative mt-2">
              <SearchIcon size={16} className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-zinc-400" />
              <SuggestInput id="search-name" className="input w-full pl-9" value={filters.filename} onChange={value => setFilters(current => ({ ...current, filename: value }))} placeholder="e.g. forest_tileset"
                heading="Suggestions from this workspace" emptyText="No matching assets" fetchSuggestions={suggestNames} getKey={item => item.id} getLabel={nameSuggestionLabel} renderItem={renderNameSuggestion}
                onSelect={openSuggestedAsset} footer={{ label: 'Search with current filters', onActivate: () => submit({ preventDefault() {} }) }} />
            </div>
          </div>
          <label><span className="label">Metadata text</span><input className="input mt-2 w-full" value={filters.metadata} onChange={(event) => setFilters({ ...filters, metadata: event.target.value })} placeholder="Description, project or custom fields" /></label>
          <div>
            <label htmlFor="search-tags" className="label">Tags</label>
            <div className="mt-2">
              <SuggestInput id="search-tags" className="input w-full" value={filters.tags} onChange={value => setFilters(current => ({ ...current, tags: value }))} placeholder="environment, pixel-art"
                heading="Suggestions from this workspace" emptyText="No matching tags" queryFrom={currentTagToken} fetchSuggestions={suggestTags} getKey={item => item.name} getLabel={tagSuggestionLabel} renderItem={renderTagSuggestion}
                onSelect={item => setFilters(current => ({ ...current, tags: withChosenTag(current.tags, item.name) }))} />
            </div>
          </div>
          <label className="lg:col-span-3"><span className="label">Document content</span><input className="input mt-2 w-full" maxLength={200} value={filters.documentContent} onChange={(event) => setFilters({ ...filters, documentContent: event.target.value })} placeholder="Words in extracted PDF text" aria-describedby="document-content-help" /><span id="document-content-help" className="mt-1 block text-xs text-zinc-400">Searches text extracted from the first 20 pages of each PDF (up to 2 MiB). Scanned pages without a text layer are not searchable.</span></label>
        </div>
        <button type="button" className="secondary-button mt-4" aria-expanded={advanced} aria-controls="advanced-search-filters" onClick={() => setAdvanced(!advanced)}>Advanced filters</button>
        <div id="advanced-search-filters" hidden={!advanced} className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            {/* Accepted AI tag suggestions are saved as repository tags (the Tags field), not in the asset's AI metadata. */}
            <label><span className="label">AI metadata</span><input className="input mt-2 w-full" value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="Transcript, keyword, or video tag" aria-describedby="ai-metadata-help" /></label>
            <p id="ai-metadata-help" className="mt-1 text-xs leading-5 text-zinc-400">Searches text the AI keeps on the asset: audio transcripts and keywords, and video tags.</p>
          </div>
          <label className="min-w-0"><span className="label">Category</span><select className="input mt-2 min-w-0 w-full" value={filters.category} onChange={(event) => setFilters({ ...filters, category: event.target.value })}><option value="">Any category</option>{CATEGORY_OPTIONS.map(option => <option key={option} value={option}>{option}</option>)}{filters.category && !CATEGORY_OPTIONS.includes(filters.category) && <option value={filters.category}>{filters.category}</option>}</select></label>
          <label className="min-w-0"><span className="label">Asset type</span><select className="input mt-2 min-w-0 w-full" value={filters.type} onChange={(event) => setFilters({ ...filters, type: event.target.value })}>{(filters.type === 'text' ? [...assetTypeOptions, legacyTextOption] : assetTypeOptions).map(([value, label, extensions]) => <option key={value} value={value}>{label}{extensions.length > 0 && ' (' + extensions.map(ext => '.' + ext).join(', ') + ')'}</option>)}</select></label>
          <fieldset className="min-w-0">
            <legend className="label">Upload date range</legend>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              <label><span className="text-sm text-zinc-300">From</span><input type="date" className="input mt-1 w-full min-w-0 [color-scheme:dark]" value={filters.dateFrom} onChange={(event) => setFilters({ ...filters, dateFrom: event.target.value })} aria-invalid={Boolean(dateError)} aria-describedby={dateError ? 'upload-date-range-error' : undefined} /></label>
              <label><span className="text-sm text-zinc-300">To</span><input type="date" className="input mt-1 w-full min-w-0 [color-scheme:dark]" value={filters.dateTo} onChange={(event) => setFilters({ ...filters, dateTo: event.target.value })} aria-invalid={Boolean(dateError)} aria-describedby={dateError ? 'upload-date-range-error' : undefined} /></label>
            </div>
            {dateError && <p id="upload-date-range-error" className="mt-2 text-sm text-red-200" role="alert">{dateError}</p>}
          </fieldset>
          <label className="min-w-0"><span className="label">Creator</span><select className="input mt-2 min-w-0 w-full" value={filters.creator} onChange={(event) => setFilters({ ...filters, creator: event.target.value })}>
            <option value="">Anyone</option>
            {creators.former.length > 0 ? <>
              <optgroup label="Members">{creators.members.map(creatorOption)}</optgroup>
              <optgroup label="Former members">{creators.former.map(creatorOption)}</optgroup>
            </> : creators.members.map(creatorOption)}
            {filters.creator && !allCreators.some(creator => String(creator.id) === filters.creator) && <option value={filters.creator}>{filters.creator}</option>}
          </select></label>
          <div className="min-w-0">
            <FolderSelect id="search-folder" tree={folders} value={filters.folder} onChange={value => setFilters({ ...filters, folder: value })} label="Folder" anyLabel="Any folder" />
            {filters.folder && filters.folder !== UNFILED && <label className="mt-2 flex items-center gap-2 text-sm text-zinc-300">
              <input type="checkbox" className="accent-violet-500" checked={filters.subfolders !== 'no'} onChange={event => setFilters({ ...filters, subfolders: event.target.checked ? '' : 'no' })} /> Include subfolders
            </label>}
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-3 border-t border-white/[0.08] pt-5"><button type="button" className="secondary-button" onClick={reset}><RotateCcw size={15} /> Reset</button><button className="primary-button"><Filter size={16} /> Search assets</button></div>
      </form>

      {submitted && Object.values(urlFilters).some(Boolean) && <div className="mb-4 flex flex-wrap gap-2" aria-label="Applied search filters">{Object.entries(urlFilters).filter(([, value]) => value).map(([key, value]) => <span className="tag-chip" key={key}>{({ filename: "Name or filename", metadata: "Metadata", q: "AI metadata", documentContent: "Document content", tags: "Tags", category: "Category", type: "Type", dateFrom: "Upload from", dateTo: "Upload through", creator: "Creator", folder: "Folder", subfolders: "Subfolders" })[key]}: {key === 'creator' ? creatorName(value) : key === 'folder' ? (value === UNFILED ? 'Unfiled' : pathLabel(folders.pathOf(Number(value))) || value) : key === 'subfolders' ? 'Excluded' : value}</span>)}</div>}
      {submitted && !loading && result.error && <div className="mb-5 rounded border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-200" role="alert">{result.error}<button className="secondary-button ml-3" onClick={() => runSearch(urlFilters, page)}>Retry</button></div>}
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <p className="self-center text-sm text-zinc-400">
          {submitted && (loading ? 'Loading results…' : !result.error && `${result.total} matching ${result.total === 1 ? 'asset' : 'assets'}`)}
        </p>
        <div className="ml-auto flex flex-wrap items-end gap-3">
          {submitted && <AssetSortControls sort={sort} direction={direction} onSort={onSort} relevance={sortDefault === ''} />}
          {submitted && result.data.length > 0 && <button type="button" className={selection.active ? 'primary-button' : 'secondary-button'} aria-pressed={selection.active} onClick={selection.active ? selection.stop : selection.start}><ListChecks size={16} aria-hidden="true" /> {selection.active ? 'Done selecting' : 'Select'}</button>}
          {selection.active && result.data.length > 0 && <button type="button" className="secondary-button" onClick={() => selection.setPage(result.data, !result.data.every(asset => selection.isSelected(asset.id)))}>{result.data.every(asset => selection.isSelected(asset.id)) ? 'Deselect page' : 'Select all on page'}</button>}
          <AssetViewControls view={view} onChange={changeView} />
        </div>
      </div>
      <div ref={resultsRef} className="asset-results">
        {loading ? (view === 'list' ? <AssetListSkeleton /> : <AssetGridSkeleton />) : result.error ? null : !submitted ? (
          <EmptyState icon={Filter} title="Build a precise search" description="Use one or more filters above to retrieve assets from the repository." />
        ) : result.data.length ? (
          view === 'list' ? <AssetList assets={result.data} sort={sort} direction={direction} onSort={onSort} showMatches={showMatches}
            onTrashed={() => runSearch(urlFilters, page)} selection={selection} />
            : <AssetGrid assets={result.data} showMatches={showMatches} selection={selection} />
        ) : <EmptyState icon={SearchIcon} title="No matching assets" description="Try removing a filter, using a shorter name or filename, or searching with fewer tags." />}
      </div>
      {!loading && submitted && !result.error && result.totalPages > 1 && (
        <nav className="mt-6 flex items-center justify-between border-t border-white/[0.08] pt-5" aria-label="Search result pages">
          <button type="button" className="secondary-button" disabled={result.page <= 1} onClick={() => changePage(result.page - 1)}>Previous</button>
          <span className="font-mono text-xs uppercase tracking-wider text-zinc-400">Page {result.page} / {result.totalPages}</span>
          <button type="button" className="secondary-button" disabled={result.page >= result.totalPages} onClick={() => changePage(result.page + 1)}>Next</button>
        </nav>
      )}
      {selection.active && selection.count > 0 && <>
        <div className="h-28" aria-hidden="true" />
        <BulkActionBar selected={selection.selected} folders={folders} onClear={selection.clear} onTrashed={() => { selection.clear(); runSearch(urlFilters, page); }} onMoved={() => { selection.clear(); folders.refresh(); runSearch(urlFilters, page); }} />
      </>}
    </>
  );
}
