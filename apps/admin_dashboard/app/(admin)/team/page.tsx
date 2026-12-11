'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useAction, useSession } from '@/components/hooks';
import { Badge, Button, Card, DataTable, ErrorBox, Field, Input, Modal, Notice, PageHeader, Spinner, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime, statusTone, words } from '@/lib/format';

interface Permission { key: string; group: string; description: string }
interface Role { id: string; name: string; description: string | null; isSystem: boolean; permissions: string[]; adminCount: number }
interface Admin { id: string; email: string; role: string; status: string; lastLoginAt: string | null; roles: { id: string; name: string }[] }

function RoleDialog({ permissions, onClose }: { permissions: Permission[]; onClose: () => void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const m = useAction(() => api.post('admin/roles', { name: name.trim(), description: description.trim() || undefined, permissions: picked }), ['roles']);
  const groups = [...new Set(permissions.map((p) => p.group))];
  const toggle = (k: string) => setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));
  return (
    <Modal title="New role" onClose={onClose} wide>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (name.trim().length >= 2 && picked.length) m.mutate(undefined, { onSuccess: onClose }); }}>
        <Field label="Role name">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} autoFocus />}</Field>
        <Field label="Description (optional)">{(id) => <Textarea id={id} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
        <fieldset className="space-y-3"><legend className="mb-1 text-sm font-medium">What this role may do</legend>
          {groups.map((g) => (
            <div key={g}><p className="mb-1 text-xs font-semibold uppercase text-text-muted">{g}</p>
              {permissions.filter((p) => p.group === g).map((p) => (
                <label key={p.key} className="flex items-start gap-2 py-0.5 text-sm"><input type="checkbox" className="mt-1" checked={picked.includes(p.key)} onChange={() => toggle(p.key)} /><span>{p.description}</span></label>
              ))}
            </div>
          ))}
        </fieldset>
        {m.isError && <Notice tone="danger">{m.error.message}</Notice>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Back</Button><Button type="submit" disabled={name.trim().length < 2 || picked.length === 0 || m.isPending}>{m.isPending ? 'Saving…' : 'Create role'}</Button></div>
      </form>
    </Modal>
  );
}

function AdminDialog({ roles, onClose }: { roles: Role[]; onClose: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const m = useAction(() => api.post('admin/admins', { email: email.trim(), password, roleIds }), ['admins']);
  const toggle = (id: string) => setRoleIds((r) => (r.includes(id) ? r.filter((x) => x !== id) : [...r, id]));
  return (
    <Modal title="Add an admin" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (email && password.length >= 12 && roleIds.length) m.mutate(undefined, { onSuccess: onClose }); }}>
        <Field label="Email">{(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />}</Field>
        <Field label="Starting password" hint="At least 12 characters. Share it privately; they should change it after signing in.">{(id) => <Input id={id} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        <fieldset><legend className="mb-1 text-sm font-medium">Roles</legend>{roles.map((r) => <label key={r.id} className="flex items-center gap-2 py-0.5 text-sm"><input type="checkbox" checked={roleIds.includes(r.id)} onChange={() => toggle(r.id)} />{r.name}</label>)}</fieldset>
        {m.isError && <Notice tone="danger">{m.error.message}</Notice>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Back</Button><Button type="submit" disabled={!email || password.length < 12 || roleIds.length === 0 || m.isPending}>{m.isPending ? 'Saving…' : 'Add admin'}</Button></div>
      </form>
    </Modal>
  );
}

export default function TeamPage() {
  const session = useSession();
  const isSuper = session.data?.role === 'SUPER_ADMIN';
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api.get<Role[]>('admin/roles'), enabled: isSuper });
  const admins = useQuery({ queryKey: ['admins'], queryFn: () => api.get<Admin[]>('admin/admins'), enabled: isSuper });
  const permissions = useQuery({ queryKey: ['permissions'], queryFn: () => api.get<Permission[]>('admin/permissions'), enabled: isSuper });
  const [dialog, setDialog] = useState<null | 'role' | 'admin'>(null);
  const setStatus = useAction((v: { id: string; status: 'ACTIVE' | 'SUSPENDED' }) => api.patch(`admin/admins/${v.id}`, { status: v.status }), ['admins']);

  if (!isSuper) return <Notice tone="warning">Only a Super Admin can manage the team.</Notice>;
  if (roles.isPending || admins.isPending || permissions.isPending) return <Spinner />;
  const err = roles.error ?? admins.error ?? permissions.error;
  if (err) return <ErrorBox error={err} retry={() => { void roles.refetch(); void admins.refetch(); }} />;

  return (
    <>
      <PageHeader title="Team & roles" subtitle="Who can sign in to this dashboard, and what each person may do." actions={<><Button variant="secondary" onClick={() => setDialog('role')}>New role</Button><Button onClick={() => setDialog('admin')} disabled={roles.data!.length === 0}>Add admin</Button></>} />
      <div className="space-y-6">
        <Card title="Admins">
          <DataTable rows={admins.data!} rowKey={(a) => a.id} empty="No admins." columns={[
            { header: 'Email', cell: (a) => <span className="font-semibold">{a.email}</span> },
            { header: 'Access', cell: (a) => (a.role === 'SUPER_ADMIN' ? <Badge tone="info">Super Admin: everything</Badge> : a.roles.length ? a.roles.map((r) => <span key={r.id} className="mr-1"><Badge>{r.name}</Badge></span>) : <span className="text-text-muted">No role</span>) },
            { header: 'Status', cell: (a) => <Badge tone={statusTone(a.status)}>{words(a.status)}</Badge> },
            { header: 'Last sign-in', cell: (a) => dateTime(a.lastLoginAt) },
            { header: '', cell: (a) => (a.role === 'SUPER_ADMIN' ? null : <Button small variant="ghost" onClick={() => setStatus.mutate({ id: a.id, status: a.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE' })}>{a.status === 'ACTIVE' ? 'Suspend' : 'Reactivate'}</Button>) },
          ]} />
          {setStatus.isError && <div className="mt-3"><Notice tone="danger">{setStatus.error.message}</Notice></div>}
        </Card>
        <Card title="Roles">
          {roles.data!.length === 0 ? <p className="text-sm text-text-muted">No roles yet. Create one (for example &ldquo;Support&rdquo; with booking and customer access), then add admins to it.</p> : (
            <DataTable rows={roles.data!} rowKey={(r) => r.id} empty="" columns={[
              { header: 'Role', cell: (r) => <><span className="font-semibold">{r.name}</span>{r.description && <span className="block text-xs text-text-muted">{r.description}</span>}</> },
              { header: 'Permissions', cell: (r) => <span className="text-xs text-text-muted">{r.permissions.join(', ')}</span> },
              { header: 'Admins', align: 'right', cell: (r) => r.adminCount },
            ]} />
          )}
        </Card>
      </div>
      {dialog === 'role' && <RoleDialog permissions={permissions.data!} onClose={() => setDialog(null)} />}
      {dialog === 'admin' && <AdminDialog roles={roles.data!} onClose={() => setDialog(null)} />}
    </>
  );
}
