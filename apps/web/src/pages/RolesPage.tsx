import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Lock, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PERMISSION_CATALOG, roleUpsertSchema, type Role } from '@grantly/shared';
import { Alert, Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, Input, LoadingBlock, PageHeader, cn } from '@/components/ui';
import { useRoles } from '@/hooks/queries';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

const groups = PERMISSION_CATALOG.reduce<Record<string, (typeof PERMISSION_CATALOG)[number][]>>((acc, p) => {
  (acc[p.group] ??= []).push(p);
  return acc;
}, {});

function RoleEditor({ role, onDone }: { role: Role | null; onDone: (id?: string) => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [perms, setPerms] = useState<string[]>(role?.permissions ?? []);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    setName(role?.name ?? '');
    setDescription(role?.description ?? '');
    setPerms(role?.permissions ?? []);
    setError(null);
  }, [role?.id]);
  const locked = Boolean(role?.isSystem);
  const save = useMutation({
    mutationFn: () => {
      const body = { name, description: description || null, permissions: perms };
      return role ? api.patch<Role>(`/roles/${role.id}`, body) : api.post<Role>('/roles', body);
    },
    onSuccess: (r) => {
      toast.success(role ? 'Role updated. Changes apply immediately.' : 'Role created');
      void qc.invalidateQueries({ queryKey: ['roles'] });
      void qc.invalidateQueries({ queryKey: ['me'] });
      onDone(r?.id);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const del = useMutation({
    mutationFn: () => api.del(`/roles/${role!.id}`),
    onSuccess: () => {
      toast.success('Role deleted');
      void qc.invalidateQueries({ queryKey: ['roles'] });
      onDone();
    },
    onError: (e) => {
      setConfirm(false);
      toast.error(errorMessage(e));
    },
  });
  const submit = () => {
    const parsed = roleUpsertSchema.safeParse({ name, description, permissions: perms });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Please check the form');
    setError(null);
    save.mutate();
  };
  const toggle = (key: string) => setPerms((p) => (p.includes(key) ? p.filter((x) => x !== key) : [...p, key]));

  return (
    <Card className="p-4 sm:p-6">
      {locked && (
        <div className="mb-4">
          <Alert tone="accent" title="The owner always has full access">This role cannot be edited or assigned, so you can never lock yourself out.</Alert>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Role name" required error={error ?? undefined}>
          {(id, d) => <Input id={id} aria-describedby={d} value={name} disabled={locked} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label="Description">{(id) => <Input id={id} value={description} disabled={locked} onChange={(e) => setDescription(e.target.value)} />}</Field>
      </div>
      <div className="mt-6 flex flex-col gap-5">
        {Object.entries(groups).map(([group, items]) => (
          <fieldset key={group}>
            <legend className="mb-2 text-xs font-semibold tracking-wide text-muted uppercase">{group}</legend>
            <div className="divide-y divide-line rounded-card border border-line">
              {items.map((p) => {
                const checked = locked || perms.includes(p.key);
                return (
                  <label key={p.key} className={cn('flex min-h-12 items-center gap-3 px-4 py-2', locked ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-page')}>
                    <input type="checkbox" className="h-5 w-5 shrink-0 accent-[#0F766E]" checked={checked} disabled={locked} onChange={() => toggle(p.key)} />
                    <span className="text-[15px]">{p.label}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>
      {!locked && (
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          {role ? (
            <Button variant="ghost" className="text-danger" icon={<Trash2 className="h-4 w-4" aria-hidden />} onClick={() => setConfirm(true)}>
              Delete role
            </Button>
          ) : <span />}
          <Button onClick={submit} loading={save.isPending}>{role ? 'Save permissions' : 'Create role'}</Button>
        </div>
      )}
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={() => del.mutate()}
        loading={del.isPending}
        title={`Delete ${role?.name}?`}
        body={role?.memberCount ? `${role.memberCount} member(s) still have this role. Move them to another role first.` : 'This cannot be undone.'}
        confirmLabel="Delete role"
      />
    </Card>
  );
}

export function RolesPage() {
  const { isOwner } = useAuth();
  const roles = useRoles();
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const current = useMemo(() => roles.data?.find((r) => r.id === selected) ?? null, [roles.data, selected]);
  useEffect(() => {
    if (!selected && roles.data?.length) setSelected(roles.data.find((r) => !r.isSystem)?.id ?? roles.data[0]!.id);
  }, [roles.data, selected]);

  if (!isOwner) return <Card><EmptyState icon={<Lock className="h-5 w-5" aria-hidden />} title="Only the owner can manage roles" /></Card>;
  return (
    <>
      <PageHeader
        title="Roles and permissions"
        subtitle="Decide what each role can do. Changes apply to every member with that role immediately."
        actions={<Button variant="outline" icon={<Plus className="h-5 w-5" aria-hidden />} onClick={() => setSelected('new')}>New role</Button>}
      />
      {roles.isLoading ? (
        <Card><LoadingBlock rows={5} /></Card>
      ) : roles.isError ? (
        <Card><ErrorState error={roles.error} onRetry={() => roles.refetch()} /></Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[280px_1fr] lg:gap-6 [&>*]:min-w-0">
          <Card className="h-fit p-2">
            <ul className="flex gap-1 overflow-x-auto scrollbar-none lg:flex-col">
              {roles.data!.map((r) => (
                <li key={r.id} className="shrink-0">
                  <button
                    type="button"
                    onClick={() => setSelected(r.id)}
                    className={cn('flex min-h-12 w-full items-center justify-between gap-3 rounded-control px-3 text-left', selected === r.id ? 'bg-accent-soft text-accent' : 'hover:bg-page')}
                  >
                    <span className="font-medium whitespace-nowrap">{r.name}</span>
                    <Badge>{r.isSystem ? 'All' : `${r.permissions.length}`}</Badge>
                  </button>
                </li>
              ))}
              {selected === 'new' && (
                <li className="shrink-0">
                  <span className="flex min-h-12 items-center rounded-control bg-accent-soft px-3 font-medium text-accent">New role</span>
                </li>
              )}
            </ul>
          </Card>
          {selected === 'new' ? (
            <RoleEditor role={null} onDone={(id) => setSelected(id ?? null)} />
          ) : current ? (
            <RoleEditor role={current} onDone={(id) => setSelected(id ?? null)} />
          ) : null}
        </div>
      )}
    </>
  );
}
