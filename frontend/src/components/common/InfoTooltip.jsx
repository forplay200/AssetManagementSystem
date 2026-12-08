import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';

export default function InfoTooltip({ label, children, width = 288 }) {
  const id = useId();
  const trigger = useRef(null);
  const [position, setPosition] = useState(null);

  const open = useCallback(() => {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect) return;
    const panelWidth = Math.min(width, window.innerWidth - 32);
    const left = Math.min(Math.max(16, rect.left + rect.width / 2 - panelWidth / 2), window.innerWidth - panelWidth - 16);
    setPosition({ top: rect.bottom + 8, left, width: panelWidth });
  }, [width]);

  const close = useCallback(() => setPosition(null), []);

  useEffect(() => {
    if (!position) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [position, close]);

  return (
    <>
      <button ref={trigger} type="button" className="inline-grid h-5 w-5 place-items-center rounded-full text-zinc-500 transition hover:text-zinc-200" aria-label={label} aria-describedby={position ? id : undefined} onMouseEnter={open} onMouseLeave={close} onFocus={open} onBlur={close} onClick={open}>
        <Info size={13} aria-hidden="true" />
      </button>
      {position && createPortal(
        <div id={id} role="tooltip" className="pointer-events-none fixed z-50 rounded-lg border border-white/[0.10] bg-zinc-900 p-3 text-left font-sans text-xs normal-case leading-5 tracking-normal text-zinc-300 shadow-xl shadow-black/40" style={{ top: position.top, left: position.left, width: position.width }}>
          {children}
        </div>,
        document.body,
      )}
    </>
  );
}
