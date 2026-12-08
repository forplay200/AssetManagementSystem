import { useCallback, useRef, useState } from 'react';

const STORAGE_KEY = 'aether.asset-view';
const PAGE_SIZES = { grid: 24, list: 50 };

function storedView() {
  try { return localStorage.getItem(STORAGE_KEY) === 'list' ? 'list' : 'grid'; }
  catch { return 'grid'; }
}

export function useAssetView(params, setParams) {
  const [preference, setPreference] = useState(storedView);
  const anchor = useRef(null);
  const resultsRef = useRef(null);
  const key = params.toString();
  const requestedView = params.get('view');
  // Existing paginated links without a view were links to the grid.
  const view = requestedView === 'list' || requestedView === 'grid' ? requestedView : params.has('page') ? 'grid' : preference;
  const requestedPage = Number(params.get('page'));
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const pageSize = PAGE_SIZES[view];

  const keepView = useCallback(next => {
    if (view === 'list' || requestedView === 'grid') next.set('view', view);
    return next;
  }, [requestedView, view]);

  const changePage = useCallback(nextPage => {
    const next = keepView(new URLSearchParams(params));
    next.set('page', String(nextPage));
    setParams(next);
  }, [keepView, params, setParams]);

  function changeView(nextView) {
    if (nextView === view) return;
    const items = [...(resultsRef.current?.querySelectorAll('[data-asset-result]') || [])];
    const firstVisible = items.findIndex(item => {
      const rect = item.getBoundingClientRect();
      return rect.bottom > 0 && rect.top < window.innerHeight;
    });
    const index = Math.max(0, firstVisible);
    const previous = anchor.current;
    const retained = previous?.key === key && (previous.scrollY === undefined || previous.scrollY === window.scrollY);
    const offset = retained ? previous.offset : (page - 1) * pageSize + index;
    const id = retained ? previous.id : items[index]?.dataset.assetResult;
    const next = new URLSearchParams(params);
    next.set('view', nextView);
    const nextPage = Math.floor(offset / PAGE_SIZES[nextView]) + 1;
    if (params.has('page') || nextPage > 1) next.set('page', String(nextPage));
    anchor.current = { key: next.toString(), offset, id };
    try { localStorage.setItem(STORAGE_KEY, nextView); } catch { /* URL still stores the choice. */ }
    setPreference(nextView);
    setParams(next, { replace: true });
  }

  const restoreAnchor = useCallback(() => {
    const pending = anchor.current;
    if (!pending || pending.key !== key || pending.scrollY !== undefined) return;
    const items = [...(resultsRef.current?.querySelectorAll('[data-asset-result]') || [])];
    const fallbackIndex = pending.offset - (page - 1) * pageSize;
    const item = items.find(node => node.dataset.assetResult === pending.id) || items[fallbackIndex];
    if (item) {
      const rect = item.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > window.innerHeight) item.scrollIntoView?.({ block: 'nearest' });
    }
    pending.scrollY = window.scrollY;
  }, [key, page, pageSize]);

  return { view, page, pageSize, key, resultsRef, keepView, changePage, changeView, restoreAnchor };
}
