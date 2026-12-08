import { useEffect, useState } from 'react';
import { ChevronDown, FileText, LoaderCircle, Search, X } from 'lucide-react';
import { assetService } from '../../services/assetService';
import { getApiError } from '../../services/api';
import { keywordMessages, meaningfulPdfMetadata, pageRanges, textCoverage } from '../../utils/pdfAssets';
import { CollapseToggle, useCollapsed } from './CollapseToggle';

function PageButtons({ pages, onSelect, label }) {
  if (!onSelect) return <span>{pageRanges(pages)}</span>;
  return <span className="inline-flex flex-wrap gap-1" aria-label={label}>{pages.map(page => <button key={page} type="button" className="rounded border border-white/[0.08] bg-white/[0.04] px-1.5 font-mono text-xs text-violet-200 hover:bg-white/[0.08]" onClick={() => onSelect(page)} aria-label={`Show page ${page} in the preview`}>{page}</button>)}</span>;
}

// Extracted text is loaded one page at a time from the protected endpoint and kept in a bounded box.
function ExtractedText({ assetId, versionId, textPages, onSelectPage, open, setOpen, page, setPage }) {
  const [state, setState] = useState({ loading: false, text: '', error: '' });
  useEffect(() => {
    if (!open || !page) return undefined;
    const controller = new AbortController();
    setState({ loading: true, text: '', error: '' });
    assetService.getDocumentPages(assetId, { versionId, page, signal: controller.signal })
      .then(data => setState({ loading: false, text: data.page?.text || '', truncated: data.page?.truncated, partial: data.page?.partial, error: '' }))
      .catch(error => { if (!controller.signal.aborted) setState({ loading: false, text: '', error: getApiError(error, 'Extracted text could not be loaded.') }); });
    return () => controller.abort();
  }, [assetId, versionId, open, page]);
  return <div className="rounded border border-white/[0.06] bg-black/15">
    <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-zinc-200" aria-expanded={open} onClick={() => setOpen(!open)}>
      <ChevronDown size={14} className={`transition ${open ? '' : '-rotate-90'}`} /> Extracted text
      <span className="ml-auto font-mono text-xs text-zinc-400">{textPages.length} {textPages.length === 1 ? 'page' : 'pages'}</span>
    </button>
    {open && <div className="border-t border-white/[0.06] p-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-xs text-zinc-400" htmlFor={`pdf-text-page-${versionId || 'current'}`}>Page</label>
        <select id={`pdf-text-page-${versionId || 'current'}`} className="input h-8 py-0 text-xs" value={page} onChange={event => setPage(Number(event.target.value))}>
          {textPages.map(number => <option key={number} value={number}>{number}</option>)}
        </select>
        {onSelectPage && <button type="button" className="secondary-button h-8 px-3 text-xs" onClick={() => onSelectPage(page)}>Show in preview</button>}
      </div>
      {state.loading && <p className="mt-3 flex items-center gap-2 text-xs text-zinc-400" role="status"><LoaderCircle size={13} className="animate-spin" />Loading page text…</p>}
      {state.error && <p className="mt-3 text-xs text-red-200" role="alert">{state.error}</p>}
      {!state.loading && !state.error && <>
        <pre className="mt-3 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded bg-black/30 p-3 font-sans text-xs leading-5 text-zinc-300" tabIndex={0} aria-label={`Extracted text from page ${page}`}>{state.text}</pre>
        {(state.truncated || state.partial) && <p className="mt-2 text-xs text-zinc-400">{state.partial ? 'Only part of this page was extracted because the text limit was reached.' : 'Showing the first part of this page.'}</p>}
        <p className="mt-2 text-xs text-zinc-500">Reading order may differ from the page layout. Use the preview as the reference.</p>
      </>}
    </div>}
  </div>;
}

function Highlight({ value, range }) {
  if (!Array.isArray(range) || range[0] < 0 || range[0] + range[1] > value.length) return value;
  return <>{value.slice(0, range[0])}<mark className="rounded-sm bg-violet-400/25 px-0.5 text-violet-100">{value.slice(range[0], range[0] + range[1])}</mark>{value.slice(range[0] + range[1])}</>;
}

