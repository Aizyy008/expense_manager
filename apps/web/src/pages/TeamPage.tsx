import { useMutation, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Send, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { inviteSchema, type Member } from '@grantly/shared';
import { ShareLink, type EmailOutcome } from '@/features/ShareLink';
import { Avatar, Badge, Button, Card, ConfirmDialog, ErrorState, Field, Input, LoadingBlock, Modal, PageHeader, Select, cn } from '@/components/ui';
import { useRoles, useTeam } from '@/hooks/queries';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { relativeTime } from '@/lib/format';

function InviteModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const roles = useRoles();
  const assignable = (roles.data ?? []).filter((r) => !r.isSystem);
  const [v, setV] = useState({ name: '', email: '', roleId: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{ link: string; member: Member; emailed?: EmailOutcome } | null>(null);
  const mutation = useMutation({
    mutationFn: () => api.post<{ member: Member; inviteLink: string; email?: EmailOutcome }>('/team/invite', v),
    onSuccess: (d) => {
      void qc.invalidateQueries({ queryKey: ['team'] });
      void qc.invalidateQueries({ queryKey: ['roles'] });
      setResult({ link: d.inviteLink, member: d.member, emailed: d.email });
    },
    onError: (e) => {
      if (e instanceof ApiError && e.fields) setErrors(e.fields);
      toast.error(errorMessage(e));
    },
  });
  const submit = () => {
    const parsed = inviteSchema.safeParse(v);
    const next: Record<string, string> = {};
    if (!parsed.success) for (const i of parsed.error.issues) next[String(i.path[0])] ??= i.message;
    setErrors(next);
    if (!Object.keys(next).length) mutation.mutate();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={result ? (result.emailed?.status === 'sent' ? 'Invitation sent' : 'Invitation ready') : 'Invite a member'}
      footer={
        result ? (
          <Button onClick={onClose}>Done</Button>
        ) : (
          <>
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={submit} loading={mutation.isPending}>Send invitation</Button>
          </>
        )
      }
    >
      {result ? (
        <ShareLink link={result.link} email={result.member.email} name={result.member.name} kind="invite" emailed={result.emailed} />
      ) : (
        <div className="flex flex-col gap-4">
          <Field label="Full name" required error={errors.name}>
            {(id, d) => <Input id={id} aria-describedby={d} value={v.name} onChange={(e) => setV((s) => ({ ...s, name: e.target.value }))} invalid={!!errors.name} />}
          </Field>
          <Field label="Email" required error={errors.email}>
            {(id, d) => <Input id={id} aria-describedby={d} type="email" value={v.email} onChange={(e) => setV((s) => ({ ...s, email: e.target.value }))} invalid={!!errors.email} />}
          </Field>
          <Field label="Role" required error={errors.roleId} hint="The owner controls what each role can do under Roles and permissions.">
            {(id, d) => (
              <Select id={id} aria-describedby={d} value={v.roleId} onChange={(e) => setV((s) => ({ ...s, roleId: e.target.value }))} invalid={!!errors.roleId}>
                <option value="">Choose a role</option>
                {assignable.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </Select>
            )}
          </Field>
        </div>
      )}
    </Modal>
  );
}

export function TeamPage() {
  const { can, me } = useAuth();
  const qc = useQueryClient();
  const team = useTeam();
  const roles = useRoles();
  const [inviting, setInviting] = useState(false);
  const [toggle, setToggle] = useState<Member | null>(null);
  const [link, setLink] = useState<{ member: Member; link: string; emailed?: EmailOutcome } | null>(null);
  const manage = can('team.manage');
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api.patch<Member>(`/team/${id}`, body),
    onSuccess: () => {
      toast.success('Member updated');
      void qc.invalidateQueries({ queryKey: ['team'] });
      void qc.invalidateQueries({ queryKey: ['roles'] });
      setToggle(null);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const accessLink = useMutation({
    mutationFn: (m: Member) => api.post<{ link: string; email?: EmailOutcome }>(`/team/${m.id}/access-link`).then((r) => ({ member: m, link: r.link, emailed: r.email })),
    onSuccess: setLink,
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <>
      <PageHeader
        title="Team"
        subtitle="Everyone works in the same shared records."
        actions={manage && <Button icon={<UserPlus className="h-5 w-5" aria-hidden />} onClick={() => setInviting(true)}>Invite member</Button>}
      />
      <Card>
        {team.isLoading ? (
          <LoadingBlock rows={4} />
        ) : team.isError ? (
          <ErrorState error={team.error} onRetry={() => team.refetch()} />
        ) : (
          <ul className="divide-y divide-line">
            {team.data!.map((m) => {
              const editable = manage && !m.role.isSystem && m.id !== me?.id;
              return (
                <li key={m.id} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:px-5">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <Avatar name={m.name} className={m.isActive ? '' : 'opacity-50'} />
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
                        <span className="truncate">{m.name}</span>
                        {m.id === me?.id && <Badge>You</Badge>}
                        {!m.isActive && <Badge tone="danger">Switched off</Badge>}
                        {m.isActive && m.invitationPending && <Badge tone="warn">Invitation pending</Badge>}
                        {m.isActive && !m.invitationPending && m.invitedAt && <Badge tone="success">Joined</Badge>}
                      </p>
                      <p className="truncate text-sm text-muted">{m.email}</p>
                      <p className="text-xs text-subtle">
                        {m.invitationPending
                          ? `Invited ${relativeTime(m.invitedAt!)} · has not accepted yet`
                          : m.lastSignInAt
                            ? `Last seen ${relativeTime(m.lastSignInAt)}`
                            : m.acceptedAt
                              ? `Joined ${relativeTime(m.acceptedAt)}`
                              : 'Has not signed in yet'}
                      </p>
                    </div>
                  </div>
                  <div className={editable ? 'grid grid-cols-2 items-center gap-2 sm:flex sm:shrink-0 sm:flex-nowrap sm:justify-end' : 'flex items-center pl-[52px] sm:pl-0'}>
                    {editable && !m.invitationPending ? (
                      <div className="col-span-2 sm:w-44">
                        <Select
                          aria-label={`Role for ${m.name}`}
                          value={m.role.id}
                          onChange={(e) => update.mutate({ id: m.id, body: { roleId: e.target.value } })}
                          className="h-10"
                        >
                          {(roles.data ?? []).filter((r) => !r.isSystem).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                        </Select>
                      </div>
                    ) : (
                      <span className={cn(editable && 'col-span-2 sm:col-span-1')} title={editable && m.invitationPending ? 'You can change the role after they accept the invitation' : undefined}>
                        <Badge tone={m.role.isSystem ? 'accent' : 'neutral'}>{m.role.name}</Badge>
                        {editable && m.invitationPending && <span className="ml-2 text-xs text-subtle sm:hidden">Role can be changed after they accept</span>}
                      </span>
                    )}
                    {editable && m.isActive && (
                      <Button
                        variant="outline"
                        size="sm"
                        icon={m.invitationPending ? <Send className="h-4 w-4" aria-hidden /> : <KeyRound className="h-4 w-4" aria-hidden />}
                        onClick={() => accessLink.mutate(m)}
                        loading={accessLink.isPending && accessLink.variables?.id === m.id}
                      >
                        {m.invitationPending ? 'Resend invite' : 'Password link'}
                      </Button>
                    )}
                    {editable && (
                      <Button variant="outline" size="sm" className={m.isActive ? 'text-danger' : ''} onClick={() => setToggle(m)}>
                        {m.isActive ? (m.invitationPending ? 'Cancel invite' : 'Switch off') : 'Switch on'}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      {inviting && <InviteModal onClose={() => setInviting(false)} />}
      {link && (
        <Modal
          open
          onClose={() => setLink(null)}
          title={link.member.invitationPending ? (link.emailed?.status === 'sent' ? `Invitation resent to ${link.member.name}` : `Invitation link for ${link.member.name}`) : `Password link for ${link.member.name}`}
          footer={<Button onClick={() => setLink(null)}>Done</Button>}
        >
          <ShareLink link={link.link} email={link.member.email} name={link.member.name} kind={link.member.invitationPending ? 'invite' : 'reset'} emailed={link.emailed} />
        </Modal>
      )}
      <ConfirmDialog
        open={toggle !== null}
        onClose={() => setToggle(null)}
        onConfirm={() => toggle && update.mutate({ id: toggle.id, body: { isActive: !toggle.isActive } })}
        loading={update.isPending}
        tone={toggle?.isActive ? 'danger' : 'primary'}
        title={toggle?.isActive ? (toggle.invitationPending ? `Cancel the invitation for ${toggle.name}?` : `Switch off ${toggle?.name}?`) : `Switch on ${toggle?.name}?`}
        body={
          toggle?.isActive
            ? toggle.invitationPending
              ? 'Their invitation link stops working. You can switch them on later and resend the invite.'
              : 'They will be signed out and cannot reach any records. Their past entries stay unchanged.'
            : 'They will be able to sign in again with their existing password.'
        }
        confirmLabel={toggle?.isActive ? (toggle.invitationPending ? 'Cancel invite' : 'Switch off') : 'Switch on'}
      />
    </>
  );
}
