// Drag and drop of assets and folders inside the library. Browsers hide dataTransfer contents while dragging over
// a target, so the item being dragged is kept here for the length of the drag.
export const DRAG_TYPE = 'application/x-aether-move';
let current = null;

// A small "Move 3 assets" label follows the pointer instead of a ghost of the whole card.
function showBadge(event, text) {
  if (typeof document === 'undefined' || typeof event.dataTransfer?.setDragImage !== 'function') return;
  const badge = document.createElement('div');
  badge.textContent = text;
  badge.style.cssText = 'position:fixed;top:-200px;left:-200px;padding:6px 10px;border-radius:6px;background:#7c3aed;color:#fff;font:600 13px system-ui,sans-serif;white-space:nowrap;';
  document.body.appendChild(badge);
  event.dataTransfer.setDragImage(badge, 14, 14);
  setTimeout(() => badge.remove(), 0);
}

// payload is { kind: 'assets', assets, skipped } or { kind: 'folder', folder }.
export function startDrag(event, payload, text) {
  current = payload;
  try {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(DRAG_TYPE, payload.kind);
    event.dataTransfer.setData('text/plain', text);
  } catch { /* the stored payload still carries the drag */ }
  showBadge(event, text);
}

export const currentDrag = () => current;
export const endDrag = () => { current = null; };
