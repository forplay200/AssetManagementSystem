import { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, ChevronLeft, ChevronRight, LoaderCircle, Maximize2, Minimize2, MoveHorizontal, Shrink, ZoomIn, ZoomOut } from 'lucide-react';

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
// Keep one canvas and cap its backing store so phones do not run out of memory on large pages.
const MAX_CANVAS_PIXELS = 16777216;
const clampPage = (value, count) => Math.min(Math.max(1, Math.trunc(Number(value) || 1)), count || 1);
// Visible page area for "fit page": the viewer box height minus its padding.
const pageAreaHeight = expanded => (expanded ? Math.max(320, Math.min(680, window.innerHeight - 240)) : 380);

export default function PdfPreview({ blob, name = 'PDF', page: requestedPage, onPageChange, compact = false }) {
  const inputId = useId();
  const frame = useRef(null);
  const canvas = useRef(null);
  const [pdfDocument, setPdfDocument] = useState(null);
  const [state, setState] = useState({ loading: true, error: '' });
  const [page, setPage] = useState(() => Math.max(1, Number(requestedPage) || 1));
  const [pageInput, setPageInput] = useState(String(page));
  // "page" shows the whole page; "width" fills the viewer width for reading small text.
  const [fit, setFit] = useState('page');
  const [zoom, setZoom] = useState(1);
  const [expanded, setExpanded] = useState(!compact);
  const [width, setWidth] = useState(0);
  const [rendering, setRendering] = useState(false);
  const pageCount = pdfDocument?.numPages || 0;

  useEffect(() => {
    let active = true;
    let task;
    setPdfDocument(null);
    setState({ loading: true, error: '' });
    (async () => {
      try {
        const { openPdf } = await import('../../utils/pdfjs');
        const data = new Uint8Array(await blob.arrayBuffer());
        if (!active) return;
        task = openPdf(data);
        const loaded = await task.promise;
        if (active) { setPdfDocument(loaded); setState({ loading: false, error: '' }); }
      } catch (error) {
        if (active) setState({ loading: false, error: error?.name === 'PasswordException' ? 'Password-protected PDFs cannot be previewed.' : 'This PDF could not be displayed.' });
      }
    })();
    return () => { active = false; task?.destroy(); };
  }, [blob]);

  useEffect(() => { if (requestedPage) setPage(current => (pageCount ? clampPage(requestedPage, pageCount) : Math.max(1, Number(requestedPage) || current))); }, [requestedPage, pageCount]);
  useEffect(() => { if (pageCount && page > pageCount) setPage(pageCount); }, [page, pageCount]);
  useEffect(() => { setPageInput(String(page)); }, [page]);

  useEffect(() => {
    const element = frame.current;
    if (!element) return undefined;
    const measure = () => setWidth(Math.floor(element.clientWidth));
    measure();
    if (!('ResizeObserver' in window)) return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [pdfDocument]);

  useEffect(() => {
    if (!pdfDocument || !width || !canvas.current) return undefined;
    let cancelled = false;
    let renderTask;
    let pdfPage;
    setRendering(true);
    (async () => {
      try {
        const { AnnotationMode } = await import('../../utils/pdfjs');
        pdfPage = await pdfDocument.getPage(clampPage(page, pdfDocument.numPages));
        if (cancelled) return;
        const base = pdfPage.getViewport({ scale: 1 });
        const byWidth = Math.max(0.1, (width - (width < 640 ? 16 : 32)) / base.width);
        const scale = (fit === 'page' ? Math.min(byWidth, pageAreaHeight(expanded) / base.height) : byWidth) * zoom;
        const viewport = pdfPage.getViewport({ scale });
        const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height)));
        const target = canvas.current;
        target.width = Math.max(1, Math.floor(viewport.width * ratio));
        target.height = Math.max(1, Math.floor(viewport.height * ratio));
        target.style.width = `${Math.floor(viewport.width)}px`;
        target.style.height = `${Math.floor(viewport.height)}px`;
        renderTask = pdfPage.render({ canvas: target, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
          annotationMode: AnnotationMode.DISABLE, background: '#ffffff' });
        await renderTask.promise;
        if (!cancelled) setState(current => (current.error ? { ...current, error: '' } : current));
      } catch (error) {
        if (!cancelled && error?.name !== 'RenderingCancelledException') setState({ loading: false, error: 'This page could not be displayed.' });
      } finally {
        if (!cancelled) setRendering(false);
      }
    })();
    return () => { cancelled = true; renderTask?.cancel(); pdfPage?.cleanup(); };
  }, [pdfDocument, page, zoom, fit, expanded, width]);

  const goTo = value => {
    const next = clampPage(value, pageCount);
    setPage(next);
    setPageInput(String(next));
    if (next !== page) onPageChange?.(next);
  };
  const chooseFit = mode => { setFit(mode); setZoom(1); };
  const zoomIndex = ZOOMS.indexOf(zoom);
  const onKeyDown = event => {
    if (event.target !== event.currentTarget || !pageCount) return;
    if (['ArrowRight', 'PageDown'].includes(event.key)) { event.preventDefault(); goTo(page + 1); }
    if (['ArrowLeft', 'PageUp'].includes(event.key)) { event.preventDefault(); goTo(page - 1); }
    if (event.key === 'Home') { event.preventDefault(); goTo(1); }
    if (event.key === 'End') { event.preventDefault(); goTo(pageCount); }
  };
  const control = 'icon-action h-8 w-8 sm:h-9 sm:w-9';

  return <div className="bg-zinc-950">
    <div className="flex items-center gap-1 overflow-x-auto border-b border-white/[0.08] px-2 py-2 sm:gap-2 sm:px-3" role="toolbar" aria-label="PDF page controls">
      <button type="button" className={control} onClick={() => goTo(page - 1)} disabled={!pageCount || page <= 1} aria-label="Previous page" title="Previous page"><ChevronLeft size={16} /></button>
      <form className="flex shrink-0 items-center gap-1 text-sm text-zinc-300 sm:gap-2" onSubmit={event => { event.preventDefault(); goTo(pageInput); }}>
        <label htmlFor={inputId} className="sr-only">Page number</label>
        <input id={inputId} className="input h-8 w-12 px-1 text-center font-mono text-xs sm:h-9 sm:w-16" inputMode="numeric" value={pageInput} disabled={!pageCount}
          onChange={event => setPageInput(event.target.value.replace(/\D/g, '').slice(0, 4))} onBlur={() => pageInput && goTo(pageInput)} />
        <span className="whitespace-nowrap font-mono text-xs text-zinc-400">of {pageCount || '…'}</span>
      </form>
      <button type="button" className={control} onClick={() => goTo(page + 1)} disabled={!pageCount || page >= pageCount} aria-label="Next page" title="Next page"><ChevronRight size={16} /></button>
      <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
        <button type="button" className={control} onClick={() => setZoom(ZOOMS[Math.max(0, zoomIndex - 1)])} disabled={!pageCount || zoomIndex <= 0} aria-label="Zoom out" title="Zoom out"><ZoomOut size={16} /></button>
        <span className="hidden w-12 text-center font-mono text-xs text-zinc-400 sm:inline" aria-live="polite">{Math.round(zoom * 100)}%</span>
        <button type="button" className={control} onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, zoomIndex + 1)])} disabled={!pageCount || zoomIndex >= ZOOMS.length - 1} aria-label="Zoom in" title="Zoom in"><ZoomIn size={16} /></button>
        {fit === 'page'
          ? <button type="button" className={control} onClick={() => chooseFit('width')} disabled={!pageCount} aria-label="Fit page width" title="Fit page width"><MoveHorizontal size={15} /></button>
          : <button type="button" className={control} onClick={() => chooseFit('page')} disabled={!pageCount} aria-label="Show whole page" title="Show whole page"><Shrink size={15} /></button>}
        {compact && <button type="button" className={control} onClick={() => setExpanded(!expanded)} aria-pressed={expanded}
          aria-label={expanded ? 'Use smaller viewer' : 'Use larger viewer'} title={expanded ? 'Use smaller viewer' : 'Use larger viewer'}>{expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>}
      </div>
    </div>
    {/* Reserve height only while loading, so short landscape pages do not leave an empty band on phones. */}
    <div ref={frame} tabIndex={pdfDocument ? 0 : -1} onKeyDown={onKeyDown} aria-label="PDF page. Use the arrow keys to change pages."
      className={`relative overflow-auto p-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-400/50 sm:p-4 ${expanded ? 'max-h-[720px]' : 'max-h-[420px]'} ${pdfDocument && !state.error ? '' : 'min-h-[320px]'}`}>
      {state.loading && <div className="grid min-h-[300px] place-items-center text-center text-xs text-zinc-400"><div><LoaderCircle className="mx-auto mb-3 animate-spin text-aether-primary" size={22} />Loading PDF…</div></div>}
      {state.error && <div className="grid min-h-[300px] place-items-center text-center text-sm text-zinc-400" role="alert"><div><AlertCircle className="mx-auto mb-2 text-amber-300/70" size={17} />{state.error}</div></div>}
      <canvas ref={canvas} hidden={!pdfDocument || Boolean(state.error)} className="mx-auto block max-w-none rounded bg-white shadow-lg" aria-label={`${name}, page ${page} of ${pageCount || 'unknown'}`} role="img" />
      {rendering && pdfDocument && !state.error && <span className="absolute right-3 top-3 rounded bg-black/60 px-2 py-1 text-xs text-zinc-300" role="status">Rendering page…</span>}
    </div>
  </div>;
}
