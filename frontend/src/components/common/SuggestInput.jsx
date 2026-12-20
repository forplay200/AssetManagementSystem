import { useCallback, useEffect, useId, useRef, useState } from 'react';

const DEBOUNCE_MS = 200;

// Bolds the first case-insensitive occurrence of the query inside the text.
export function Highlight({ text, query }) {
  const value = String(text ?? '');
  const needle = String(query ?? '').trim();
  const index = needle ? value.toLowerCase().indexOf(needle.toLowerCase()) : -1;
  if (index < 0) return value;
  return <>{value.slice(0, index)}<strong className="font-semibold text-zinc-50">{value.slice(index, index + needle.length)}</strong>{value.slice(index + needle.length)}</>;
}

// A text input with suggestions underneath (WAI-ARIA combobox). The parent decides what to look up, how each suggestion
// looks and what choosing one does; this component handles timing, stale answers, the keyboard and screen readers.
// fetchSuggestions(query, text) resolves to { items, hasMore }; queryFrom(text) picks the part of the text to look up;
// getLabel(item) gives each suggestion a plain spoken name (the highlighted markup is split into pieces).
export default function SuggestInput({ value, onChange, queryFrom = text => text, fetchSuggestions, renderItem, getKey, getLabel, onSelect, footer, heading, emptyText, className = '', ...inputProps }) {
  const id = useId();
  const listId = `${id}-list`;
  const [state, setState] = useState({ open: false, items: [], hasMore: false, query: '' });
  const [active, setActive] = useState(-1);
  const sequence = useRef(0);
  const timer = useRef(null);
  const focused = useRef(false);

  // An answer that arrives after the field was left, cleared or removed (for example on switching workspace) is dropped.
  useEffect(() => () => { sequence.current++; window.clearTimeout(timer.current); }, []);

  const close = useCallback(() => {
    sequence.current++;
    window.clearTimeout(timer.current);
    setState(current => ({ ...current, open: false }));
    setActive(-1);
  }, []);

  const lookup = text => {
    const query = queryFrom(text).trim();
    const request = ++sequence.current;
    window.clearTimeout(timer.current);
    setActive(-1);
    if (!query) { setState({ open: false, items: [], hasMore: false, query: '' }); return; }
    timer.current = window.setTimeout(async () => {
      try {
        const result = await fetchSuggestions(query, text);
        if (request !== sequence.current || !focused.current) return;
        setState({ open: true, items: Array.isArray(result?.items) ? result.items : [], hasMore: Boolean(result?.hasMore), query });
      } catch {
        // Suggestions are optional: a failed lookup shows nothing and searching still works.
        if (request === sequence.current) setState({ open: false, items: [], hasMore: false, query });
      }
    }, DEBOUNCE_MS);
  };

  const options = state.open ? [...state.items.map(item => ({ item })), ...(footer && state.items.length ? [{ footer: true }] : [])] : [];
  const choose = index => {
    const option = options[index];
    if (!option) return;
    close();
    if (option.footer) footer.onActivate();
    else onSelect(option.item);
  };

  const onKeyDown = event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!options.length) return;
      event.preventDefault();
      const last = options.length - 1;
      setActive(current => event.key === 'ArrowDown' ? (current >= last ? 0 : current + 1) : (current <= 0 ? last : current - 1));
    } else if (event.key === 'Enter') {
      // With a suggestion highlighted Enter chooses it; otherwise the form submits as usual.
      if (state.open && active >= 0 && options[active]) { event.preventDefault(); choose(active); }
      else close();
    } else if (event.key === 'Escape') {
      if (state.open) { event.preventDefault(); close(); }
    } else if (event.key === 'Tab') close();
  };

  const activeId = state.open && active >= 0 && options[active] ? `${id}-option-${active}` : undefined;
  const announcement = state.open ? (state.items.length ? `${state.items.length} suggestion${state.items.length === 1 ? '' : 's'}` : emptyText) : '';
  return <div className="relative">
    <input {...inputProps} className={className} value={value} role="combobox" autoComplete="off" aria-autocomplete="list"
      aria-expanded={state.open} aria-controls={state.open ? listId : undefined} aria-activedescendant={activeId}
      onChange={event => { onChange(event.target.value); lookup(event.target.value); }}
      onFocus={() => { focused.current = true; }}
      onBlur={() => { focused.current = false; close(); }}
      onKeyDown={onKeyDown} />
    {state.open && <div className="absolute left-0 right-0 top-full z-30 mt-1 overflow-hidden rounded-md border border-white/10 bg-zinc-900 shadow-xl">
      {heading && <p id={`${id}-heading`} className="border-b border-white/[0.06] px-3 py-1.5 font-mono text-[11px] uppercase tracking-wide text-zinc-400">{heading}{state.hasMore ? ' · first 8 shown' : ''}</p>}
      <ul id={listId} role="listbox" aria-labelledby={heading ? `${id}-heading` : undefined} className="max-h-80 overflow-y-auto py-1">
        {options.map((option, index) => <li key={option.footer ? 'footer' : getKey(option.item)} id={`${id}-option-${index}`} role="option" aria-selected={index === active}
          aria-label={option.footer ? undefined : getLabel?.(option.item)}
          className={`flex cursor-pointer items-center gap-2 px-3 py-2 text-sm ${option.footer ? 'border-t border-white/[0.06] text-violet-300' : 'text-zinc-200'} ${index === active ? 'bg-white/[0.08]' : 'hover:bg-white/[0.05]'}`}
          onMouseDown={event => event.preventDefault()} onMouseEnter={() => setActive(index)} onClick={() => choose(index)}>
          {option.footer ? footer.label : renderItem(option.item, state.query)}
        </li>)}
        {!state.items.length && <li role="option" aria-disabled="true" aria-selected="false" className="px-3 py-2 text-sm text-zinc-400">{emptyText}</li>}
      </ul>
    </div>}
    <span className="sr-only" role="status" aria-live="polite">{announcement}</span>
  </div>;
}
