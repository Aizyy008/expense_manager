import { Check, Copy, Mail, MessageCircle } from 'lucide-react';
import { useState } from 'react';
import { Alert, Button } from '@/components/ui';

export interface EmailOutcome {
  status: 'sent' | 'failed' | 'skipped';
  reason?: string;
}

export function ShareLink({ link, email, name, kind, emailed }: { link: string; email: string; name: string; kind: 'invite' | 'reset'; emailed?: EmailOutcome }) {
  const [copied, setCopied] = useState(false);
  const text =
    kind === 'invite'
      ? `Hi ${name}, you have been invited to Grantly. Open this link to choose your password: ${link}`
      : `Hi ${name}, use this link to set a new Grantly password: ${link}`;
  const copy = async () => {
    await navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="flex flex-col gap-3">
      {emailed?.status === 'sent' ? (
        <Alert tone="accent" title={`Email sent to ${email}`}>
          {name} can open the link in that email. If it does not arrive, share the link below instead. It works once and expires in 24 hours.
        </Alert>
      ) : (
        <Alert tone="warn" title={emailed?.status === 'failed' ? 'The email could not be sent' : 'Share this private link'}>
          {emailed?.status === 'failed' ? `Please send this link to ${name} yourself.` : `Send it only to ${name}.`} It works once and expires in 24 hours.
        </Alert>
      )}
      <div className="rounded-control border border-line bg-page p-3 font-mono text-xs break-all text-ink select-all">{link}</div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Button variant="outline" onClick={() => void copy()} icon={copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}>
          {copied ? 'Copied' : 'Copy link'}
        </Button>
        <a
          href={`mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(kind === 'invite' ? 'Your Grantly invitation' : 'Reset your Grantly password')}&body=${encodeURIComponent(text)}`}
          className="inline-flex h-11 items-center justify-center gap-2 rounded-control border border-line bg-card px-4 text-[15px] font-medium hover:bg-page"
        >
          <Mail className="h-4 w-4" aria-hidden /> Email
        </a>
        <a
          href={`https://wa.me/?text=${encodeURIComponent(text)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-11 items-center justify-center gap-2 rounded-control border border-line bg-card px-4 text-[15px] font-medium hover:bg-page"
        >
          <MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp
        </a>
      </div>
    </div>
  );
}