// Finds words in this version's extracted text on the server and lists matching pages with snippets.
function FindInText({ assetId, versionId, scannedPages, onOpenPage }) {
  const [query, setQuery] = useState('');
  const [state, setState] = useState(null);
  const run = async event => {
    event.preventDefault();
    const value = query.trim();
    if (!value) return;
    setState({ loading: true, query: value });
    try {
      const data = await assetService.getDocumentPages(assetId, { versionId, find: value });
      setState({ query: value, matches: data.matches || [], matchedPages: data.matchedPages || 0 });
    } catch (error) { setState({ query: value, error: getApiError(error, 'The text search could not be completed.') }); }
  };
  return <div className="rounded border border-white/[0.06] bg-black/15 p-3">
    <form role="search" aria-label="Text search in this PDF" className="flex gap-2" onSubmit={run}>
      <label htmlFor={`pdf-find-${versionId || 'current'}`} className="sr-only">Find in extracted text</label>
      <div className="relative min-w-0 flex-1">
        <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" />
        <input id={`pdf-find-${versionId || 'current'}`} type="search" className="input h-9 w-full pl-8 text-xs" maxLength={200} value={query}
          onChange={event => { setQuery(event.target.value); if (!event.target.value) setState(null); }} placeholder="Find in extracted text" />
      </div>
      <button type="submit" className="secondary-button h-9 px-3 text-xs" disabled={!query.trim() || state?.loading}>Find</button>
      {state && <button type="button" className="icon-action" onClick={() => { setQuery(''); setState(null); }} aria-label="Clear text search"><X size={14} /></button>}
    </form>
    {state?.loading && <p className="mt-2 flex items-center gap-2 text-xs text-zinc-400" role="status"><LoaderCircle size={13} className="animate-spin" />Searching…</p>}
    {state?.error && <p className="mt-2 text-xs text-red-200" role="alert">{state.error}</p>}
    {state?.matches && <div className="mt-2" role="status">
      <p className="text-xs text-zinc-400">{state.matchedPages ? `“${state.query}” found on ${state.matchedPages} ${state.matchedPages === 1 ? 'page' : 'pages'}${state.matchedPages > state.matches.length ? ` (showing the first ${state.matches.length})` : ''}.` : `“${state.query}” was not found in the extracted text.`} Only pages {pageRanges(scannedPages)} were scanned.</p>
      {state.matches.length > 0 && <ul className="mt-2 max-h-56 space-y-1 overflow-auto">{state.matches.map(match => <li key={match.pageNumber}>
        <button type="button" className="w-full rounded px-2 py-1.5 text-left text-xs text-zinc-300 hover:bg-white/[0.06]" onClick={() => onOpenPage(match.pageNumber)} aria-label={`Open page ${match.pageNumber}`}>
          <span className="mr-2 font-mono text-violet-200">p. {match.pageNumber}</span><Highlight value={match.snippet} range={match.highlight} />
        </button>
      </li>)}</ul>}
    </div>}
  </div>;
}

export default function PdfDocumentPanel({ assetId, versionId, technical, pdf, aiProcessing, onSelectPage }) {
  const current = pdf && (!technical?.pageCount || pdf.pageCount === technical.pageCount) ? pdf : null;
  const pageCount = technical?.pageCount || current?.pageCount;
  const visual = current?.visual;
  const notes = textCoverage(current);
  const textPages = current?.text?.textPages || [];
  const [textOpen, setTextOpen] = useState(false);
  const [textPage, setTextPage] = useState(textPages[0]);
  const textKey = textPages.join(',');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setTextPage(current => (textPages.includes(current) ? current : textPages[0])); }, [textKey]);
  const [collapsed, toggleCollapsed] = useCollapsed('pdf');
  const bodyId = `pdf-body-${versionId || 'current'}`;
  // A find result shows that page in the preview (when there is one) and in the extracted text.
  const openPage = page => { setTextPage(page); setTextOpen(true); onSelectPage?.(page); };
  return <section className="panel p-5" aria-labelledby={`pdf-panel-${versionId || 'current'}`}>
    <div className={`section-title ${collapsed ? 'border-b-0 pb-0' : ''}`}><FileText size={16} /><h2 id={`pdf-panel-${versionId || 'current'}`}>PDF document</h2><span className="ml-auto"><CollapseToggle collapsed={collapsed} onToggle={toggleCollapsed} label="PDF document" controls={bodyId} /></span></div>
    <div id={bodyId} hidden={collapsed}>
    <dl className="mt-4 grid grid-cols-2 gap-3 text-xs text-zinc-400">
      <div><dt>Pages</dt><dd className="mt-1 font-mono text-sm text-zinc-200">{pageCount ?? 'Unknown'}</dd></div>
      {meaningfulPdfMetadata(technical?.title) && <div className="col-span-2 min-w-0"><dt>Title in file</dt><dd className="mt-1 text-sm text-zinc-200 [overflow-wrap:anywhere]">{technical.title}</dd></div>}
      {meaningfulPdfMetadata(technical?.author) && <div className="col-span-2 min-w-0"><dt>Author in file</dt><dd className="mt-1 text-sm text-zinc-200 [overflow-wrap:anywhere]">{technical.author}</dd></div>}
    </dl>
    <div className="mt-4 space-y-2 text-sm text-zinc-300">
      {!current && (aiProcessing ? <p role="status" className="text-zinc-400">Analysing sampled pages and extracting text…</p>
        : <p className="text-zinc-400">This PDF has not been analysed yet. Generate tags to sample pages and extract text.</p>)}
      {visual && (visual.status === 'failed' ? <p className="text-amber-200">Page image analysis failed.</p>
        : <p>Page images analysed: <PageButtons pages={visual.pages} onSelect={onSelectPage} label="Analysed pages" />{visual.failedPages?.length ? <span className="text-amber-200"> · could not analyse {pageRanges(visual.failedPages)}</span> : null}</p>)}
      {visual && visual.status !== 'failed' && <p className="text-xs text-zinc-400">Visual suggestions describe these sampled pages, not the whole document.</p>}
      {notes.map(note => <p key={note.text} className={note.tone === 'warn' ? 'text-amber-200' : 'text-zinc-300'}>{note.text}</p>)}
      {current?.keywords && keywordMessages[current.keywords.status] && <p className="text-zinc-400">{keywordMessages[current.keywords.status]}</p>}
    </div>
    {textPages.length > 0 && <div className="mt-4 space-y-3">
      <FindInText assetId={assetId} versionId={versionId} scannedPages={current.text.scannedPages || []} onOpenPage={openPage} />
      <ExtractedText assetId={assetId} versionId={versionId} textPages={textPages} onSelectPage={onSelectPage}
        open={textOpen} setOpen={setTextOpen} page={textPage} setPage={setTextPage} />
    </div>}
    </div>
  </section>;
}
