import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, CheckCheck, Trash2, RotateCcw, Undo2, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { recycleBinService } from '../../services/recycleBinService';
import { getApiError } from '../../services/api';

const TYPES = {
  'asset.trashed': { icon: Trash2, tone: 'border-red-400/20 bg-red-400/10 text-red-300' },
  'asset.objected_restored': { icon: Undo2, tone: 'border-amber-400/20 bg-amber-400/10 text-amber-300' },
  'asset.restored': { icon: RotateCcw, tone: 'border-emerald-400/20 bg-emerald-400/10 text-emerald-300' },
};
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

function notificationMessage(notification) {
  if (notification.type === 'asset.trashed') {
    if (notification.content.deletedBy === notification.recipientId && notification.recipientId != null) {
      return 'Moved to recycle bin. You can restore this asset before the deadline.';
    }
    return 'Moved to recycle bin. You can object to restore before the deadline.';
  }
  return notification.type === 'asset.objected_restored' ? 'The uploader objected and the asset was restored.' : 'The asset was restored.';
}
const fullTime = (value) => new Date(value).toLocaleString();
function timeAgo(value) {
  const seconds = Math.round((new Date(value).getTime() - Date.now()) / 1000);
  for (const [unit, size] of [['day', 86400], ['hour', 3600], ['minute', 60]]) {
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit);
  }
  return 'just now';
}
function deadlineLeft(value) {
  const ms = new Date(value).getTime() - Date.now();
  if (ms <= 0) return 'Recovery deadline passed';
  const days = Math.floor(ms / 86400000);
  if (days >= 1) return `${days} day${days === 1 ? '' : 's'} left to recover`;
  const hours = Math.max(1, Math.floor(ms / 3600000));
  return `${hours} hour${hours === 1 ? '' : 's'} left to recover`;
}
function cycleChip(notification) {
  if (notification.type !== 'asset.trashed') return null;
  const cycle = notification.cycle;
  if (cycle?.status === 'restored') return { label: 'Asset restored', tone: 'border-emerald-400/20 bg-emerald-400/[0.08] text-emerald-200' };
  if (cycle?.status === 'purged') return { label: 'Permanently deleted', tone: 'border-white/[0.10] bg-white/[0.04] text-zinc-400' };
  if (cycle?.paused) return { label: 'Deletion paused', tone: 'border-sky-400/20 bg-sky-400/[0.08] text-sky-200', title: 'The recovery deadline will be updated when the case resumes.' };
  const deadline = cycle?.purgeAfter || notification.content.purgeAfter;
  if (!deadline) return null;
  return { label: deadlineLeft(deadline), tone: 'border-amber-400/20 bg-amber-400/[0.08] text-amber-200', title: `Recovery deadline: ${fullTime(deadline)}` };
}
function destination(notification) {
  if ((notification.type !== 'asset.trashed' || notification.cycle?.status === 'restored') && notification.content.assetId) return { to: `/assets/${notification.content.assetId}`, label: 'View asset' };
  return { to: `/recycle-bin?cycle=${notification.cycleId}`, label: 'Review in recycle bin' };
}

