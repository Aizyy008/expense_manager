import {
  ArrowLeftRight,
  Bell,
  ClipboardCheck,
  FileBarChart,
  History,
  Home,
  LogOut,
  Menu,
  Plus,
  Settings,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, type ReactNode } from 'react';
import { toast } from 'sonner';
import { NavLink, Outlet, useLocation } from 'react-router';
import { useNotifications } from '@/hooks/queries';
import { useAuth } from '@/lib/auth';
import { invalidateFinancial } from '@/lib/invalidate';
import { startQueue } from '@/lib/offline-queue';
import { GrantSwitcher } from './GrantSwitcher';
import { Logo } from './Logo';
import { Avatar, ButtonLink, cn } from './ui';
import { UsageBanner } from './UsageBanner';

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  show?: boolean;
  end?: boolean;
}

function SideLink({ item }: { item: NavItem }) {
  return (
    <NavLink
      to={item.to}
      end={item.end}
      className={({ isActive }) =>
        cn(
          'flex h-11 items-center gap-3 rounded-control px-3 text-[15px] font-medium transition-colors',
          isActive ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-page hover:text-ink',
        )
      }
    >
      {item.icon}
      {item.label}
    </NavLink>
  );
}

function NotificationBell() {
  const notes = useNotifications();
  const unread = notes.data?.unread ?? 0;
  return (
    <NavLink
      to="/notifications"
      className={({ isActive }) =>
        cn(
          'relative flex h-11 w-11 shrink-0 items-center justify-center rounded-control transition-colors',
          isActive ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-card hover:text-ink',
        )
      }
      aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
    >
      <Bell className="h-5 w-5" aria-hidden />
      {unread > 0 && (
        <span className="num absolute top-1.5 right-1.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold text-on-accent">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </NavLink>
  );
}

function BottomLink({ to, label, icon, end }: { to: string; label: string; icon: ReactNode; end?: boolean }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn('flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium', isActive ? 'text-accent' : 'text-muted')
      }
    >
      {icon}
      {label}
    </NavLink>
  );
}

export function AppLayout() {
  const { me, can, isOwner, signOut } = useAuth();
  const location = useLocation();
  const qc = useQueryClient();
  const userId = me?.id;
  useEffect(() => {
    if (!userId) return;
    return startQueue(userId, (e) => {
      toast.success(`${e.title} uploaded`);
      invalidateFinancial(qc);
    });
  }, [userId, qc]);
  const onAddPage = location.pathname.startsWith('/expenses/new');
  const icon = 'h-5 w-5';
  const primary: NavItem[] = [
    { to: '/', label: 'Home', icon: <Home className={icon} aria-hidden />, end: true },
    { to: '/grants', label: 'Grants', icon: <Wallet className={icon} aria-hidden /> },
    { to: '/transactions', label: 'Transactions', icon: <ArrowLeftRight className={icon} aria-hidden /> },
    { to: '/approvals', label: 'Approvals', icon: <ClipboardCheck className={icon} aria-hidden />, show: can('expense.approve') },
    { to: '/reports', label: 'Reports', icon: <FileBarChart className={icon} aria-hidden />, show: can('report.export') },
  ];
  const secondary: NavItem[] = [
    { to: '/activity', label: 'Activity', icon: <History className={icon} aria-hidden />, show: can('activity.view') },
    { to: '/team', label: 'Team', icon: <Users className={icon} aria-hidden /> },
    { to: '/roles', label: 'Roles and permissions', icon: <ShieldCheck className={icon} aria-hidden />, show: isOwner },
    { to: '/settings', label: 'Settings', icon: <Settings className={icon} aria-hidden /> },
  ];

  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-card focus:px-3 focus:py-2">
        Skip to content
      </a>
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r border-line bg-card lg:flex">
        <div className="flex h-16 items-center px-5">
          <Logo />
        </div>
        {can('expense.create') && (
          <div className="px-4 pb-3">
            <ButtonLink to="/expenses/new" className="w-full" icon={<Plus className="h-5 w-5" aria-hidden />}>
              Add expense
            </ButtonLink>
          </div>
        )}
        <nav className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 pb-4" aria-label="Main">
          {primary.filter((i) => i.show !== false).map((i) => (
            <SideLink key={i.to} item={i} />
          ))}
          <div className="my-3 border-t border-line" />
          {secondary.filter((i) => i.show !== false).map((i) => (
            <SideLink key={i.to} item={i} />
          ))}
        </nav>
        <div className="border-t border-line p-3">
          <div className="flex items-center gap-3 rounded-control p-2">
            <NavLink to="/profile" className="flex min-w-0 flex-1 items-center gap-3 rounded-control hover:bg-page">
              <Avatar name={me?.name ?? ''} />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-ink">{me?.name}</span>
                <span className="block truncate text-xs text-muted">{me?.role.name} · {me?.organization.name}</span>
              </span>
            </NavLink>
            <button
              type="button"
              onClick={() => void signOut()}
              className="flex h-11 w-11 items-center justify-center rounded-control text-muted hover:bg-page hover:text-ink"
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut className="h-5 w-5" aria-hidden />
            </button>
          </div>
        </div>
      </aside>

      <div className="lg:pl-64">
        <header className="sticky top-0 z-30 border-b border-line bg-page/95 backdrop-blur">
          <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:px-6">
            <div className="lg:hidden">
              <Logo withText={false} />
            </div>
            <GrantSwitcher className="w-full max-w-xs flex-1 sm:flex-none" />
            <div className="ml-auto flex items-center gap-2">
              {can('expense.create') && !onAddPage && (
                <span className="hidden sm:flex lg:hidden">
                  <ButtonLink to="/expenses/new" icon={<Plus className="h-5 w-5" aria-hidden />}>
                    Add expense
                  </ButtonLink>
                </span>
              )}
              <NotificationBell />
            </div>
          </div>
        </header>
        <main id="main" className="mx-auto min-w-0 max-w-6xl px-4 pt-4 pb-28 sm:px-6 sm:pt-6 lg:pb-12">
          <UsageBanner />
          <Outlet />
        </main>
      </div>

      <nav
        className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-line bg-card lg:hidden"
        aria-label="Main"
      >
        <div className="mx-auto flex max-w-lg items-end px-2">
          <BottomLink to="/" end label="Home" icon={<Home className={icon} aria-hidden />} />
          <BottomLink to="/grants" label="Grants" icon={<Wallet className={icon} aria-hidden />} />
          <div className="flex flex-1 justify-center">
            {can('expense.create') ? (
              <NavLink
                to="/expenses/new"
                aria-label="Add expense"
                className="-mt-5 flex h-14 w-14 items-center justify-center rounded-full bg-accent text-on-accent shadow-lg shadow-accent/30 ring-4 ring-card"
              >
                <Plus className="h-7 w-7" aria-hidden />
              </NavLink>
            ) : (
              <BottomLink to="/transactions" label="Activity" icon={<ArrowLeftRight className={icon} aria-hidden />} />
            )}
          </div>
          {can('report.export') ? (
            <BottomLink to="/reports" label="Reports" icon={<FileBarChart className={icon} aria-hidden />} />
          ) : (
            <BottomLink to="/transactions" label="History" icon={<ArrowLeftRight className={icon} aria-hidden />} />
          )}
          <BottomLink to="/menu" label="Menu" icon={<Menu className={icon} aria-hidden />} />
        </div>
      </nav>
    </div>
  );
}
