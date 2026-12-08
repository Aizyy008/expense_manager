import { ShieldAlert } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { AppLayout } from '@/components/AppLayout';
import { Logo } from '@/components/Logo';
import { Button, ButtonLink, Card, EmptyState, ErrorState, LoadingBlock } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { AcceptInvitePage } from '@/pages/auth/AcceptInvitePage';
import { ForgotPasswordPage } from '@/pages/auth/ForgotPasswordPage';
import { LoginPage } from '@/pages/auth/LoginPage';
import { DashboardPage } from '@/pages/DashboardPage';

const lazyPage = <K extends string>(loader: () => Promise<Record<K, React.ComponentType>>, name: K) =>
  lazy(() => loader().then((m) => ({ default: m[name] })));

const GrantsPage = lazyPage(() => import('@/pages/GrantsPage'), 'GrantsPage');
const GrantFormPage = lazyPage(() => import('@/pages/GrantFormPage'), 'GrantFormPage');
const GrantDetailPage = lazyPage(() => import('@/pages/GrantDetailPage'), 'GrantDetailPage');
const ExpenseNewPage = lazyPage(() => import('@/pages/ExpenseNewPage'), 'ExpenseNewPage');
const ExpenseDetailPage = lazyPage(() => import('@/pages/ExpenseDetailPage'), 'ExpenseDetailPage');
const FundingNewPage = lazyPage(() => import('@/pages/FundingNewPage'), 'FundingNewPage');
const TransferNewPage = lazyPage(() => import('@/pages/TransferNewPage'), 'TransferNewPage');
const TransferDetailPage = lazyPage(() => import('@/pages/TransferDetailPage'), 'TransferDetailPage');
const TransactionsPage = lazyPage(() => import('@/pages/TransactionsPage'), 'TransactionsPage');
const ReportsPage = lazyPage(() => import('@/pages/ReportsPage'), 'ReportsPage');
const ActivityPage = lazyPage(() => import('@/pages/ActivityPage'), 'ActivityPage');
const TeamPage = lazyPage(() => import('@/pages/TeamPage'), 'TeamPage');
const RolesPage = lazyPage(() => import('@/pages/RolesPage'), 'RolesPage');
const SettingsPage = lazyPage(() => import('@/pages/SettingsPage'), 'SettingsPage');
const ProfilePage = lazyPage(() => import('@/pages/ProfilePage'), 'ProfilePage');
const MenuPage = lazyPage(() => import('@/pages/MenuPage'), 'MenuPage');
const ApprovalsPage = lazyPage(() => import('@/pages/ApprovalsPage'), 'ApprovalsPage');
const NotificationsPage = lazyPage(() => import('@/pages/NotificationsPage'), 'NotificationsPage');

function FullScreen({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4">
      <Logo />
      <div className="w-full max-w-md">{children}</div>
    </div>
  );
}

function Protected() {
  const { session, ready, me, meError, meLoading, signOut } = useAuth();
  const location = useLocation();
  if (!ready) return <FullScreen><LoadingBlock rows={2} /></FullScreen>;
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  if (meError instanceof ApiError && meError.status === 403) {
    return (
      <FullScreen>
        <Card>
          <EmptyState icon={<ShieldAlert className="h-5 w-5" aria-hidden />} title="No access" body={meError.message} action={<Button variant="outline" onClick={() => void signOut()}>Sign out</Button>} />
        </Card>
      </FullScreen>
    );
  }
  if (meError) return <FullScreen><Card><ErrorState error={meError} onRetry={() => window.location.reload()} /></Card></FullScreen>;
  if (meLoading || !me) return <FullScreen><LoadingBlock rows={2} /></FullScreen>;
  return <AppLayout />;
}

function NotFound() {
  return (
    <Card>
      <EmptyState title="Page not found" body="The page you opened does not exist or was moved." action={<ButtonLink to="/">Go home</ButtonLink>} />
    </Card>
  );
}

const fallback = (
  <Card>
    <LoadingBlock rows={4} />
  </Card>
);

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/accept-invite" element={<AcceptInvitePage />} />
      <Route element={<Protected />}>
        <Route index element={<DashboardPage />} />
        {[
          ['grants', <GrantsPage />],
          ['grants/new', <GrantFormPage />],
          ['grants/:id', <GrantDetailPage />],
          ['grants/:id/edit', <GrantFormPage key="edit" />],
          ['expenses/new', <ExpenseNewPage />],
          ['expenses/:id', <ExpenseDetailPage />],
          ['funding/new', <FundingNewPage />],
          ['transfers/new', <TransferNewPage />],
          ['transfers/:id', <TransferDetailPage />],
          ['transactions', <TransactionsPage />],
          ['reports', <ReportsPage />],
          ['activity', <ActivityPage />],
          ['team', <TeamPage />],
          ['roles', <RolesPage />],
          ['settings', <SettingsPage />],
          ['profile', <ProfilePage />],
          ['menu', <MenuPage />],
          ['approvals', <ApprovalsPage />],
          ['notifications', <NotificationsPage />],
        ].map(([path, el]) => (
          <Route key={path as string} path={path as string} element={<Suspense fallback={fallback}>{el}</Suspense>} />
        ))}
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
