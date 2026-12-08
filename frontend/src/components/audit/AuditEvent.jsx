import { Link } from 'react-router-dom';
import { Ban, Building2, Download, FileClock, FolderInput, FolderPlus, History, Info, KeyRound, Lock, LockOpen, MessageSquare, Pencil, RotateCcw, Sparkles, Tags, Trash2, Upload, UserCog, UserMinus, UserPlus } from 'lucide-react';

export const roleName = role => ({ workspaceOwner: 'Owner', workspaceManager: 'Manager', collaborator: 'Collaborator', system: 'System', systemAdministrator: 'System administrator' }[role] || role || 'Member');

// Each action reads as one sentence: "<actor> <verb> <object> <after>".
// `tried` is used when the action was blocked or failed, so a failed event never reads as done.
const a = (verb, tried, object, icon, tone, extra = {}) => ({ verb, tried, object, icon, tone, ...extra });
const ACTIONS = {
  'workspace.created': a('created workspace', 'tried to create workspace', 'target', Building2, 'governance'),
  'workspace.renamed': a('renamed the workspace', 'tried to rename the workspace', 'none', Building2, 'governance'),
  'workspace.invite_regenerated': a('regenerated the invite code', 'tried to regenerate the invite code', 'none', KeyRound, 'governance'),
  'member.joined': a('joined the workspace', 'tried to join the workspace', 'none', UserPlus, 'governance'),
  'member.removed': a('removed', 'tried to remove', 'member', UserMinus, 'danger', { after: 'from the workspace' }),
  'member.role_changed': a('changed', 'tried to change', 'member', UserCog, 'governance', { after: '’s role' }),
  'member.access_changed': a('changed account access for', 'tried to change account access for', 'member', UserCog, 'governance'),
  'asset.uploaded': a('uploaded', 'tried to upload', 'asset', Upload, 'files'),
  'asset.snapshot_created': a('preserved a file snapshot of', 'tried to preserve a file snapshot of', 'asset', History, 'files'),
  'asset.version_uploaded': a('uploaded a new version of', 'tried to upload a new version of', 'asset', Upload, 'files'),
  'asset.version_restored': a('restored an earlier version of', 'tried to restore an earlier version of', 'asset', RotateCcw, 'files'),
  'asset.version_note_changed': a('changed a version note on', 'tried to change a version note on', 'asset', Pencil, 'files'),
  'asset.moved': a('moved', 'tried to move', 'asset', FolderInput, 'content'),
  'folder.created': a('created folder', 'tried to create folder', 'target', FolderPlus, 'governance'),
  'folder.renamed': a('renamed a folder to', 'tried to rename a folder to', 'target', Pencil, 'governance'),
  'folder.deleted': a('deleted folder', 'tried to delete folder', 'target', Trash2, 'danger'),
  'folder.moved': a('moved folder', 'tried to move folder', 'target', FolderInput, 'governance'),
  'asset.renamed': a('renamed', 'tried to rename', 'asset', Pencil, 'content'),
  'asset.tags_changed': a('updated tags on', 'tried to update tags on', 'asset', Tags, 'content'),
  'asset.metadata_changed': a('updated metadata on', 'tried to update metadata on', 'asset', Pencil, 'content'),
  'asset.sprite_sheet_changed': a('updated the sprite sheet grid on', 'tried to update the sprite sheet grid on', 'asset', Pencil, 'content'),
  'asset.ai_requested': a('requested AI suggestions for', 'tried to request AI suggestions for', 'asset', Sparkles, 'content'),
  'asset.ai_suggestions_ready': a('prepared AI suggestions for', 'could not prepare AI suggestions for', 'asset', Sparkles, 'content'),
  'asset.ai_completed': a('applied AI suggestions to', 'tried to apply AI suggestions to', 'asset', Sparkles, 'content'),
  'asset.ai_reviewed': a('reviewed AI suggestions for', 'tried to review AI suggestions for', 'asset', Sparkles, 'content'),
  'asset.ai_failed': a('could not generate AI suggestions for', 'could not generate AI suggestions for', 'asset', Sparkles, 'danger'),
  'asset.trashed': a('moved', 'tried to move', 'asset', Trash2, 'danger', { after: 'to the recycle bin' }),
  'asset.restored': a('restored', 'tried to restore', 'asset', RotateCcw, 'files'),
  'asset.objected_restored': a('objected to the deletion of', 'tried to object to the deletion of', 'asset', RotateCcw, 'files', { after: 'and restored it' }),
  'asset.purge_started': a('started permanent cleanup of', 'tried to start permanent cleanup of', 'asset', Trash2, 'danger'),
  'asset.purge_completed': a('permanently deleted', 'could not permanently delete', 'asset', Trash2, 'danger'),
  'asset.purge_failed': a('could not finish cleaning up', 'could not finish cleaning up', 'asset', Trash2, 'danger'),
  'asset.purge_paused': a('paused cleanup of', 'tried to pause cleanup of', 'asset', FileClock, 'governance'),
  'asset.purge_rescheduled': a('started a new 7-day recovery period for', 'tried to start a new recovery period for', 'asset', FileClock, 'governance'),
  'asset.download': a('downloaded', 'tried to download', 'asset', Download, 'neutral'),
  'comment.created': a('commented on', 'tried to comment on', 'asset', MessageSquare, 'neutral'),
  'comment.updated': a('edited a comment on', 'tried to edit a comment on', 'asset', MessageSquare, 'neutral'),
  'comment.deleted': a('deleted a comment on', 'tried to delete a comment on', 'asset', MessageSquare, 'neutral'),
  'lock.acquired': a('started editing', 'tried to start editing', 'asset', Lock, 'neutral'),
  'lock.released': a('stopped editing', 'tried to stop editing', 'asset', LockOpen, 'neutral'),
  'lock.expired': a('editing session on', 'editing session on', 'asset', LockOpen, 'warning', { possessive: true, after: 'expired' }),
  'lock.revoked': a('editing session on', 'editing session on', 'asset', LockOpen, 'warning', { possessive: true, after: 'ended after a permission change' })
};
const DOWNLOAD = {
  requested: { verb: 'requested a download of', status: 'Download requested' },
  completed: { verb: 'downloaded', status: 'Server finished sending the download' },
  interrupted: { verb: 'started downloading', status: 'Download transfer interrupted' },
  failed: { verb: 'tried to download', status: 'Download failed' }
};
const DOWNLOAD_STEP = { requested: 'Requested', completed: 'Sent by server', interrupted: 'Interrupted', failed: 'Failed', denied: 'Blocked' };
const AI_STEP = { 'asset.ai_requested': 'Requested', 'asset.ai_suggestions_ready': 'Ready', 'asset.ai_failed': 'Failed' };
const TONES = {
  content: 'border-blue-400/20 bg-blue-400/[0.08] text-blue-300',
  governance: 'border-violet-400/20 bg-violet-400/[0.08] text-violet-300',
  danger: 'border-red-400/20 bg-red-400/[0.08] text-red-300',
  files: 'border-emerald-400/20 bg-emerald-400/[0.08] text-emerald-300',
  neutral: 'border-white/10 bg-white/[0.04] text-zinc-400',
  warning: 'border-amber-400/20 bg-amber-400/[0.08] text-amber-300'
};
const STATUS = {
  denied: { label: 'Blocked', className: 'bg-red-400/10 text-red-200', icon: Ban },
  failed: { label: 'Failed', className: 'bg-red-400/10 text-red-200' },
  interrupted: { label: 'Interrupted', className: 'bg-amber-400/10 text-amber-200' }
};

