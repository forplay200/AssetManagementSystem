import { useEffect, useState } from 'react';
import { Activity, Building2, FolderOpen, LayoutDashboard, LogOut, Menu, Search, Upload, UserRound, UsersRound, Trash2, History } from 'lucide-react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { accountRoleLabel, isSystemAdministrator, workspaceRoleLabel } from '../../auth/roles';
import { usePermissions } from '../../hooks/usePermissions';
import BrandMark from '../common/BrandMark';
import SystemStatus from '../common/SystemStatus';
import WorkspaceSwitcher from './WorkspaceSwitcher';
import Dialog from '../common/Dialog';
import { useLeaveGuard } from '../../context/UnsavedChangesContext';
import NotificationMenu from './NotificationMenu';

const navigation = [
  { label: 'Dashboard', to: '/dashboard', icon: LayoutDashboard, permission: 'viewAsset', workspaceOnly: true },
  { label: 'Assets', to: '/assets', icon: FolderOpen, permission: 'viewAsset', workspaceOnly: true },
  { label: 'Search', to: '/search', icon: Search, permission: 'viewAsset', workspaceOnly: true },
  { label: 'Upload', to: '/upload', icon: Upload, permission: 'uploadAsset', workspaceOnly: true },
  { label: 'Team', to: '/team', icon: UsersRound, teamOnly: true, workspaceOnly: true },
  { label: 'Recycle bin', to: '/recycle-bin', icon: Trash2, permission: 'viewAsset', workspaceOnly: true, governanceOnly: true },
  { label: 'Audit log', to: '/audit-log', icon: History, permission: 'viewAsset', workspaceOnly: true, governanceOnly: true },
  { label: 'Workspace setup', to: '/workspace', icon: Building2, workspaceOnly: true },
  { label: 'System users', to: '/admin/users', icon: UsersRound, permission: 'manageUsers', systemOnly: true },
  { label: 'System health', to: '/admin/health', icon: Activity, permission: 'manageUsers', systemOnly: true },
];

function Sidebar({ onNavigate }) {
  const { can } = usePermissions();
  const { user } = useAuth();
  const systemAdministrator = isSystemAdministrator(user);
  return (
    <>
      <div className="border-b border-white/[0.08] px-5 py-[18px]">
        <BrandMark />
      </div>
      {!systemAdministrator && <WorkspaceSwitcher onNavigate={onNavigate} />}
      <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 py-5" aria-label="Main navigation">
        <p className="mb-3 px-3 font-mono text-xs uppercase tracking-[0.16em] text-zinc-400">{systemAdministrator ? 'Platform' : 'Workspace'}</p>
        {navigation.filter((item) => (!item.permission || can(item.permission)) && (!item.governanceOnly || user?.team?.governanceEnabled) && (!item.teamOnly || user?.team) && (!item.systemOnly || systemAdministrator) && (!item.workspaceOnly || !systemAdministrator)).map(({ label, to, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            onClick={onNavigate}
            className={({ isActive }) => `nav-item ${isActive ? 'nav-item-active' : ''}`}
          >
            <Icon size={18} />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
      {systemAdministrator && (
        <div className="border-t border-white/[0.08] p-4">
          <p className="mb-2 font-mono text-xs uppercase tracking-wider text-zinc-400">System status</p>
          <SystemStatus />
        </div>
      )}
    </>
  );
}

export default function AppShell() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [query, setQuery] = useState('');
  const { user, token, logout, refreshTeam } = useAuth();
  const { can } = usePermissions();
  const navigate = useNavigate();
  const requestLeave = useLeaveGuard();
  const systemAdministrator = isSystemAdministrator(user);

  useEffect(() => {
    if (!systemAdministrator && user?.team?.id) refreshTeam();
  }, [systemAdministrator, user?.team?.id, refreshTeam]);

  const submitSearch = (event) => {
    event.preventDefault();
    const value = query.trim();
    navigate(value ? `/search?filename=${encodeURIComponent(value)}` : '/search');
  };

  return (
    <div className="min-h-screen bg-aether-base text-zinc-200">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-white/[0.08] bg-aether-surface md:flex">
        <Sidebar />
      </aside>

      <Dialog open={mobileOpen} title="Navigation" onClose={() => setMobileOpen(false)}><Sidebar onNavigate={() => setMobileOpen(false)} /></Dialog>

      <div className="md:pl-60">
        <header className="sticky top-0 z-20 flex h-[72px] items-center gap-3 border-b border-white/[0.08] bg-aether-base/85 px-4 backdrop-blur-xl sm:px-6 lg:px-8">
          <button className="secondary-button h-9 w-9 p-0 md:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
            <Menu size={18} />
          </button>
          {can('viewAsset') ? <form className="relative max-w-xl flex-1" onSubmit={submitSearch}>
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" size={17} />
            <input
              className="input h-10 w-full pl-10 pr-16"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search assets by name or filename…"
              aria-label="Search assets by name or filename"
            />
            <span className="absolute right-3 top-1/2 hidden -translate-y-1/2 rounded border border-white/10 px-1.5 py-0.5 font-mono text-xs text-zinc-400 sm:block">ENTER</span>
          </form> : <div className="min-w-0 flex-1"><p className="font-display text-sm font-semibold text-zinc-200">{systemAdministrator ? 'Platform administration' : 'Workspace setup'}</p><p className="mt-0.5 font-mono text-xs uppercase tracking-wider text-zinc-400">{systemAdministrator ? 'Account oversight' : 'Workspace onboarding'}</p></div>}
          {user?.team?.governanceEnabled && !systemAdministrator && <NotificationMenu key={`${token}:${user.team.id}`} />}
          <div className="ml-auto flex items-center gap-3 border-l border-white/[0.08] pl-3 sm:pl-5">
            <Link to="/profile" className="grid h-9 w-9 place-items-center rounded bg-violet-500/15 text-aether-primary transition hover:bg-violet-500/25" aria-label="Open profile">
              <UserRound size={18} />
            </Link>
            <Link to="/profile" className="hidden min-w-0 sm:block">
              <p className="max-w-32 truncate text-sm font-medium text-zinc-200">{user?.username || 'User'}</p>
              <p className="font-mono text-xs uppercase text-zinc-400">{user?.teamRole ? workspaceRoleLabel(user.teamRole) : accountRoleLabel(user?.accountRole || user?.role)}</p>
            </Link>
            <button className="icon-action" onClick={() => requestLeave(logout, {
              confirmAction: { title: 'Log out?', description: 'You will need to sign in again to access your account.', confirmLabel: 'Log out', cancelLabel: 'Stay signed in' }
            })} aria-label="Log out" title="Log out">
              <LogOut size={17} />
            </button>
          </div>
        </header>
        <main id="main-content" tabIndex="-1" className="mx-auto min-w-0 max-w-[1440px] px-4 py-6 outline-none sm:px-6 sm:py-8">
          <Outlet key={user?.team?.id || 'personal'} />
        </main>
      </div>
    </div>
  );
}
