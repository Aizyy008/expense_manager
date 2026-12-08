import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { z } from 'zod';
import { Alert, Button, Field, Input, LoadingBlock } from '@/components/ui';
import { api } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import { AuthShell } from './AuthShell';

const schema = z
  .object({
    password: z
      .string()
      .min(10, 'Use at least 10 characters')
      .regex(/[A-Za-z]/, 'Include at least one letter')
      .regex(/\d/, 'Include at least one number'),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { message: 'The passwords do not match', path: ['confirm'] });

export function AcceptInvitePage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [state, setState] = useState<'verifying' | 'ready' | 'invalid'>('verifying');
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const tokenHash = params.get('token_hash');
    const type = params.get('type') === 'invite' ? 'invite' : 'recovery';
    const code = params.get('code');
    (async () => {
      if (tokenHash) {
        const { error: err } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
        setState(err ? 'invalid' : 'ready');
        window.history.replaceState(null, '', '/accept-invite');
        return;
      }
      if (code) {
        const { error: err } = await supabase.auth.exchangeCodeForSession(code);
        setState(err ? 'invalid' : 'ready');
        window.history.replaceState(null, '', '/accept-invite');
        return;
      }
      const { data } = await supabase.auth.getSession();
      setState(data.session ? 'ready' : 'invalid');
    })();
  }, [params]);

  const onSubmit = handleSubmit(async ({ password }) => {
    setError(null);
    const { error: err } = await supabase.auth.updateUser({ password });
    if (err) {
      setError(err.message);
      return;
    }
    await api.post('/me/accept-invitation').catch(() => undefined);
    navigate('/', { replace: true });
  });

  if (state === 'verifying') {
    return (
      <AuthShell title="Checking your link">
        <LoadingBlock rows={2} />
      </AuthShell>
    );
  }
  if (state === 'invalid') {
    return (
      <AuthShell title="This link has expired">
        <Alert tone="warn" title="The link is invalid or was already used">
          Ask your admin to create a new link for you from the Team page.
        </Alert>
        <Link to="/login" className="mt-4 block text-center text-sm font-medium text-accent hover:underline">
          Go to sign in
        </Link>
      </AuthShell>
    );
  }
  return (
    <AuthShell title="Choose your password" subtitle="You will use this with your email to sign in.">
      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        {error && <Alert tone="danger" title={error} />}
        <Field label="New password" error={formState.errors.password?.message} hint="At least 10 characters with a letter and a number">
          {(id, d) => <Input id={id} aria-describedby={d} type="password" autoComplete="new-password" invalid={!!formState.errors.password} {...register('password')} />}
        </Field>
        <Field label="Confirm password" error={formState.errors.confirm?.message}>
          {(id, d) => <Input id={id} aria-describedby={d} type="password" autoComplete="new-password" invalid={!!formState.errors.confirm} {...register('confirm')} />}
        </Field>
        <Button type="submit" size="lg" loading={formState.isSubmitting} className="w-full">
          Save password and continue
        </Button>
      </form>
    </AuthShell>
  );
}