const FILE_NAME = 'its file name';
const ignored = new Set(['revision', 'contentVersionId', 'baseContentVersionId']);
// Keys the sentence already explains, so repeating them as a diff only adds noise.
const implicit = new Set(['userId', 'member', 'lifecycleState']);
const LABELS = { displayName: 'Name', originalname: 'File name', name: 'Name', role: 'Role', isActive: 'Account access', tags: 'Tags', description: 'Description' };
export function fieldLabel(key) {
  const last = key.replace(/^metadata\./, '');
  if (LABELS[last]) return LABELS[last];
  const words = last.split('.').pop().replace(/[_-]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().trim();
  return words ? words[0].toUpperCase() + words.slice(1) : key;
}
function flatten(value, prefix = '', output = {}) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, item] of Object.entries(value)) if (!ignored.has(key)) flatten(item, prefix ? `${prefix}.${key}` : key, output);
  } else if (prefix) output[prefix] = value;
  return output;
}
const display = value => value == null ? '—' : Array.isArray(value) ? value.join(', ') || '(empty)' : String(value);
export function auditChanges(before, after) {
  const x = flatten(before); const y = flatten(after);
  // An asset without a display name is shown by its uploaded file name.
  const format = (key, value) => value == null ? (key === 'displayName' ? FILE_NAME : '—') : key === 'role' ? roleName(value) : key === 'isActive' ? (value ? 'Active' : 'Inactive') : display(value);
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter(key => JSON.stringify(x[key]) !== JSON.stringify(y[key])).map(key => ({ key, before: format(key, x[key]), after: format(key, y[key]) }))
    // e.g. metadata going from null to an object: the parent key differs but shows no real change.
    .filter(change => change.before !== change.after);
}

