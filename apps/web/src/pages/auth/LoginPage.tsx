import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { z } from 'zod';
import { Alert, Button, Field, Input } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { AuthShell } from './AuthShell';

const schema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  password: z.string().min(1, 'Please enter your password'),
});

export function LoginPage() {
  const { session } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });
  const from = (location.state as { from?: string } | null)?.from ?? '/';
  if (session) return <Navigate to={from} replace />;

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    const { error: err } = await supabase.auth.signInWithPassword({ email: values.email, password: values.password });
    if (err) {
      setError(/invalid/i.test(err.message) ? 'The email or password is not correct.' : err.message);
      return;
    }
    navigate(from, { replace: true });
  });

  return (
    <AuthShell title="Sign in" subtitle="Manage grants, expenses and receipts in one place.">
      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        {error && <Alert tone="danger" title={error} />}
        <Field label="Email" error={formState.errors.email?.message}>
          {(id, d) => <Input id={id} aria-describedby={d} type="email" autoComplete="email" inputMode="email" invalid={!!formState.errors.email} {...register('email')} />}
        </Field>
        <Field label="Password" error={formState.errors.password?.message}>
          {(id, d) => (
            <div className="relative">
              <Input id={id} aria-describedby={d} type={show ? 'text' : 'password'} autoComplete="current-password" className="pr-12" invalid={!!formState.errors.password} {...register('password')} />
              <button
                type="button"
                onClick={() => setShow((s) => !s)}
                className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-muted hover:text-ink"
                aria-label={show ? 'Hide password' : 'Show password'}
              >
                {show ? <EyeOff className="h-5 w-5" aria-hidden /> : <Eye className="h-5 w-5" aria-hidden />}
              </button>
            </div>
          )}
        </Field>
        <Button type="submit" size="lg" loading={formState.isSubmitting} className="mt-2 w-full">
          Sign in
        </Button>
        <Link to="/forgot-password" className="text-center text-sm font-medium text-accent hover:underline">
          Forgot your password?
        </Link>
      </form>
    </AuthShell>
  );
}
