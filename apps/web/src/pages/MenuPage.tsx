import { ArrowLeftRight, Bell, ChevronRight, ClipboardCheck, FileBarChart, History, LogOut, Settings, ShieldCheck, User, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Avatar, Card } from '@/components/ui';
import { useAuth } from '@/lib/auth';

function Item({ to, icon, label }: { to: string; icon: ReactNode; label: string }) {
  return (
    <li>
      <Link to={to} className="flex min-h-14 items-center gap-3 px-4 hover:bg-page">
        <span className="text-muted">{icon}</span>
        <span className="flex-1 font-medium">{label}</span>
        <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
      </Link>
    </li>
  );
}

export function MenuPage() {
  const { me, can, isOwner, signOut } = useAuth();
  const i = 'h-5 w-5';
  return (
    <div className="mx-auto flex max-w-lg flex-col gap-4">
      <Card className="flex items-center gap-3 p-4">
        <Avatar name={me?.name ?? ''} className="h-12 w-12" />
        <div className="min-w-0">
          <p className="truncate font-semibold">{me?.name}</p>
          <p className="truncate text-sm text-muted">{me?.role.name} · {me?.organization.name}</p>
        </div>
      </Card>
      <Card>
        <ul className="divide-y divide-line">
          <Item to="/notifications" icon={<Bell className={i} aria-hidden />} label="Notifications" />
          {can('expense.approve') && <Item to="/approvals" icon={<ClipboardCheck className={i} aria-hidden />} label="Approvals" />}
          <Item to="/transactions" icon={<ArrowLeftRight className={i} aria-hidden />} label="Transactions" />
          {can('report.export') && <Item to="/reports" icon={<FileBarChart className={i} aria-hidden />} label="Reports" />}
          {can('activity.view') && <Item to="/activity" icon={<History className={i} aria-hidden />} label="Activity history" />}
          <Item to="/team" icon={<Users className={i} aria-hidden />} label="Team" />
          {isOwner && <Item to="/roles" icon={<ShieldCheck className={i} aria-hidden />} label="Roles and permissions" />}
          <Item to="/settings" icon={<Settings className={i} aria-hidden />} label="Settings" />
          <Item to="/profile" icon={<User className={i} aria-hidden />} label="Your profile" />
        </ul>
      </Card>
      <Card>
        <button type="button" onClick={() => void signOut()} className="flex min-h-14 w-full items-center gap-3 px-4 text-danger hover:bg-page">
          <LogOut className={i} aria-hidden />
          <span className="font-medium">Sign out</span>
        </button>
      </Card>
    </div>
  );
}
