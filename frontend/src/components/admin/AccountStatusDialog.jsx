import { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, LoaderCircle, UserCheck, UserX } from 'lucide-react';
import Dialog from '../common/Dialog';
import { getApiError } from '../../services/api';
import { userService } from '../../services/userService';

const REASON_MAX = 500;

// Confirms activating or deactivating an account. Before a deactivation it lists the workspaces that would be left with no
// Owner who can sign in; continuing then needs a reason. The reason is kept in the platform account history only.
export default function AccountStatusDialog({ user, onClose, onDone }) {
  const id = useId();
  const deactivating = user.isActive !== false;
  const [impact, setImpact] = useState({ loading: deactivating, workspaces: [], error: '' });
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    if (deactivating) {
      userService.deactivationImpact(user.id)
        .then(data => { if (mounted.current) setImpact({ loading: false, workspaces: Array.isArray(data?.workspaces) ? data.workspaces : [], error: '' }); })
        .catch(failure => { if (mounted.current) setImpact({ loading: false, workspaces: [], error: getApiError(failure, 'Affected workspaces could not be checked.') }); });
    }
    return () => { mounted.current = false; };
  }, [deactivating, user.id]);

  const affected = impact.workspaces;
  const reasonRequired = affected.length > 0;
  const trimmed = reason.trim();
  const blocked = busy || impact.loading || (reasonRequired && !trimmed);

  const submit = async () => {
    if (blocked) return;
    setBusy(true);
    setError('');
    const status = deactivating ? 'inactive' : 'active';
    try {
      const result = trimmed ? await userService.setStatus(user.id, status, trimmed) : await userService.setStatus(user.id, status);
      if (mounted.current) onDone(result.user);
    } catch (failure) {
      if (!mounted.current) return;
      // The server checks the Owners again when confirming; show its up-to-date list if it changed since the dialog opened.
      const workspaces = failure.response?.data?.workspaces;
      if (Array.isArray(workspaces)) setImpact({ loading: false, workspaces, error: '' });
      setError(getApiError(failure, 'The account status could not be changed.'));
      setBusy(false);
    }
  };

  const confirmLabel = deactivating ? (reasonRequired ? 'Deactivate anyway' : 'Deactivate account') : 'Activate account';
  return <Dialog open title={deactivating ? 'Deactivate account?' : 'Activate account?'} description={deactivating ? 'This account’s active sessions will be blocked. Its records will be preserved.' : 'This account will be able to sign in and use its assigned access again.'} busy={busy} onClose={onClose}
    footer={<><button type="button" className="secondary-button" data-autofocus disabled={busy} onClick={onClose}>Cancel</button><button type="button" className={deactivating ? 'danger-button' : 'success-button'} disabled={blocked} onClick={submit}>{busy ? <LoaderCircle size={16} className="animate-spin" /> : deactivating ? <UserX size={16} /> : <UserCheck size={16} />}{busy ? 'Working…' : confirmLabel}</button></>}>
    <div className="rounded border border-white/10 bg-black/20 p-4 text-sm leading-6 [overflow-wrap:anywhere]">{user.username} · {user.email}</div>
    {impact.loading && <p className="mt-4 flex items-center gap-2 text-sm text-zinc-400" role="status"><LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> Checking workspaces this account owns…</p>}
    {impact.error && <p className="mt-4 text-sm text-amber-200" role="status">{impact.error} The server checks again when you confirm.</p>}
    {reasonRequired && <section className="mt-4 rounded border border-amber-400/20 bg-amber-400/[0.07] p-4" aria-labelledby={`${id}-impact`}>
      <h3 id={`${id}-impact`} className="flex items-center gap-2 text-sm font-semibold text-amber-200"><AlertTriangle size={15} aria-hidden="true" /> {affected.length === 1 ? '1 workspace' : `${affected.length} workspaces`} will have no active Owner</h3>
      <ul className="mt-3 space-y-1.5 text-sm text-zinc-300">{affected.map(workspace => <li key={workspace.id} className="flex justify-between gap-3"><span className="[overflow-wrap:anywhere]">{workspace.name}</span><span className="shrink-0 font-mono text-xs text-zinc-400">{workspace.memberCount} {workspace.memberCount === 1 ? 'member' : 'members'}</span></li>)}</ul>
      <p className="mt-3 text-xs leading-5 text-zinc-400">Members keep their access, but nobody will be able to change roles, invite codes or the workspace name. For a planned handover, ask {user.username} to promote a successor on the Team page first.</p>
    </section>}
    {!impact.loading && <div className="mt-4">
      <label htmlFor={`${id}-reason`} className="text-sm text-zinc-300">{reasonRequired ? 'Reason' : 'Reason (optional)'}</label>
      <textarea id={`${id}-reason`} className="input mt-2 min-h-20 w-full py-2" value={reason} maxLength={REASON_MAX} onChange={event => setReason(event.target.value)} required={reasonRequired} aria-describedby={`${id}-reason-note`} disabled={busy} />
      <p id={`${id}-reason-note`} className="mt-1 text-xs text-zinc-400">Kept in the platform account history. Workspace members do not see it.</p>
    </div>}
    {error && <p className="mt-4 text-sm text-red-200" role="alert">{error}</p>}
  </Dialog>;
}
