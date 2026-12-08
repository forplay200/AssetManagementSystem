import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Eye, EyeOff, Info, LoaderCircle, Pencil, RefreshCw, Search, ShieldCheck, Trash2, UsersRound } from 'lucide-react';
import useConfirmation from '../hooks/useConfirmation';
import RenameDialog from '../components/common/RenameDialog';
import PageHeader from '../components/common/PageHeader';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { getApiError } from '../services/api';
import { teamService } from '../services/teamService';
import { formatDate } from '../utils/formatters';
import { WORKSPACE_ROLES, workspaceRoleLabel } from '../auth/roles';

const roles = Object.values(WORKSPACE_ROLES);
const ROLE_IMPACT = {
  [WORKSPACE_ROLES.OWNER]: 'Everything a Manager can do, on every member’s assets: edit, add versions, and move to the recycle bin (with a reason the uploader is told about). Also manages members, roles, the invite code and the workspace name.',
  [WORKSPACE_ROLES.MANAGER]: 'Uploads assets and can edit, version and delete the ones they uploaded. Can view, download and comment on everyone else’s assets.',
  [WORKSPACE_ROLES.COLLABORATOR]: 'Can view and comment on assets. Cannot download, upload or change them.',
};

export default function TeamPage() {
  const [state, setState] = useState({ loading: true, team: null, error: '', copied: false, savingId: null });
  const { confirm, confirmation } = useConfirmation();
  const { user, token, activateTeam, updateWorkspaceName, applyWorkspaceName, getNameRevision } = useAuth();
  const [renaming, setRenaming] = useState(false);
  const [notice, setNotice] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [copyFailed, setCopyFailed] = useState(false);
  const sequence = useRef(0);
  const identity = useRef(null);
  identity.current = { token, workspaceId: user?.team?.id };
  const workspaceId = user?.team?.id;
  const { can, role } = usePermissions();

  const load = useCallback(async ({ silent = false } = {}) => {
    const request = ++sequence.current;
    const expected = { token, workspaceId, nameRevision: getNameRevision?.() };
    setState((current) => ({ ...current, loading: silent ? current.loading : true, error: '' }));
    try {
      const { team, role: currentRole } = await teamService.current();
      if (request !== sequence.current || identity.current.token !== expected.token || identity.current.workspaceId !== expected.workspaceId) return;
      const namedTeam = applyWorkspaceName ? applyWorkspaceName(team, expected.nameRevision) : team;
      activateTeam({ id: team.id, name: namedTeam.name, governanceEnabled: team.governanceEnabled }, currentRole, expected);
      setState({ loading: false, team: namedTeam, error: '', copied: false, savingId: null });
    } catch (error) {
      if (request !== sequence.current) return;
      setState((current) => ({ ...current, loading: false, savingId: null, error: getApiError(error, 'Team details could not be loaded.') }));
    }
  }, [activateTeam, applyWorkspaceName, getNameRevision, token, workspaceId]);

  useEffect(() => { const counter = sequence; setRenaming(false); setShowCode(false); setQuery(''); setRoleFilter('all'); setCopyFailed(false); load(); return () => { counter.current++; }; }, [load]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!state.copied) return undefined;
    const timer = setTimeout(() => setState((current) => ({ ...current, copied: false })), 2000);
    return () => clearTimeout(timer);
  }, [state.copied]);

  const changeRole = async (member, nextRole) => {
    if (member.role === nextRole || state.savingId) return;
    const impact = ROLE_IMPACT[nextRole] || '';
    const confirmed = await confirm({ title: 'Change workspace role?', details: `${member.username}: ${workspaceRoleLabel(member.role)} → ${workspaceRoleLabel(nextRole)}`, description: `${impact}${member.id === user?.id ? ' This changes your own access.' : ''}`, confirmLabel: 'Change role', danger: false, onConfirm: async () => {
      setState(current => ({ ...current, savingId: member.id }));
      await teamService.updateMemberRole(member.id, nextRole);
    } });
    if (confirmed) await load({ silent: true });
    else setState(current => ({ ...current, savingId: null }));
  };

  const remove = async (member) => {
    if (state.savingId) return;
    const confirmed = await confirm({ title: 'Remove workspace member?', details: `${member.username} · ${state.team.name}`, description: 'This member will lose access to this workspace.', confirmLabel: 'Remove member', onConfirm: async () => {
      setState(current => ({ ...current, savingId: member.id }));
      await teamService.removeMember(member.id);
    } });
    if (confirmed) await load({ silent: true });
    else setState(current => ({ ...current, savingId: null }));
  };

  const copyInvite = async () => {
    try { await navigator.clipboard.writeText(state.team.inviteCode); setCopyFailed(false); setState(current => ({ ...current, copied: true })); }
    catch { setCopyFailed(true); setShowCode(true); setState(current => ({ ...current, copied: false })); }
  };

  const regenerate = async () => {
    if (state.savingId) return;
    await confirm({ title: 'Rotate invitation code?', details: state.team.name, description: 'The old code will stop working immediately. Existing members keep their access.', confirmLabel: 'Rotate code', onConfirm: async () => {
      setState(current => ({ ...current, savingId: 'invite' }));
      const { inviteCode } = await teamService.regenerateInviteCode();
      setState(current => ({ ...current, copied: false, team: { ...current.team, inviteCode } }));
    } });
    setState(current => ({ ...current, savingId: null }));
  };

  if (state.loading) return <div className="grid min-h-[45vh] place-items-center"><LoaderCircle className="animate-spin text-aether-primary" aria-label="Loading team" /></div>;
  if (!state.team) return <section className="panel p-8 text-center"><p className="text-sm text-red-200">{state.error}</p><button className="secondary-button mt-5" onClick={load}><RefreshCw size={15} /> Try again</button></section>;

  // Only Owners who can still sign in count: a workspace must keep one, so the last of them cannot change role.
  const activeOwnerCount = state.team.members.filter((member) => member.role === WORKSPACE_ROLES.OWNER && member.isActive !== false).length;
  const roleSummary = roles.map((item) => [item, state.team.members.filter((member) => member.role === item).length]).filter(([, count]) => count > 0).map(([item, count]) => `${count} ${workspaceRoleLabel(item)}${count === 1 ? '' : 's'}`).join(' · ');
  const search = query.trim().toLowerCase();
  const visibleMembers = state.team.members.filter((member) => (roleFilter === 'all' || member.role === roleFilter) && (!search || `${member.username || ''} ${member.email || ''}`.toLowerCase().includes(search)));
  const clearFilters = () => { setQuery(''); setRoleFilter('all'); };

  return (
    <>
      <PageHeader eyebrow="Team workspace" title={<span className="flex items-start gap-3"><span className="min-w-0">{state.team.name}</span>{role === WORKSPACE_ROLES.OWNER && <button className="icon-action mt-1 shrink-0" aria-label="Rename workspace" onClick={() => setRenaming(true)}><Pencil size={16} /></button>}</span>} description={`${state.team.members.length} member${state.team.members.length === 1 ? '' : 's'}${roleSummary ? ` · ${roleSummary}` : ''}`} />
      <details className="-mt-3 mb-5 max-w-2xl text-sm text-zinc-400">
        <summary className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 text-violet-300 hover:text-violet-200"><Info size={14} aria-hidden="true" />What can each role do?</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {roles.map((item) => <li key={item}><strong className="font-medium text-zinc-200">{workspaceRoleLabel(item)}:</strong> {ROLE_IMPACT[item]}</li>)}
        </ul>
      </details>
      {notice && <p role="status" className="mb-5 text-sm text-emerald-300">{notice}</p>}
      {state.error && <div className="mb-5 rounded border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-200" role="alert">{state.error}</div>}
      {can('manageTeam') && <section className="panel mb-5 overflow-hidden"><CardHeader icon={ShieldCheck} title="Invite members" description="Share this code privately. New members join with read-only Collaborator access." action={<button type="button" className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded px-2.5 text-xs font-medium text-zinc-400 transition hover:bg-red-400/[0.08] hover:text-red-200" onClick={regenerate} disabled={state.savingId === 'invite'}>{state.savingId === 'invite' ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />} Rotate code</button>} /><div className="flex flex-col gap-2 p-5 sm:flex-row"><div className="input flex min-h-10 flex-1 items-center justify-between gap-3 pr-1.5"><code className="truncate font-mono tracking-[0.16em] text-zinc-200" aria-label={showCode ? undefined : 'Invitation code hidden'}>{showCode ? state.team.inviteCode : '•'.repeat((state.team.inviteCode || '').length)}</code><button type="button" className="tag-action" onClick={() => setShowCode((current) => !current)} aria-label={showCode ? 'Hide code' : 'Show code'}>{showCode ? <EyeOff size={15} /> : <Eye size={15} />}</button></div><button className="secondary-button" onClick={copyInvite}>{state.copied ? <Check size={15} /> : <Copy size={15} />}{state.copied ? 'Copied' : 'Copy code'}</button></div>{copyFailed && <p role="alert" className="-mt-2 px-5 pb-5 text-xs text-red-200">The code could not be copied. It is shown above — select it and copy it manually.</p>}</section>}
      <section className="panel overflow-hidden">
        <CardHeader icon={UsersRound} title="Workspace members" description="Roles apply to this team only." />
        <div className="flex flex-col gap-2 border-b border-white/[0.08] px-5 py-3 sm:flex-row sm:items-center">
          <label className="relative flex-1"><span className="sr-only">Search members</span><Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" /><input type="search" className="input h-9 w-full pl-9" placeholder="Search by name or email" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
          <div className="flex items-center gap-2"><select className="input h-9 flex-1 sm:w-48 sm:flex-none" aria-label="Filter by role" value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)}><option value="all">All roles</option>{roles.map((item) => <option key={item} value={item}>{workspaceRoleLabel(item)}</option>)}</select></div>
        </div>
        <div className="md:overflow-x-auto">
          <table className="block w-full text-left md:table md:min-w-[720px]">
            <thead className="hidden md:table-header-group"><tr className="border-b border-white/[0.08] font-mono text-xs uppercase tracking-wider text-zinc-400"><th className="px-5 py-3 font-medium">Member</th><th className="px-5 py-3 font-medium">Team role</th><th className="px-5 py-3 font-medium">Joined</th><th className="px-5 py-3 text-right font-medium">Actions</th></tr></thead>
            <tbody className="block divide-y divide-white/[0.06] md:table-row-group">
              {visibleMembers.map((member) => {
                const lastOwner = member.role === WORKSPACE_ROLES.OWNER && member.isActive !== false && activeOwnerCount <= 1;
                return (
                  <tr key={member.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 p-4 hover:bg-white/[0.02] md:table-row md:p-0">
                    <td className="col-start-1 row-start-1 min-w-0 md:px-5 md:py-4"><div className="flex items-center gap-3"><span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-violet-400/20 bg-violet-400/10 font-mono text-xs font-semibold uppercase text-violet-300">{(member.username || '?').slice(0, 2)}</span><div className="min-w-0"><p className="text-sm font-medium text-zinc-200">{member.username}{member.id === user?.id && <span className="ml-2 status-chip">You</span>}{member.isActive === false && <span className="ml-2 status-chip text-red-300">Inactive</span>}</p><p className="mt-1 truncate text-xs text-zinc-400">{member.email}</p></div></div></td>
                    <td className="col-span-2 row-start-2 md:px-5 md:py-4">{can('manageTeam') && !lastOwner ? <select className="input h-9 w-full md:w-52" aria-label={`Role for ${member.username}`} value={member.role} disabled={state.savingId === member.id} onChange={(event) => changeRole(member, event.target.value)}>{roles.map((item) => <option key={item} value={item}>{workspaceRoleLabel(item)}</option>)}</select> : <div><RoleBadge role={member.role} />{can('manageTeam') && lastOwner && <p className="mt-1.5 text-xs text-zinc-500">Assign another owner before changing this role.</p>}</div>}</td>
                    <td className="col-span-2 row-start-3 whitespace-nowrap font-mono text-xs uppercase text-zinc-400 md:px-5 md:py-4"><span className="md:hidden">Joined </span>{formatDate(member.joinedAt)}</td>
                    <td className="col-start-2 row-start-1 text-right md:px-5 md:py-4">{can('manageTeam') && member.id !== user?.id && <button className="icon-action ml-auto hover:text-red-300" disabled={state.savingId === member.id} onClick={() => remove(member)} aria-label={`Remove ${member.username}`}>{state.savingId === member.id ? <LoaderCircle size={14} className="animate-spin" /> : <Trash2 size={14} />}</button>}</td>
                  </tr>
                );
              })}
              {visibleMembers.length === 0 && <tr className="block md:table-row"><td colSpan={4} className="block px-5 py-10 text-center text-sm text-zinc-400 md:table-cell">No members match these filters. <button type="button" className="font-medium text-violet-300 hover:text-violet-200" onClick={clearFilters}>Clear filters</button></td></tr>}
            </tbody>
          </table>
        </div>
      </section>
      {renaming && <RenameDialog title="Rename workspace" initialName={state.team.name} minLength={2} maxLength={100} onClose={() => setRenaming(false)} onSave={async name => {
        const expected = identity.current;
        const { team } = await teamService.rename(name);
        updateWorkspaceName(team, expected.token);
        if (identity.current.token !== expected.token || identity.current.workspaceId !== expected.workspaceId) return;
        setState(current => ({ ...current, team: { ...current.team, name: team.name } }));
        setNotice('Workspace name saved.');
      }} />}
      {confirmation}
    </>
  );
}

function RoleBadge({ role }) {
  const styles = { [WORKSPACE_ROLES.OWNER]: 'border-violet-400/20 bg-violet-400/10 text-violet-300', [WORKSPACE_ROLES.MANAGER]: 'border-blue-400/20 bg-blue-400/10 text-blue-300', [WORKSPACE_ROLES.COLLABORATOR]: 'border-zinc-400/15 bg-zinc-400/[0.06] text-zinc-400' };
  return <span className={`inline-flex rounded-full border px-2.5 py-1 font-mono text-xs uppercase tracking-wide ${styles[role] || ''}`}>{workspaceRoleLabel(role)}</span>;
}

function CardHeader({ icon: Icon, title, description, action }) {
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-white/[0.08] p-5"><Icon size={17} className="shrink-0 text-aether-primary" aria-hidden="true" /><div className="min-w-0 flex-1 basis-56"><h2 className="font-display text-sm font-semibold text-zinc-100">{title}</h2><p className="mt-1 text-xs text-zinc-400">{description}</p></div>{action && <div className="pl-[19px] sm:pl-0">{action}</div>}</div>;
}
