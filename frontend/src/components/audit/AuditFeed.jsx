import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RefreshCw, Search, X } from 'lucide-react';
import { auditService } from '../../services/auditService';
import { teamService } from '../../services/teamService';
import { getApiError } from '../../services/api';
import AuditEvent, { roleName } from './AuditEvent';
import { foldEditingSessions } from './editingSessions';

const empty = { category: '', result: '', actorId: '', actorName: '', targetName: '', range: '', from: '', to: '' };
const CATEGORIES = [
  ['workspace', 'Members, roles and folders', 'workspace'], ['content', 'Content and AI'], ['versions', 'Files and versions'],
  ['recycle', 'Recycle bin'], ['downloads', 'Downloads'], ['comments', 'Comments', 'asset'], ['locks', 'Editing sessions', 'asset']
];
const RESULTS = [['success', 'Succeeded'], ['failed', 'Failed'], ['denied', 'Blocked'], ['requested', 'Download requested'], ['completed', 'Download sent'], ['interrupted', 'Download interrupted']];
const RANGES = [['', 'Any time'], ['today', 'Today'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['custom', 'Custom range…']];
const RANGE_DAYS = { today: 0, '7d': 6, '30d': 29 };
const OTHER = 'other';
const TEXT_DELAY = 350;
// Related events (one download, one AI request) are shown as a single row with their progress.
const GROUPABLE = new Set(['asset.download', 'asset.ai_requested', 'asset.ai_suggestions_ready', 'asset.ai_failed']);

// URL <-> filters. Only the workspace page keeps filters in the address bar.
const URL_KEYS = { category: 'category', result: 'result', actorId: 'person', actorName: 'name', targetName: 'object', range: 'range', from: 'from', to: 'to' };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
function parseFilters(params) {
  const next = { ...empty };
  for (const [key, param] of Object.entries(URL_KEYS)) next[key] = (params.get(param) || '').slice(0, 200);
  if (!CATEGORIES.some(([value]) => value === next.category)) next.category = '';
  if (!RESULTS.some(([value]) => value === next.result)) next.result = '';
  if (!/^\d+$/.test(next.actorId)) next.actorId = '';
  if (!RANGES.some(([value]) => value === next.range)) next.range = '';
  if (next.range !== 'custom' || !DATE.test(next.from)) next.from = '';
  if (next.range !== 'custom' || !DATE.test(next.to)) next.to = '';
  if (next.from && next.to && next.from > next.to) next.to = '';
  return next;
}
function serializeFilters(filters) {
  const params = new URLSearchParams();
  for (const [key, param] of Object.entries(URL_KEYS)) if (filters[key]) params.set(param, filters[key]);
  return params.toString();
}

const pad = n => String(n).padStart(2, '0');
const localDate = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
function dateBounds(filters) {
  if (filters.range in RANGE_DAYS) { const start = new Date(); start.setDate(start.getDate() - RANGE_DAYS[filters.range]); return { from: localDate(start), to: '' }; }
  if (filters.range === 'custom') return { from: filters.from, to: filters.to };
  return { from: '', to: '' };
}

const sameDay = (x, y) => x.toDateString() === y.toDateString();
function dayLabel(date) {
  const now = new Date(); const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
  const full = new Intl.DateTimeFormat('en', { weekday: 'short', day: 'numeric', month: 'short', ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) }).format(date);
  if (sameDay(date, now)) return ['Today', full];
  if (sameDay(date, yesterday)) return ['Yesterday', full];
  return [full, ''];
}
const shortDay = value => new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${value}T00:00:00`));
const groupKey = event => {
  const id = event.correlationId || event.details?.requestId;
  return GROUPABLE.has(event.action) && id ? `${event.action === 'asset.download' ? 'download' : 'ai'}:${id}` : null;
};

export default function AuditFeed({ assetId, onViewVersions, syncUrl = false }) {
  const id = useId();
  const [searchParams, setSearchParams] = useSearchParams();
  const initial = useMemo(() => (syncUrl ? parseFilters(searchParams) : empty), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [filters, setFilters] = useState(initial);
  const [text, setText] = useState({ actorName: initial.actorName, targetName: initial.targetName });
  const [dates, setDates] = useState({ from: initial.from, to: initial.to });
  const [personOther, setPersonOther] = useState(Boolean(initial.actorName));
  const [dateError, setDateError] = useState('');
  const [members, setMembers] = useState([]);
  const [events, setEvents] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(''); // '' | 'replace' | 'more'
  const [error, setError] = useState('');
  const requests = useRef(0);
  const failedCursor = useRef(null);
  const written = useRef(syncUrl ? serializeFilters(initial) : '');

  const applyAll = useCallback(next => {
    setFilters(next); setText({ actorName: next.actorName, targetName: next.targetName });
    setDates({ from: next.from, to: next.to }); setPersonOther(Boolean(next.actorName)); setDateError('');
  }, []);

  // Keep the address bar in step with the filters, and follow it when it changes from outside (Back, nav links).
  useEffect(() => {
    if (!syncUrl) return;
    const value = serializeFilters(filters);
    written.current = value;
    if (value !== searchParams.toString()) setSearchParams(value, { replace: true });
  }, [filters]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!syncUrl) return;
    const parsed = parseFilters(searchParams); const value = serializeFilters(parsed);
    if (value !== written.current) { written.current = value; applyAll(parsed); }
  }, [searchParams, syncUrl, applyAll]);

  useEffect(() => {
    let live = true;
    teamService.current().then(data => { if (live) setMembers(data?.team?.members || []); }).catch(() => {});
    return () => { live = false; };
  }, []);

  const load = useCallback(async (nextCursor = null) => {
    const request = ++requests.current; setLoading(nextCursor ? 'more' : 'replace'); setError('');
    try {
      const { from, to } = dateBounds(filters);
      const query = {};
      for (const key of ['category', 'result', 'targetName']) if (filters[key]) query[key] = filters[key];
      if (filters.actorId) query.actorId = filters.actorId; else if (filters.actorName) query.actorName = filters.actorName;
      if (from) query.from = new Date(`${from}T00:00:00`).toISOString();
      if (to) query.to = new Date(`${to}T23:59:59.999`).toISOString();
      if (nextCursor) query.cursor = nextCursor;
      const result = await (assetId ? auditService.asset(assetId, query) : auditService.workspace(query));
      if (requests.current !== request) return;
      setEvents(current => nextCursor ? [...current, ...result.events.filter(event => !current.some(existing => existing.id === event.id))] : result.events);
      setCursor(result.nextCursor);
    } catch (e) {
      if (requests.current !== request) return;
      failedCursor.current = nextCursor;
      // A failed refresh must not leave results from the previous filters on screen.
      if (!nextCursor) { setEvents([]); setCursor(null); }
      setError(getApiError(e, 'The audit log could not be loaded.'));
    } finally { if (requests.current === request) setLoading(''); }
  }, [assetId, filters]);

  useEffect(() => { setEvents([]); setCursor(null); }, [assetId]);
  // Previous results stay visible (dimmed) while new filters load, so the page does not jump.
  useEffect(() => { const sequence = requests; load(); return () => { sequence.current++; }; }, [load]);

  // Text filters apply after a short pause; selects, chips and dates apply immediately.
  useEffect(() => {
    const timer = setTimeout(() => setFilters(current => {
      const actorName = personOther ? text.actorName.trim() : ''; const targetName = text.targetName.trim();
      return current.actorName === actorName && current.targetName === targetName ? current : { ...current, actorName, targetName };
    }), TEXT_DELAY);
    return () => clearTimeout(timer);
  }, [text, personOther]);

  const setFilter = (key, value) => setFilters(current => ({ ...current, [key]: value }));
  const applyText = () => setFilters(current => ({ ...current, actorName: personOther ? text.actorName.trim() : '', targetName: text.targetName.trim() }));
  const choosePerson = value => {
    if (value === OTHER) { setPersonOther(true); setFilter('actorId', ''); return; }
    setPersonOther(false); setText(current => ({ ...current, actorName: '' }));
    setFilters(current => ({ ...current, actorId: value, actorName: '' }));
  };
  const chooseRange = value => {
    setDateError('');
    if (value === 'custom') { setFilters(current => ({ ...current, range: 'custom', from: dates.from, to: dates.from && dates.to && dates.from > dates.to ? '' : dates.to })); return; }
    setFilters(current => ({ ...current, range: value, from: '', to: '' }));
  };
  const updateDate = (key, value) => {
    const next = { ...dates, [key]: value }; setDates(next);
    if (next.from && next.to && next.from > next.to) { setDateError('The start date must be on or before the end date.'); return; }
    setDateError(''); setFilters(current => ({ ...current, from: next.from, to: next.to }));
  };
  const clearAll = () => applyAll(empty);

  const categories = CATEGORIES.filter(([, , scope]) => !scope || (scope === 'asset') === Boolean(assetId));
  const label = (list, value) => list.find(([key]) => key === value)?.[1] || value;
  const member = members.find(item => String(item.id) === filters.actorId);
  const memberName = member ? member.username : `Member #${filters.actorId}`;
  const active = [
    filters.category && { key: 'category', label: `Action: ${label(categories, filters.category)}`, remove: () => setFilter('category', '') },
    filters.result && { key: 'result', label: `Outcome: ${label(RESULTS, filters.result)}`, remove: () => setFilter('result', '') },
    filters.actorId && { key: 'actorId', label: `Person: ${memberName}`, remove: () => choosePerson('') },
    filters.actorName && { key: 'actorName', label: `Person: ${filters.actorName}`, remove: () => choosePerson('') },
    filters.targetName && { key: 'targetName', label: `Object: ${filters.targetName}`, remove: () => { setText(current => ({ ...current, targetName: '' })); setFilter('targetName', ''); } },
    filters.range && filters.range !== 'custom' && { key: 'range', label: label(RANGES, filters.range), remove: () => chooseRange('') },
    filters.range === 'custom' && (filters.from || filters.to) && { key: 'range', label: `Date: ${filters.from ? shortDay(filters.from) : 'any'} – ${filters.to ? shortDay(filters.to) : 'today'}`, remove: () => chooseRange('') }
  ].filter(Boolean);
  const hasFilters = active.length > 0;

  const rows = useMemo(() => {
    const output = []; const byKey = new Map();
    for (const event of events) {
      const key = groupKey(event);
      if (key && byKey.has(key)) { byKey.get(key).related.push(event); continue; }
      const row = { event, related: [event] };
      if (key) byKey.set(key, row);
      output.push(row);
    }
    // In an asset's Activity, editing sessions fold into the edits they contain (not when viewing Editing sessions).
    return assetId && filters.category !== 'locks' ? foldEditingSessions(output) : output;
  }, [events, assetId, filters.category]);
  const groups = useMemo(() => {
    const output = [];
    for (const row of rows) {
      const date = new Date(row.event.occurredAt);
      const last = output[output.length - 1];
      if (last && sameDay(last.date, date)) last.rows.push(row); else output.push({ key: date.toDateString(), date, rows: [row] });
    }
    return output;
  }, [rows]);

  const refreshing = loading === 'replace' && events.length > 0;
  const personValue = personOther ? OTHER : filters.actorId;

  return <div>
    <form className="space-y-3" onSubmit={event => { event.preventDefault(); applyText(); }}>
      <div className="flex flex-wrap gap-2">
        {!assetId && <label className="relative min-w-[12rem] flex-[2_1_12rem]">
          <span className="sr-only">Object</span>
          <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
          <input className="input h-10 w-full pl-9" placeholder="Search assets or members" value={text.targetName} maxLength={200} onChange={event => setText(current => ({ ...current, targetName: event.target.value }))} />
        </label>}
        <label className="min-w-[13rem] flex-1">
          <span className="sr-only">Person</span>
          <select className="input h-10 w-full" value={personValue} onChange={event => choosePerson(event.target.value)}>
            <option value="">Anyone</option>
            {members.map(item => <option key={item.id} value={String(item.id)}>{item.username} ({roleName(item.role)})</option>)}
            {filters.actorId && !member && <option value={filters.actorId}>{memberName}</option>}
            <option value={OTHER}>Someone else…</option>
          </select>
        </label>
        <label className="min-w-[9rem] flex-1">
          <span className="sr-only">Date range</span>
          <select className="input h-10 w-full" value={filters.range} onChange={event => chooseRange(event.target.value)}>
            {RANGES.map(([value, text]) => <option key={value || 'any'} value={value}>{text}</option>)}
          </select>
        </label>
        <label className="min-w-[9rem] flex-1">
          <span className="sr-only">Outcome</span>
          <select className="input h-10 w-full" value={filters.result} onChange={event => setFilter('result', event.target.value)}>
            <option value="">Any outcome</option>
            {RESULTS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </select>
        </label>
        <button type="button" className="secondary-button h-10" disabled={Boolean(loading)} onClick={() => load()}><RefreshCw size={15} aria-hidden="true" className={loading === 'replace' ? 'motion-safe:animate-spin' : ''} /><span className={assetId ? 'sr-only' : 'max-sm:sr-only'}>Refresh</span></button>
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden="true">Apply</button>
      </div>
      {(personOther || filters.range === 'custom') && <div className="flex flex-wrap items-end gap-2">
        {personOther && <label className="block min-w-[12rem] flex-1 text-xs text-zinc-400">Person name<input className="input mt-1 h-10 w-full" placeholder="Includes former members" value={text.actorName} maxLength={200} onChange={event => setText(current => ({ ...current, actorName: event.target.value }))} /></label>}
        {filters.range === 'custom' && <>
          <label className="block text-xs text-zinc-400">From<input type="date" className="input mt-1 h-10" value={dates.from} max={dates.to || undefined} onChange={event => updateDate('from', event.target.value)} aria-invalid={Boolean(dateError) || undefined} aria-describedby={dateError ? `${id}-date-error` : undefined} /></label>
          <label className="block text-xs text-zinc-400">To<input type="date" className="input mt-1 h-10" value={dates.to} min={dates.from || undefined} onChange={event => updateDate('to', event.target.value)} aria-invalid={Boolean(dateError) || undefined} aria-describedby={dateError ? `${id}-date-error` : undefined} /></label>
        </>}
        {dateError && <p id={`${id}-date-error`} role="alert" className="pb-2.5 text-xs text-red-200">{dateError}</p>}
      </div>}
      <div role="group" aria-label="Action type" className="flex flex-wrap gap-1.5">
        {[['', 'All'], ...categories].map(([value, text]) => {
          const on = filters.category === value;
          return <button key={value || 'all'} type="button" aria-pressed={on} onClick={() => setFilter('category', value)}
            className={`min-h-8 rounded-full border px-3 text-xs transition ${on ? 'border-violet-400/45 bg-violet-400/[0.12] text-violet-200' : 'border-white/[0.12] text-zinc-400 hover:border-white/20 hover:text-zinc-200'}`}>{text}</button>;
        })}
      </div>
    </form>

    <div className="mt-3 flex min-h-8 flex-wrap items-center gap-2 border-b border-white/[0.08] pb-3">
      {hasFilters && <>
        <ul aria-label="Active filters" className="flex flex-wrap gap-1.5">
          {active.map(filter => <li key={filter.key}><button type="button" onClick={filter.remove} aria-label={`Remove filter ${filter.label}`} className="inline-flex max-w-[16rem] items-center gap-1.5 rounded bg-zinc-800 py-1 pl-2 pr-1.5 text-xs text-zinc-200 hover:bg-zinc-700"><span className="truncate">{filter.label}</span><X size={12} aria-hidden="true" className="shrink-0 text-zinc-400" /></button></li>)}
        </ul>
        <button type="button" className="text-xs text-violet-300 hover:text-violet-200" onClick={clearAll}>Clear all</button>
      </>}
      <p className="ml-auto font-mono text-xs text-zinc-500" aria-live="polite">
        {refreshing ? 'Updating…' : rows.length ? `${rows.length} ${rows.length === 1 ? 'event' : 'events'}${cursor ? ' loaded' : ''}` : ''}
      </p>
    </div>

    {error && <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 rounded border border-red-400/20 bg-red-400/[0.06] px-3 py-2 text-sm text-red-200">{error}<button type="button" className="secondary-button" disabled={Boolean(loading)} onClick={() => load(failedCursor.current)}>Try again</button></div>}

    {loading === 'replace' && !events.length && <div role="status" className="mt-2 space-y-1">
      <span className="sr-only">Loading activity…</span>
      {[0, 1, 2, 3].map(row => <div key={row} aria-hidden="true" className="flex gap-3 px-2 py-3 motion-safe:animate-pulse"><div className="h-8 w-8 rounded-md bg-white/[0.05]" /><div className="flex-1 space-y-2 pt-1"><div className="h-3 w-3/4 rounded bg-white/[0.05]" /><div className="h-3 w-1/3 rounded bg-white/[0.04]" /></div></div>)}
    </div>}

    {!loading && !error && !events.length && (hasFilters
      ? <div className="py-10 text-center"><h3 className="font-display text-base font-semibold text-zinc-100">No events match these filters</h3><p className="mx-auto mt-1 max-w-sm text-sm text-zinc-400">Try a different person, action or date range.</p><button type="button" className="secondary-button mt-4" onClick={clearAll}>Clear filters</button></div>
      : <div className="py-10 text-center"><h3 className="font-display text-base font-semibold text-zinc-100">No activity recorded yet</h3><p className="mx-auto mt-1 max-w-sm text-sm text-zinc-400">{assetId ? 'Changes, downloads, comments and editing sessions for this asset will appear here.' : 'Management actions, file events and changes to other members’ assets will appear here.'} Activity from before the audit log was turned on is not included.</p></div>)}

    <div role="region" aria-label="Audit events" aria-busy={refreshing || undefined} className={refreshing ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
      {groups.map(group => {
        const [primary, secondary] = dayLabel(group.date);
        const headingId = `${id}-${group.key.replace(/\W/g, '')}`;
        return <section key={group.key} aria-labelledby={headingId} className="mt-3">
          <h3 id={headingId} className="flex items-baseline gap-2 px-2 py-1 font-mono text-[11px] uppercase tracking-[0.1em] text-zinc-500"><span className="text-zinc-300">{primary}</span>{secondary && <span>{secondary}</span>}</h3>
          <ol>{group.rows.map(row => <AuditEvent key={row.event.id} event={row.event} related={row.related} session={row.session} inAsset={Boolean(assetId)} onViewVersions={onViewVersions} />)}</ol>
        </section>;
      })}
    </div>

    {cursor && events.length > 0 && <div className="mt-4 border-t border-white/[0.08] pt-4"><button type="button" className="secondary-button" disabled={Boolean(loading)} onClick={() => load(cursor)}>{loading === 'more' ? 'Loading…' : 'Load older activity'}</button></div>}
    {!cursor && events.length > 0 && !loading && <p className="mt-4 border-t border-white/[0.08] px-2 pt-4 font-mono text-xs text-zinc-500">Start of recorded history</p>}
  </div>;
}
