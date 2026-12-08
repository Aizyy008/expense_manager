import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Avatar, Badge, Button, Card, CardHeader, Field, Input, PageHeader, Segmented, Toggle } from '@/components/ui';
import { setTheme, useTheme, type ThemeMode } from '@/lib/theme';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';

export function ProfilePage() {
  const { me, signOut } = useAuth();
  const theme = useTheme();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [pw, setPw] = useState({ password: '', confirm: '' });
  const [pwError, setPwError] = useState<string | null>(null);
  useEffect(() => {
    if (me) setName(me.name);
  }, [me]);
  const saveName = useMutation({
    mutationFn: () => api.patch('/me', { name }),
    onSuccess: () => {
      toast.success('Name updated');
      void qc.invalidateQueries({ queryKey: ['me'] });
      void qc.invalidateQueries({ queryKey: ['team'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const savePw = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.auth.updateUser({ password: pw.password });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success('Password changed');
      setPw({ password: '', confirm: '' });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const emailPref = useMutation({
    mutationFn: (emailNotifications: boolean) => api.put<{ emailNotifications: boolean }>('/me/email-preferences', { emailNotifications }),
    onSuccess: (d) => {
      toast.success(d.emailNotifications ? 'Email updates switched on' : 'Email updates switched off');
      void qc.invalidateQueries({ queryKey: ['me'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const submitPw = () => {
    if (pw.password.length < 10 || !/[A-Za-z]/.test(pw.password) || !/\d/.test(pw.password)) return setPwError('Use at least 10 characters with a letter and a number');
    if (pw.password !== pw.confirm) return setPwError('The passwords do not match');
    setPwError(null);
    savePw.mutate();
  };
  if (!me) return null;
  return (
    <div className="w-full">
      <PageHeader title="Your profile" />
      <div className="grid gap-4 lg:grid-cols-2 lg:gap-6 [&>*]:min-w-0">
        <Card className="flex items-center gap-4 p-5 lg:col-span-2">
          <Avatar name={me.name} className="h-14 w-14 text-lg" />
          <div className="min-w-0">
            <p className="truncate text-lg font-semibold">{me.name}</p>
            <p className="truncate text-sm text-muted">{me.email}</p>
            <div className="mt-1 flex gap-2"><Badge tone="accent">{me.role.name}</Badge><Badge>{me.organization.name}</Badge></div>
          </div>
        </Card>
        <Card>
          <CardHeader title="Name" />
          <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end sm:p-5">
            <Field label="Full name" className="flex-1">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
            <Button onClick={() => saveName.mutate()} loading={saveName.isPending} disabled={name.trim().length < 2 || name === me.name}>Save</Button>
          </div>
        </Card>
        <Card>
          <CardHeader title="Appearance" subtitle="Saved on this device" />
          <div className="p-4 sm:p-5">
            <Segmented<ThemeMode>
              label="Theme"
              value={theme.mode}
              onChange={setTheme}
              options={[
                { value: 'system', label: 'Match device' },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]}
            />
          </div>
        </Card>
        <Card>
          <CardHeader title="Email updates" subtitle={`Sent to ${me.email}`} />
          <div className="px-4 pb-3 sm:px-5">
            <Toggle
              label="Email me about approvals, budgets and due payments"
              description="Updates are grouped into one email every few minutes."
              checked={emailPref.isPending ? Boolean(emailPref.variables) : me.emailNotifications}
              onChange={(v) => emailPref.mutate(v)}
              disabled={emailPref.isPending}
            />
          </div>
        </Card>
        <Card>
          <CardHeader title="Change password" />
          <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
            <Field label="New password" error={pwError ?? undefined}>{(id, d) => <Input id={id} aria-describedby={d} type="password" autoComplete="new-password" value={pw.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} />}</Field>
            <Field label="Confirm password">{(id) => <Input id={id} type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />}</Field>
            <div className="sm:col-span-2 flex justify-end"><Button onClick={submitPw} loading={savePw.isPending} disabled={!pw.password}>Change password</Button></div>
          </div>
        </Card>
        <div className="lg:hidden">
          <Button variant="outline" className="w-full text-danger" onClick={() => void signOut()}>Sign out</Button>
        </div>
      </div>
    </div>
  );
}