export default function NotificationMenu() {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(null);
  const [state, setState] = useState({ items: [], unread: 0, total: 0, pageSize: 30, page: 1, loaded: false });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pulse, setPulse] = useState(0);
  const [announcement, setAnnouncement] = useState('');
  const sequence = useRef(0);
  const previousUnread = useRef(null);
  const buttonRef = useRef(null);
  const panelRef = useRef(null);
  const panelId = useId();

  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    try {
      const result = await recycleBinService.notifications(1);
      if (request !== sequence.current) return;
      if (previousUnread.current !== null && result.unread > previousUnread.current) {
        const added = result.unread - previousUnread.current;
        setPulse((current) => current + 1);
        setAnnouncement(`${added} new notification${added === 1 ? '' : 's'}`);
      }
      previousUnread.current = result.unread;
      setState((current) => ({ ...current, unread: result.unread, total: result.total, pageSize: result.pageSize || 30, loaded: true, ...(current.page === 1 ? { items: result.notifications } : {}) }));
      setError('');
    } catch (e) {
      if (request === sequence.current) setError(getApiError(e));
    }
  }, []);

  useEffect(() => {
    const requests = sequence;
    refresh();
    const timer = setInterval(refresh, 60000);
    window.addEventListener('aether:notifications-changed', refresh);
    return () => { requests.current++; clearInterval(timer); window.removeEventListener('aether:notifications-changed', refresh); };
  }, [refresh]);

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return undefined;
    panelRef.current?.focus();
    const onKey = (event) => { if (event.key === 'Escape') { close(); buttonRef.current?.focus(); } };
    const onPointer = (event) => { if (panelRef.current?.contains(event.target) || buttonRef.current?.contains(event.target)) return; close(); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onPointer);
    window.addEventListener('resize', close);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onPointer); window.removeEventListener('resize', close); };
  }, [open, close]);

  const toggle = () => {
    if (open) { close(); return; }
    const rect = buttonRef.current?.getBoundingClientRect();
    const mobile = Boolean(window.matchMedia?.('(max-width: 639px)')?.matches);
    setPosition(mobile || !rect ? { mobile } : { top: rect.bottom + 8, right: Math.max(16, window.innerWidth - rect.right) });
    setState((current) => ({ ...current, page: 1 }));
    setOpen(true);
    refresh();
  };

  const markOne = async (notification) => {
    if (notification.readAt) return;
    const readAt = new Date().toISOString();
    setState((current) => ({ ...current, unread: Math.max(0, current.unread - 1), items: current.items.map((item) => item.id === notification.id ? { ...item, readAt } : item) }));
    try { await recycleBinService.markRead(notification.id); }
    catch (e) { setError(getApiError(e)); refresh(); }
  };

  const markAll = async () => {
    if (!state.unread) return;
    setBusy(true);
    const readAt = new Date().toISOString();
    setState((current) => ({ ...current, unread: 0, items: current.items.map((item) => item.readAt ? item : { ...item, readAt }) }));
    try { await recycleBinService.markAllRead(); }
    catch (e) { setError(getApiError(e)); refresh(); }
    finally { setBusy(false); }
  };

  const loadMore = async () => {
    setBusy(true);
    try {
      const next = state.page + 1;
      const result = await recycleBinService.notifications(next);
      setState((current) => ({ ...current, page: next, unread: result.unread, total: result.total, items: [...current.items, ...result.notifications.filter((item) => !current.items.some((existing) => existing.id === item.id))] }));
    } catch (e) { setError(getApiError(e)); }
    finally { setBusy(false); }
  };

  const hasUnread = state.unread > 0;
  const hasTrashed = state.items.some((item) => item.type === 'asset.trashed' && !['restored', 'purged'].includes(item.cycle?.status));
  const panelClass = position?.mobile ? 'inset-x-0 bottom-0 max-h-[80vh] rounded-t-xl border-x-0 border-b-0' : 'w-[380px] max-w-[calc(100vw-2rem)] max-h-[70vh] rounded-lg';

  return (
    <>
      <button ref={buttonRef} type="button" onClick={toggle} aria-label={`Notifications, ${state.unread} unread`} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? panelId : undefined}
        className={`relative grid h-9 w-9 shrink-0 place-items-center rounded border transition ${hasUnread ? 'border-violet-400/40 bg-violet-400/10 text-violet-200 hover:bg-violet-400/[0.16]' : 'border-white/[0.10] bg-white/[0.05] text-zinc-300 hover:bg-white/[0.09]'} ${open ? 'ring-2 ring-violet-400/30' : ''}`}>
        <Bell key={pulse} size={16} className={pulse ? 'animate-bell' : ''} aria-hidden="true" />
        {hasUnread && <span aria-hidden="true" className="absolute -right-1.5 -top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-red-500 px-1 font-mono text-[10px] font-semibold leading-none text-white ring-2 ring-aether-base">{state.unread > 9 ? '9+' : state.unread}</span>}
      </button>
      <span className="sr-only" aria-live="polite">{announcement}</span>
      {open && createPortal(
        <>
          {position?.mobile && <div className="fixed inset-0 z-40 bg-black/50" aria-hidden="true" />}
          <div ref={panelRef} id={panelId} role="dialog" aria-label="Notifications" tabIndex={-1} style={position?.mobile ? undefined : { top: position?.top, right: position?.right }}
            className={`fixed z-50 flex flex-col overflow-hidden border border-white/[0.10] bg-aether-surface shadow-2xl shadow-black/50 outline-none ${panelClass}`}>
            <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3">
              <div className="flex items-center gap-2"><h2 className="font-display text-sm font-semibold text-zinc-100">Notifications</h2>{hasUnread && <span className="rounded-full bg-red-500/15 px-2 py-0.5 font-mono text-[11px] text-red-200">{state.unread} new</span>}</div>
              <div className="flex items-center gap-1">
                <button type="button" className="inline-flex h-8 items-center gap-1.5 rounded px-2 text-xs font-medium text-violet-300 transition hover:bg-violet-400/10" onClick={markAll} disabled={!hasUnread || busy}><CheckCheck size={14} aria-hidden="true" /> Mark all as read</button>
                <button type="button" className="tag-action" aria-label="Close notifications" onClick={close}><X size={15} /></button>
              </div>
            </div>
            {error && <p role="alert" className="border-b border-white/[0.08] px-4 py-2 text-xs text-red-200">{error}</p>}
            <div className="min-h-0 flex-1 overflow-y-auto">
              {!state.loaded ? (
                <ul aria-label="Loading notifications" className="divide-y divide-white/[0.06]">{[0, 1, 2].map((row) => <li key={row} className="flex gap-3 px-4 py-3"><span className="h-8 w-8 shrink-0 animate-pulse rounded-md bg-white/[0.06]" /><span className="flex-1 space-y-2"><span className="block h-3 w-2/3 animate-pulse rounded bg-white/[0.06]" /><span className="block h-3 w-full animate-pulse rounded bg-white/[0.04]" /></span></li>)}</ul>
              ) : !state.items.length ? (
                <div className="px-6 py-10 text-center"><span className="mx-auto grid h-10 w-10 place-items-center rounded-full border border-white/[0.08] bg-white/[0.03] text-zinc-500"><Bell size={17} aria-hidden="true" /></span><p className="mt-3 text-sm font-medium text-zinc-200">You&apos;re all caught up</p><p className="mt-1 text-xs text-zinc-500">Recycle bin activity for your assets shows up here.</p></div>
              ) : (
                <ul className="divide-y divide-white/[0.06]">
                  {state.items.map((notification) => {
                    const type = TYPES[notification.type] || TYPES['asset.restored'];
                    const Icon = type.icon;
                    const unread = !notification.readAt;
                    const target = destination(notification);
                    const chip = cycleChip(notification);
                    return (
                      <li key={notification.id} className={`flex items-start gap-3 px-4 py-3 transition hover:bg-white/[0.03] ${unread ? 'bg-violet-400/[0.04]' : ''}`}>
                        <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-md border ${type.tone}`}><Icon size={15} aria-hidden="true" /></span>
                        <Link to={target.to} onClick={() => { markOne(notification); close(); }} className="min-w-0 flex-1 rounded outline-none focus-visible:ring-2 focus-visible:ring-violet-400/40">
                          <p className={`break-words text-sm ${unread ? 'font-semibold text-zinc-100' : 'text-zinc-300'}`}>{notification.content.name}</p>
                          <p className="mt-0.5 text-xs text-zinc-400">{notificationMessage(notification)}</p>
                          {chip && <p className={`mt-1.5 inline-flex rounded border px-1.5 py-0.5 text-[11px] ${chip.tone}`} title={chip.title}>{chip.label}</p>}
                          {notification.content.reason && <blockquote className="mt-2 break-words border-l-2 border-white/15 pl-2 text-xs text-zinc-400">{notification.content.reason}</blockquote>}
                          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[11px] text-zinc-500"><time dateTime={notification.createdAt} title={fullTime(notification.createdAt)}>{timeAgo(notification.createdAt)}</time><span aria-hidden="true">·</span><span className="text-violet-300">{target.label}</span></p>
                        </Link>
                        {unread
                          ? <button type="button" className="tag-action h-7 w-7" aria-label={`Mark ${notification.content.name} as read`} title="Mark as read" onClick={() => markOne(notification)}><span className="h-2 w-2 rounded-full bg-violet-400" aria-hidden="true" /></button>
                          : <span className="h-7 w-7 shrink-0" aria-hidden="true" />}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            {(state.items.length < state.total || hasTrashed) && (
              <div className="border-t border-white/[0.08] px-4 py-3">
                {state.items.length < state.total && <button type="button" className="secondary-button h-8 w-full text-xs" onClick={loadMore} disabled={busy}>Load more</button>}
                {hasTrashed && <p className={`text-[11px] leading-4 text-zinc-500 ${state.items.length < state.total ? 'mt-2' : ''}`}>Recovery deadlines can change while a deletion case is paused.</p>}
              </div>
            )}
          </div>
        </>,
        document.body,
      )}
    </>
  );
}
