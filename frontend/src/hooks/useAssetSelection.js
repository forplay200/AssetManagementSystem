import { useCallback, useEffect, useRef, useState } from 'react';

// Assets chosen for bulk actions. The selection survives paging but is cleared when the search or filters change.
export default function useAssetSelection(resetKey) {
  const [active, setActive] = useState(false);
  const [selected, setSelected] = useState(() => new Map());
  const anchor = useRef(null);
  useEffect(() => { setSelected(new Map()); anchor.current = null; }, [resetKey]);
  const clear = useCallback(() => { setSelected(new Map()); anchor.current = null; }, []);
  const stop = useCallback(() => { setActive(false); setSelected(new Map()); anchor.current = null; }, []);
  const start = useCallback(() => setActive(true), []);
  // Shift selects every asset on the page between the last clicked one and this one.
  const toggle = useCallback((asset, event, pageAssets = []) => {
    const from = anchor.current;
    setSelected(current => {
      const next = new Map(current);
      const ids = pageAssets.map(item => item.id);
      const start = ids.indexOf(from), end = ids.indexOf(asset.id);
      if (event?.shiftKey && start >= 0 && end >= 0) pageAssets.slice(Math.min(start, end), Math.max(start, end) + 1).forEach(item => next.set(item.id, item));
      else if (next.has(asset.id)) next.delete(asset.id);
      else next.set(asset.id, asset);
      return next;
    });
    anchor.current = asset.id;
  }, []);
  const setPage = useCallback((pageAssets, on) => setSelected(current => {
    const next = new Map(current);
    pageAssets.forEach(item => (on ? next.set(item.id, item) : next.delete(item.id)));
    return next;
  }), []);
  useEffect(() => {
    if (!active) return undefined;
    // Escape leaves selection mode, unless a dialog is open and handles it.
    const onKey = event => { if (event.key === 'Escape' && !document.querySelector('[role="dialog"]')) stop(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, stop]);
  return { active, start, stop, clear, toggle, setPage, selected: [...selected.values()], isSelected: id => selected.has(id), count: selected.size };
}
