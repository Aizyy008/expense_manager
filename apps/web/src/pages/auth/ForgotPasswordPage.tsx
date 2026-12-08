import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { z } from 'zod';
import { Alert, Button, Field, Input } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { AuthShell } from './AuthShell';

const schema = z.object({ email: z.string().trim().email('Please enter a valid email address') });

export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });
  const onSubmit = handleSubmit(async ({ email }) => {
    await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/accept-invite` });
    setSent(true);
  });
  return (
    <AuthShell title="Reset your password" subtitle="We will email you a link to choose a new password.">
      {sent ? (
        <div className="flex flex-col gap-4">
          <Alert tone="accent" title="Check your inbox">
            If an account exists for that email, a reset link is on its way. If it does not arrive within a few minutes, ask your admin
            for a password link from the Team page.
          </Alert>
          <Link to="/login" className="text-center text-sm font-medium text-accent hover:underline">
            Back to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <Field label="Email" error={formState.errors.email?.message}>
            {(id, d) => <Input id={id} aria-describedby={d} type="email" autoComplete="email" invalid={!!formState.errors.email} {...register('email')} />}
          </Field>
          <Button type="submit" size="lg" loading={formState.isSubmitting} className="w-full">
            Send reset link
          </Button>
          <Link to="/login" className="text-center text-sm font-medium text-accent hover:underline">
            Back to sign in
          </Link>
        </form>
      )}
    </AuthShell>
  );
}
