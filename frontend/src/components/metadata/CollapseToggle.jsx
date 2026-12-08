import { useState } from 'react';
import { ChevronDown } from 'lucide-react';

// Remembers, per viewer, whether an inspector section is folded away.
export function useCollapsed(key) {
  const storageKey = `aether:inspector:${key}`;
  const [collapsed, setCollapsed] = useState(() => { try { return window.localStorage.getItem(storageKey) === 'collapsed'; } catch { return false; } });
  const toggle = () => setCollapsed(current => {
    const next = !current;
    try { window.localStorage.setItem(storageKey, next ? 'collapsed' : 'open'); } catch { /* storage unavailable */ }
    return next;
  });
  return [collapsed, toggle];
}

export function CollapseToggle({ collapsed, onToggle, label, controls, disabled = false }) {
  return <button type="button" className="icon-action" onClick={onToggle} disabled={disabled} aria-expanded={!collapsed} aria-controls={controls} aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${label}`} title={collapsed ? 'Expand' : 'Collapse'}><ChevronDown size={14} className={`transition ${collapsed ? '-rotate-90' : ''}`} aria-hidden="true" /></button>;
}
