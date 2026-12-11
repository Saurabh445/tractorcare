import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  bearer,
  createAdmin,
  createAdminAndLogin,
  loginAdmin,
  registerPerson,
  installSettings,
  uniqueEmail,
  uniqueName,
} from './support/auth-helpers.js';
import { createTestApp } from './support/test-app.js';

/** Roles and admin accounts: what a Super Admin can do, what is refused, and that every change is audited. */
describe('admin roles and accounts', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let removeSettings: () => Promise<void>;
  let superToken: string;
  let superId: string;

  const http = () => request(app.getHttpServer());
  const asSuper = (req: request.Test) => req.set(...bearer(superToken));
  const createRole = (body: object) => asSuper(http().post('/api/v1/admin/roles')).send(body);
  const createAdminVia = (body: object) => asSuper(http().post('/api/v1/admin/admins')).send(body);
  const auditRows = (action: string, entityId: string) =>
    prisma.auditLog.findMany({ where: { action, entityId }, orderBy: { createdAt: 'asc' } });

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    removeSettings = await installSettings(prisma);
    const { admin, tokens } = await createAdminAndLogin(app, { role: 'SUPER_ADMIN' });
    superToken = tokens.accessToken;
    superId = admin.id;
  });
  afterAll(async () => {
    await removeSettings();
    await app.close();
  });

  describe('permissions', () => {
    it('lists every permission with its group and description', async () => {
      const res = await asSuper(http().get('/api/v1/admin/permissions')).expect(200);
      expect(res.body).toEqual(
        expect.arrayContaining([{ key: 'settings.read', group: 'Platform settings', description: 'View platform settings' }]),
      );
      for (const p of res.body) expect(Object.keys(p).sort()).toEqual(['description', 'group', 'key']);
    });
  });

  describe('roles', () => {
    it('creates a role, returns it with its sorted permissions, and audits it', async () => {
      const name = uniqueName('Support');
      const res = await createRole({ name: `  ${name}  `, description: 'Answers questions', permissions: ['settings.read', 'audit.read'] }).expect(201);
      expect(res.body).toMatchObject({
        name,
        description: 'Answers questions',
        isSystem: false,
        permissions: ['audit.read', 'settings.read'],
        adminCount: 0,
      });
      const [row] = await auditRows('role.create', res.body.id);
      expect(row).toMatchObject({ actorUserId: superId, actorRole: 'SUPER_ADMIN', entityType: 'admin_role' });
      expect(row!.afterState).toMatchObject({ name, permissions: ['audit.read', 'settings.read'] });
      expect(row!.beforeState).toBeNull();
    });

    it('lists roles with how many admins hold each', async () => {
      const role = (await createRole({ name: uniqueName('Counted'), permissions: [] }).expect(201)).body;
      await createAdminVia({ email: uniqueEmail(), password: 'a-long-enough-password', roleIds: [role.id] }).expect(201);
      const list = (await asSuper(http().get('/api/v1/admin/roles')).expect(200)).body as { id: string; adminCount: number }[];
      expect(list.find((r) => r.id === role.id)?.adminCount).toBe(1);
    });

    it('refuses a duplicate name, ignoring case', async () => {
      const name = uniqueName('Finance');
      await createRole({ name, permissions: [] }).expect(201);
      const res = await createRole({ name: name.toUpperCase(), permissions: [] }).expect(409);
      expect(res.body.code).toBe('ROLE_NAME_TAKEN');
    });

    it('refuses unknown permissions, repeated permissions, short names and unknown fields', async () => {
      const unknown = await createRole({ name: uniqueName('Bad'), permissions: ['settings.read', 'world.domination'] }).expect(400);
      expect(unknown.body.errors[0]).toMatchObject({ field: 'permissions' });
      expect(unknown.body.errors[0].messages[0]).toContain('world.domination');
      await createRole({ name: uniqueName('Bad'), permissions: ['settings.read', 'settings.read'] }).expect(400);
      await createRole({ name: 'x', permissions: [] }).expect(400);
      await createRole({ name: uniqueName('Bad'), permissions: [], isSystem: true }).expect(400);
      await createRole({ name: uniqueName('Bad') }).expect(400);
    });

    it('renames a role and replaces its permissions, and the audit row holds before and after', async () => {
      const role = (await createRole({ name: uniqueName('Before'), permissions: ['settings.read'] }).expect(201)).body;
      const newName = uniqueName('After');
      const res = await asSuper(http().patch(`/api/v1/admin/roles/${role.id}`))
        .send({ name: newName, permissions: ['audit.read', 'settings.write'] })
        .expect(200);
      expect(res.body).toMatchObject({ name: newName, permissions: ['audit.read', 'settings.write'] });

      const [row] = await auditRows('role.update', role.id);
      expect(row!.beforeState).toMatchObject({ name: role.name, permissions: ['settings.read'] });
      expect(row!.afterState).toMatchObject({ name: newName, permissions: ['audit.read', 'settings.write'] });
    });

    it('changes what the admins holding the role can do, immediately', async () => {
      const { admin, tokens } = await createAdminAndLogin(app, { permissions: ['settings.read'] });
      const settings = () => http().get('/api/v1/admin/settings').set(...bearer(tokens.accessToken));
      await settings().expect(200);
      await asSuper(http().patch(`/api/v1/admin/roles/${admin.roleId}`)).send({ permissions: ['audit.read'] }).expect(200);
      await settings().expect(403);
    });

    it('can clear all permissions, and can change only the description', async () => {
      const role = (await createRole({ name: uniqueName('Shrinking'), permissions: ['settings.read'] }).expect(201)).body;
      const cleared = await asSuper(http().patch(`/api/v1/admin/roles/${role.id}`)).send({ permissions: [] }).expect(200);
      expect(cleared.body.permissions).toEqual([]);
      const described = await asSuper(http().patch(`/api/v1/admin/roles/${role.id}`)).send({ description: 'New words' }).expect(200);
      expect(described.body).toMatchObject({ name: role.name, description: 'New words' });
    });

    it('refuses to rename a role to a name that is taken, but allows changing only its letter case', async () => {
      const a = (await createRole({ name: uniqueName('Alpha'), permissions: [] }).expect(201)).body;
      const b = (await createRole({ name: uniqueName('Beta'), permissions: [] }).expect(201)).body;
      await asSuper(http().patch(`/api/v1/admin/roles/${b.id}`)).send({ name: a.name.toLowerCase() }).expect(409);
      await asSuper(http().patch(`/api/v1/admin/roles/${b.id}`)).send({ name: b.name.toUpperCase() }).expect(200);
    });

    it('returns 404 for a role that does not exist and 400 for an id that is not a UUID', async () => {
      const missing = '00000000-0000-4000-8000-000000000001';
      const res = await asSuper(http().patch(`/api/v1/admin/roles/${missing}`)).send({ name: 'Whatever' }).expect(404);
      expect(res.body.code).toBe('ROLE_NOT_FOUND');
      await asSuper(http().delete(`/api/v1/admin/roles/${missing}`)).expect(404);
      await asSuper(http().patch('/api/v1/admin/roles/not-a-uuid')).send({ name: 'Whatever' }).expect(400);
    });

    it('deletes a role nobody holds, audits it, and refuses to delete one still in use', async () => {
      const free = (await createRole({ name: uniqueName('Temporary'), permissions: ['audit.read'] }).expect(201)).body;
      await asSuper(http().delete(`/api/v1/admin/roles/${free.id}`)).expect(204);
      expect(await prisma.adminRole.count({ where: { id: free.id } })).toBe(0);
      const [row] = await auditRows('role.delete', free.id);
      expect(row!.beforeState).toMatchObject({ name: free.name, permissions: ['audit.read'] });

      const { admin } = await createAdminAndLogin(app, { permissions: [] });
      const res = await asSuper(http().delete(`/api/v1/admin/roles/${admin.roleId}`)).expect(409);
      expect(res.body.code).toBe('ROLE_IN_USE');
      expect(await prisma.adminRole.count({ where: { id: admin.roleId } })).toBe(1);
    });

    it('protects system roles from edits and deletion', async () => {
      const system = await prisma.adminRole.create({ data: { name: uniqueName('System'), isSystem: true } });
      const edit = await asSuper(http().patch(`/api/v1/admin/roles/${system.id}`)).send({ name: 'Renamed' }).expect(403);
      expect(edit.body.code).toBe('SYSTEM_ROLE_LOCKED');
      await asSuper(http().delete(`/api/v1/admin/roles/${system.id}`)).expect(403);
      expect((await prisma.adminRole.findUniqueOrThrow({ where: { id: system.id } })).name).toBe(system.name);
    });
  });

  describe('admin accounts', () => {
    it('creates an admin who can sign in with the initial password and holds the chosen roles', async () => {
      const role = (await createRole({ name: uniqueName('Ops'), permissions: ['settings.read'] }).expect(201)).body;
      const email = uniqueEmail('new.admin');
      const password = 'initial-password-123';
      const res = await createAdminVia({ email: email.toUpperCase(), password, roleIds: [role.id] }).expect(201);
      expect(res.body).toMatchObject({
        email, // stored in lower case
        role: 'ADMIN',
        status: 'ACTIVE',
        lastLoginAt: null,
        roles: [{ id: role.id, name: role.name }],
      });
      expect(JSON.stringify(res.body)).not.toMatch(/scrypt|passwordHash|password_hash/);

      const tokens = await loginAdmin(app, { email, password });
      await http().get('/api/v1/admin/settings').set(...bearer(tokens.accessToken)).expect(200);
      await http().get('/api/v1/admin/audit-logs').set(...bearer(tokens.accessToken)).expect(403);
    });

    it('audits creation without ever recording the password or its hash', async () => {
      const email = uniqueEmail('audited');
      const password = 'super-secret-initial-1';
      const res = await createAdminVia({ email, password, roleIds: [] }).expect(201);
      const [row] = await auditRows('admin.create', res.body.id);
      expect(row).toMatchObject({ actorUserId: superId, actorRole: 'SUPER_ADMIN', entityType: 'user' });
      expect(row!.afterState).toEqual({ email, status: 'ACTIVE', roles: [] });
      const dump = JSON.stringify(row);
      expect(dump).not.toContain(password);
      expect(dump).not.toMatch(/scrypt|hash/i);
    });

    it('refuses a duplicate email (any case), an unknown role, a weak password and unknown fields', async () => {
      const email = uniqueEmail('dupe');
      await createAdminVia({ email, password: 'a-long-enough-password', roleIds: [] }).expect(201);
      const dupe = await createAdminVia({ email: email.toUpperCase(), password: 'a-long-enough-password', roleIds: [] }).expect(409);
      expect(dupe.body.code).toBe('EMAIL_TAKEN');

      const role = await createAdminVia({
        email: uniqueEmail(),
        password: 'a-long-enough-password',
        roleIds: ['00000000-0000-4000-8000-000000000002'],
      }).expect(400);
      expect(role.body.errors[0].field).toBe('roleIds');

      const weak = await createAdminVia({ email: uniqueEmail(), password: 'short', roleIds: [] }).expect(400);
      expect(weak.body.errors[0].field).toBe('password');
      await createAdminVia({ email: uniqueEmail(), password: 'a-long-enough-password', roleIds: ['nope'] }).expect(400);
      await createAdminVia({ email: 'not-an-email', password: 'a-long-enough-password', roleIds: [] }).expect(400);
    });

    it('cannot be used to create another Super Admin', async () => {
      for (const extra of [{ role: 'SUPER_ADMIN' }, { role: 'ADMIN' }, { status: 'ACTIVE' }]) {
        await createAdminVia({ email: uniqueEmail(), password: 'a-long-enough-password', roleIds: [], ...extra }).expect(400);
      }
    });

    it('lists admins (Super Admins first) and fetches one, but never a customer', async () => {
      const created = (await createAdminVia({ email: uniqueEmail('listed'), password: 'a-long-enough-password', roleIds: [] }).expect(201)).body;
      const list = (await asSuper(http().get('/api/v1/admin/admins')).expect(200)).body as { id: string; role: string }[];
      expect(list.find((a) => a.id === created.id)).toBeDefined();
      expect(list.find((a) => a.id === superId)?.role).toBe('SUPER_ADMIN');
      expect(list.findIndex((a) => a.role === 'SUPER_ADMIN')).toBeLessThan(list.findIndex((a) => a.id === created.id));

      await asSuper(http().get(`/api/v1/admin/admins/${created.id}`)).expect(200);
      const customer = await registerPerson(app, 'customer');
      const res = await asSuper(http().get(`/api/v1/admin/admins/${customer.userId}`)).expect(404);
      expect(res.body.code).toBe('ADMIN_NOT_FOUND');
      expect(list.some((a) => a.id === customer.userId)).toBe(false);
    });

    it('replaces an admin\'s roles and audits before and after', async () => {
      const roleA = (await createRole({ name: uniqueName('A'), permissions: ['settings.read'] }).expect(201)).body;
      const roleB = (await createRole({ name: uniqueName('B'), permissions: ['audit.read'] }).expect(201)).body;
      const admin = (await createAdminVia({ email: uniqueEmail('swap'), password: 'a-long-enough-password', roleIds: [roleA.id] }).expect(201)).body;

      const res = await asSuper(http().patch(`/api/v1/admin/admins/${admin.id}`)).send({ roleIds: [roleB.id] }).expect(200);
      expect(res.body.roles).toEqual([{ id: roleB.id, name: roleB.name }]);
      const [row] = await auditRows('admin.update', admin.id);
      expect(row!.beforeState).toMatchObject({ roles: [roleA.name] });
      expect(row!.afterState).toMatchObject({ roles: [roleB.name] });
    });

    it('suspends an admin: signed out everywhere at once, cannot sign in, can be reactivated', async () => {
      const password = 'a-long-enough-password';
      const admin = (await createAdminVia({ email: uniqueEmail('suspend'), password, roleIds: [] }).expect(201)).body;
      const laptop = await loginAdmin(app, { email: admin.email, password });
      const phone = await loginAdmin(app, { email: admin.email, password });

      const res = await asSuper(http().patch(`/api/v1/admin/admins/${admin.id}`)).send({ status: 'SUSPENDED' }).expect(200);
      expect(res.body.status).toBe('SUSPENDED');
      for (const t of [laptop, phone]) await http().get('/api/v1/auth/me').set(...bearer(t.accessToken)).expect(401);
      await http().post('/api/v1/auth/refresh').send({ refreshToken: laptop.refreshToken }).expect(401);
      await http().post('/api/v1/auth/admin/login').send({ email: admin.email, password }).expect(403);
      const [row] = await auditRows('admin.update', admin.id);
      expect(row!.beforeState).toMatchObject({ status: 'ACTIVE' });
      expect(row!.afterState).toMatchObject({ status: 'SUSPENDED' });

      await asSuper(http().patch(`/api/v1/admin/admins/${admin.id}`)).send({ status: 'ACTIVE' }).expect(200);
      await loginAdmin(app, { email: admin.email, password });
    });

    it('resets a password: the old one fails, the new one works, every session ends, and no secret is audited', async () => {
      const oldPassword = 'a-long-enough-password';
      const newPassword = 'a-different-long-password';
      const admin = (await createAdminVia({ email: uniqueEmail('reset'), password: oldPassword, roleIds: [] }).expect(201)).body;
      const session = await loginAdmin(app, { email: admin.email, password: oldPassword });

      await asSuper(http().post(`/api/v1/admin/admins/${admin.id}/reset-password`)).send({ newPassword }).expect(204);
      await http().get('/api/v1/auth/me').set(...bearer(session.accessToken)).expect(401);
      await http().post('/api/v1/auth/admin/login').send({ email: admin.email, password: oldPassword }).expect(401);
      await loginAdmin(app, { email: admin.email, password: newPassword });

      const [row] = await auditRows('admin.reset_password', admin.id);
      expect(row).toBeDefined();
      expect(JSON.stringify(row)).not.toContain(newPassword);
      await asSuper(http().post(`/api/v1/admin/admins/${admin.id}/reset-password`)).send({ newPassword: 'short' }).expect(400);
    });

    it('puts Super Admin accounts out of reach, so the owner cannot be locked out', async () => {
      const other = await createAdmin(app, { role: 'SUPER_ADMIN' });
      for (const [method, path, body] of [
        ['patch', `/api/v1/admin/admins/${other.id}`, { status: 'SUSPENDED' }],
        ['patch', `/api/v1/admin/admins/${superId}`, { status: 'SUSPENDED' }],
        ['patch', `/api/v1/admin/admins/${other.id}`, { roleIds: [] }],
        ['post', `/api/v1/admin/admins/${other.id}/reset-password`, { newPassword: 'a-long-enough-password' }],
      ] as const) {
        const res = await asSuper(http()[method](path)).send(body).expect(403);
        expect(res.body.code).toBe('CANNOT_MODIFY_SUPER_ADMIN');
      }
      expect((await prisma.user.findUniqueOrThrow({ where: { id: other.id } })).status).toBe('ACTIVE');
      await loginAdmin(app, other);
    });

    it('returns 404 for an admin that does not exist and 400 for a bad id', async () => {
      const missing = '00000000-0000-4000-8000-000000000003';
      await asSuper(http().patch(`/api/v1/admin/admins/${missing}`)).send({ status: 'ACTIVE' }).expect(404);
      await asSuper(http().post(`/api/v1/admin/admins/${missing}/reset-password`)).send({ newPassword: 'a-long-enough-password' }).expect(404);
      await asSuper(http().patch('/api/v1/admin/admins/nope')).send({ status: 'ACTIVE' }).expect(400);
    });

    it('rejects an invalid status', async () => {
      const admin = (await createAdminVia({ email: uniqueEmail(), password: 'a-long-enough-password', roleIds: [] }).expect(201)).body;
      await asSuper(http().patch(`/api/v1/admin/admins/${admin.id}`)).send({ status: 'DELETED' }).expect(400);
    });
  });
});