export const fullTimestamp = value => new Intl.DateTimeFormat('en', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' }).format(new Date(value));
const shortTime = value => new Intl.DateTimeFormat('en', { timeStyle: 'short' }).format(new Date(value));
const shortDate = value => new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));

function Change({ change, showLabel }) {
  return <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
    {showLabel && <><span className="text-zinc-400">{fieldLabel(change.key)}:</span>{' '}</>}
    {change.key === 'displayName' && change.before === FILE_NAME
      ? <span className="text-xs italic text-zinc-500">{FILE_NAME}</span>
      : <del className="break-all font-mono text-xs text-zinc-500">{change.before}</del>}{' '}
    <span aria-hidden="true" className="text-zinc-600">→</span>{' '}<span className="sr-only">changed to</span>{' '}
    <ins className="break-all font-mono text-xs text-zinc-200 no-underline">{change.after}</ins>
  </span>;
}

function Steps({ steps }) {
  return <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1 font-mono text-xs">
    {steps.map((step, index) => <span key={step.key} className="inline-flex items-center gap-1.5">
      {index > 0 && <>{' '}<span aria-hidden="true" className="text-zinc-600">→</span>{' '}</>}
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${step.idle ? 'bg-zinc-600' : step.bad ? 'bg-red-400' : 'bg-emerald-400'}`} />
      <span className={step.idle ? 'text-zinc-500' : step.bad ? 'text-red-200' : 'text-zinc-300'}>{index > 0 && <span className="sr-only">then </span>}{step.label}</span>
    </span>)}
  </span>;
}

// "7:46 PM", "7:46–7:52 PM" or "11:58 AM–12:03 PM".
function timeRange(start, end) {
  const from = shortTime(start); const to = shortTime(end);
  if (from === to) return from;
  return from.slice(-2) === to.slice(-2) ? `${from.slice(0, -2).trim()}–${to}` : `${from}–${to}`;
}
const minutes = (start, end) => { const value = Math.round((new Date(end) - new Date(start)) / 60000); return value < 1 ? 'under a minute' : `${value} min`; };

export default function AuditEvent({ event: latest, related, session, onViewVersions, inAsset = false }) {
  // `related` holds every recorded event of one download or one AI request, newest first.
  const group = related && related.length > 1 ? [...related].reverse() : null;
  const aiGroup = Boolean(group) && latest.action !== 'asset.download';
  // AI rows read from the request (who asked); downloads read from their latest status.
  const event = aiGroup ? group.find(item => item.action === 'asset.ai_requested') || group[0] : latest;
  const meta = ACTIONS[event.action] || a(event.action, `tried: ${event.action}`, event.assetId ? 'asset' : 'target', History, 'neutral');
  const download = event.action === 'asset.download' ? DOWNLOAD[event.result] || DOWNLOAD.completed : null;
  const blocked = event.result === 'denied';
  const unsuccessful = blocked || event.result === 'failed';
  const quietSession = Boolean(session?.noChanges);
  const verb = quietSession ? 'opened' : download ? download.verb : unsuccessful ? meta.tried : meta.verb;
  const Icon = blocked ? Ban : quietSession ? LockOpen : meta.icon;
  const after = quietSession ? 'for editing but saved no changes' : meta.after;
  const tone = unsuccessful || (group && ['failed', 'denied'].includes(latest.result)) ? 'danger' : meta.tone;
  const status = group ? null : STATUS[event.result];
  const details = event.details || {};
  const steps = group && group.map(item => ({
    key: item.id,
    label: item.action === 'asset.download' ? DOWNLOAD_STEP[item.result] || item.result : AI_STEP[item.action] || fieldLabel(item.action),
    bad: ['failed', 'denied', 'interrupted'].includes(item.result)
  }));
  if (aiGroup && latest.action === 'asset.ai_suggestions_ready' && latest.details?.applied === false) steps.push({ key: 'pending', label: 'Not applied yet', idle: true });
  const format = (group || [event]).map(item => item.details?.format).find(Boolean);
  const isSystem = event.actorRole === 'system' || (!event.actorRole && event.actorName === 'System');
  // Expired or revoked sessions are recorded by the system; name the person who held the session when known.
  const actorLabel = meta.possessive ? session?.holderName || (event.actorId ? event.actorName : '') : event.actorName || 'Someone';
  const holderUnknown = meta.possessive && !actorLabel;

  let object = null;
  if (meta.object === 'asset') {
    object = inAsset ? <span>this asset</span>
      : !event.targetName ? <span>an asset</span>
      : event.assetId && event.assetAvailable ? <Link className="font-medium text-zinc-100 underline decoration-violet-300/50 underline-offset-[3px] hover:decoration-violet-300" to={`/assets/${event.assetId}`}>{event.targetName}</Link>
      : <span className="font-medium text-zinc-100">{event.targetName}{event.assetId && <span className="ml-1.5 text-xs font-normal text-zinc-500">(no longer in library)</span>}</span>;
  } else if (meta.object === 'member') {
    object = <span className="font-medium text-zinc-100">{details.memberName || 'a former member'}</span>;
  } else if (meta.object === 'target' && event.targetName) {
    object = <span className="font-medium text-zinc-100">{event.targetName}</span>;
  }

  // Changes shown inline when short; larger metadata edits go behind a disclosure.
  let changes = auditChanges(event.before, event.after).filter(change => !implicit.has(change.key));
  const tagChips = event.action === 'asset.tags_changed' && (details.addedTags?.length || details.removedTags?.length);
  if (tagChips) changes = changes.filter(change => change.key !== 'tags');
  if (['member.removed', 'member.joined', 'workspace.created'].includes(event.action)) changes = [];
  const roleChange = event.action === 'member.role_changed';
  if (roleChange) changes = changes.filter(change => change.key !== 'role');
  const inline = changes.length > 0 && changes.length <= 2 && changes.every(change => change.before.length <= 80 && change.after.length <= 80);
  const versionId = details.versionId || details.preservedVersionId;
  const versionEvent = ['asset.snapshot_created', 'asset.version_uploaded', 'asset.version_restored'].includes(event.action);

  const sub = [];
  if (status) {
    const StatusIcon = status.icon;
    sub.push(<span key="status" className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium ${status.className}`}>{StatusIcon && <StatusIcon size={12} aria-hidden="true" />}{status.label}</span>);
  }
  if (aiGroup) sub.push(<Steps key="steps" steps={steps} />);
  if (download) sub.push(<span key="download" className="inline-flex flex-wrap items-center gap-1.5 text-xs">
    {group ? <Steps steps={steps} /> : <span>{download.status}</span>}
    {format && <span className="font-mono text-zinc-500">· {format}</span>}
    <span className="inline-flex text-zinc-500" title="Server transfer status does not confirm the file was saved on the device."><Info size={13} aria-hidden="true" /></span>
    <span className="sr-only">Server transfer status does not confirm the file was saved on the device.</span>
  </span>);
  if (roleChange) sub.push(<Change key="role" change={{ key: 'role', before: roleName(event.before?.role), after: roleName(event.after?.role) }} />);
  if (event.action === 'member.removed' && event.before?.role) sub.push(<span key="was">Was {roleName(event.before.role)}</span>);
  if (event.action === 'member.joined' && event.after?.role) sub.push(<span key="joined">Joined as {roleName(event.after.role)}</span>);
  if (tagChips) {
    (details.addedTags || []).forEach(tag => sub.push(<span key={`+${tag}`} className="rounded bg-emerald-400/10 px-1.5 py-0.5 font-mono text-xs text-emerald-200"><span className="sr-only">Added tag </span>+ {tag}</span>));
    (details.removedTags || []).forEach(tag => sub.push(<span key={`-${tag}`} className="rounded bg-red-400/10 px-1.5 py-0.5 font-mono text-xs text-red-200"><span className="sr-only">Removed tag </span><s>{tag}</s></span>));
  }
  if (inline) changes.forEach(change => sub.push(<Change key={change.key} change={change} showLabel={changes.length > 1 || !['displayName', 'name'].includes(change.key)} />));
  if (details.versionNumber) sub.push(<span key="version" className="font-mono text-xs">Snapshot v{details.versionNumber}</span>);
  if (details.purgeAfter) sub.push(<span key="purge">Recoverable until {shortDate(details.purgeAfter)}</span>);
  if (event.action === 'asset.purge_failed') sub.push(<span key="retry">Retry scheduled</span>);
  if (!group && details.applied === false && event.action !== 'asset.ai_failed') sub.push(<span key="applied">Not applied yet</span>);
  if (details.httpStatus) sub.push(<span key="http" className="font-mono text-xs text-zinc-500">HTTP {details.httpStatus}</span>);

  return <li className="grid grid-cols-[2rem_minmax(0,1fr)_auto] gap-3 rounded-md px-2 py-3 transition hover:bg-white/[0.025]">
    <span className={`grid h-8 w-8 place-items-center rounded-md border ${TONES[tone]}`}><Icon size={15} aria-hidden="true" /></span>
    <div className="min-w-0">
      <p className="break-words text-sm leading-6 text-zinc-400">
        {holderUnknown ? 'An' : <><span className="font-semibold text-zinc-100">{actorLabel}</span>{meta.possessive && <span className="text-zinc-100">’s</span>}</>}
        {!isSystem && !meta.possessive && <>{' '}<span className="rounded bg-zinc-800 px-1.5 py-px align-[1px] font-mono text-[11px] text-zinc-400">{roleName(event.actorRole)}</span></>}
        {' '}{verb}{object && <>{' '}{object}</>}{after && <>{after.startsWith('’') ? '' : ' '}{after}</>}
      </p>
      {sub.length > 0 && <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[13px] text-zinc-400">{sub}</div>}
      {session && <p className="mt-1 text-xs text-zinc-500">{meta.possessive ? `Started ${shortTime(session.start)}` : `Editing session ${timeRange(session.start, session.end)}`}{quietSession && ` · ${minutes(session.start, session.end)}`}</p>}
      {details.reason && <p className="mt-1.5 whitespace-pre-wrap break-words text-[13px] text-zinc-400">Reason: <span className="text-zinc-300">“{details.reason}”</span></p>}
      {changes.length > 0 && !inline && <details className="mt-2">
        <summary className="inline-flex min-h-8 cursor-pointer items-center text-xs text-violet-300 hover:text-violet-200">Show {changes.length} field {changes.length === 1 ? 'change' : 'changes'}</summary>
        <div className="mt-2 max-h-80 overflow-auto rounded border border-white/10">
          <table className="w-full min-w-[22rem] text-left text-xs">
            <thead className="text-zinc-500"><tr><th scope="col" className="px-3 py-2 font-medium">Field</th><th scope="col" className="px-3 py-2 font-medium">Before</th><th scope="col" className="px-3 py-2 font-medium">After</th></tr></thead>
            <tbody>{changes.map(change => <tr key={change.key} className="border-t border-white/[0.06] align-top"><th scope="row" className="px-3 py-2 font-medium text-zinc-300">{fieldLabel(change.key)}</th><td className="whitespace-pre-wrap break-words px-3 py-2 text-zinc-500">{change.before}</td><td className="whitespace-pre-wrap break-words px-3 py-2 text-zinc-200">{change.after}</td></tr>)}</tbody>
          </table>
        </div>
      </details>}
      {versionEvent && event.assetAvailable && (onViewVersions
        ? <button type="button" className="mt-1.5 inline-flex min-h-8 items-center text-xs text-violet-300 hover:text-violet-200" onClick={() => onViewVersions(versionId)}>View file history</button>
        : <Link className="mt-1.5 inline-flex min-h-8 items-center text-xs text-violet-300 hover:text-violet-200" to={`/assets/${event.assetId}?panel=versions${versionId ? `&version=${versionId}` : ''}`}>View file history</Link>)}
    </div>
    <time className="whitespace-nowrap pt-1 font-mono text-xs tabular-nums text-zinc-500" dateTime={latest.occurredAt} title={group ? `${fullTimestamp(group[0].occurredAt)} – ${fullTimestamp(latest.occurredAt)}` : fullTimestamp(latest.occurredAt)}>{shortTime(latest.occurredAt)}</time>
  </li>;
}
