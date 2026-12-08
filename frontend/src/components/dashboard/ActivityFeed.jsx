import { useEffect, useState } from 'react';
import { ArrowRight, History, Upload, UserPlus } from 'lucide-react';
import { Link } from 'react-router-dom';
import AuditEvent from '../audit/AuditEvent';
import { useAuth } from '../../context/AuthContext';
import { auditService } from '../../services/auditService';
import { getAssetDisplayName } from '../../utils/assetDisplayName';
import { formatDateTime } from '../../utils/formatters';

const RECENT = 5;

// With the audit log on, the dashboard shows the latest recorded events and links to the full log.
// Otherwise (or if the log cannot be read) it falls back to recent uploads and new members.
export default function ActivityFeed({ recentUploads = [], recentUsers = [] }) {
  const { user } = useAuth();
  const governance = Boolean(user?.team?.governanceEnabled);
  const [audit, setAudit] = useState({ loading: governance, events: null });

  useEffect(() => {
    if (!governance) { setAudit({ loading: false, events: null }); return undefined; }
    let live = true;
    setAudit({ loading: true, events: null });
    auditService.workspace({ limit: RECENT })
      .then(result => { if (live) setAudit({ loading: false, events: (result.events || []).slice(0, RECENT) }); })
      .catch(() => { if (live) setAudit({ loading: false, events: null }); });
    return () => { live = false; };
  }, [governance]);

  if (governance && (audit.loading || audit.events)) {
    return <section className="panel overflow-hidden">
      <div className="section-title m-5 mb-0"><History size={16} className="text-aether-secondary" aria-hidden="true" /> Recent activity <Link to="/audit-log" className="ml-auto flex items-center gap-1 text-xs font-normal text-zinc-400 transition hover:text-aether-primary">View audit log <ArrowRight size={13} aria-hidden="true" /></Link></div>
      {audit.loading
        ? <div role="status" className="space-y-1 px-3 py-3"><span className="sr-only">Loading recent activity…</span>{[0, 1, 2].map(row => <div key={row} aria-hidden="true" className="flex gap-3 px-2 py-3 motion-safe:animate-pulse"><div className="h-8 w-8 rounded-md bg-white/[0.05]" /><div className="flex-1 space-y-2 pt-1"><div className="h-3 w-4/5 rounded bg-white/[0.05]" /><div className="h-3 w-1/3 rounded bg-white/[0.04]" /></div></div>)}</div>
        : audit.events.length
          ? <ol className="px-3 py-2">{audit.events.map(event => <AuditEvent key={event.id} event={event} />)}</ol>
          : <div className="px-6 py-12 text-center text-sm text-zinc-400">Management actions and file events will appear here.</div>}
    </section>;
  }

  const events = [
    ...recentUploads.map((asset) => ({ id: `asset-${asset.id}`, type: 'upload', date: asset.uploadedAt, title: getAssetDisplayName(asset), detail: `${asset.uploader?.username || 'A team member'} uploaded an asset`, assetId: asset.id })),
    ...recentUsers.map((member) => ({ id: `user-${member.id}`, type: 'user', date: member.createdAt, title: member.username, detail: 'Joined the workspace' })),
  ].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 8);

  const icons = { upload: Upload, user: UserPlus };
  return (
    <section className="panel overflow-hidden">
      <div className="section-title m-5 mb-0"><Upload size={16} className="text-aether-secondary" aria-hidden="true" /> Recent uploads and members</div>
      {events.length ? <div className="mt-4 divide-y divide-white/[0.06]">{events.map((event) => {
        const Icon = icons[event.type];
        const content = <><span className={`grid h-8 w-8 shrink-0 place-items-center rounded border ${event.type === 'upload' ? 'border-violet-400/20 bg-violet-400/[0.08] text-violet-300' : 'border-blue-400/20 bg-blue-400/[0.08] text-blue-300'}`}><Icon size={14} aria-hidden="true" /></span><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-zinc-300">{event.title}</p><p className="mt-1 text-xs text-zinc-400">{event.detail}</p><time className="mt-1.5 block font-mono text-xs uppercase tracking-wide text-zinc-500">{formatDateTime(event.date)}</time></div></>;
        return event.assetId ? <Link key={event.id} to={`/assets/${event.assetId}`} className="flex gap-3 px-5 py-4 transition hover:bg-white/[0.025]">{content}</Link> : <div key={event.id} className="flex gap-3 px-5 py-4">{content}</div>;
      })}</div> : <div className="px-6 py-12 text-center text-sm text-zinc-400">Workspace activity will appear here.</div>}
    </section>
  );
}
