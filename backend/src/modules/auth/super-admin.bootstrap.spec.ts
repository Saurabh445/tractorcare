import type { ConfigService } from '@nestjs/config';
import { vi } from 'vitest';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { PasswordService } from './password.service.js';
import { SuperAdminBootstrap } from './super-admin.bootstrap.js';

/** A hand-rolled fake database: these tests never touch a real one. */
function setup(options: { superAdmins?: number; emailTaken?: boolean; env?: Record<string, string> } = {}) {
  const created: unknown[] = [];
  const audited: unknown[] = [];
  const tx = {
    user: {
      create: vi.fn(async ({ data }: { data: object }) => {
        created.push(data);
        return { id: 'new-user-id', ...data };
      }),
    },
  };
  const prisma = {
    user: {
      count: vi.fn(async () => options.superAdmins ?? 0),
      findFirst: vi.fn(async () => (options.emailTaken ? { id: 'someone-else' } : null)),
    },
    $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const passwords = { hash: vi.fn(async (p: string) => `hashed(${p.length})`) };
  const audit = { record: vi.fn(async (_db: unknown, event: unknown) => void audited.push(event)) };
  const env: Record<string, string | undefined> = { NODE_ENV: 'development', ...options.env };
  const config = {
    getOrThrow: (key: string) => env[key],
    get: (key: string) => env[key],
  };
  const bootstrap = new SuperAdminBootstrap(
    prisma as unknown as PrismaService,
    passwords as unknown as PasswordService,
    audit as unknown as AuditService,
    config as unknown as ConfigService<EnvironmentVariables, true>,
  );
  return { bootstrap, prisma, passwords, created, audited };
}

describe('SuperAdminBootstrap.ensure', () => {
  it('creates the first Super Admin with a hashed password, a lower-cased email, and an audit row from SYSTEM', async () => {
    const { bootstrap, created, audited, passwords } = setup();
    expect(await bootstrap.ensure('  Owner@Example.COM ', 'a-long-enough-password')).toBe('created');
    expect(created).toEqual([{ role: 'SUPER_ADMIN', email: 'owner@example.com', passwordHash: `hashed(${'a-long-enough-password'.length})` }]);
    expect(passwords.hash).toHaveBeenCalledWith('a-long-enough-password');
    expect(audited).toEqual([
      expect.objectContaining({
        actor: 'SYSTEM',
        action: 'admin.bootstrap_super_admin',
        entityId: 'new-user-id',
        after: { email: 'owner@example.com', role: 'SUPER_ADMIN' },
      }),
    ]);
    expect(JSON.stringify(audited)).not.toContain('a-long-enough-password');
  });

  it('does nothing when a Super Admin already exists: the environment can never reset a password or add an owner', async () => {
    const { bootstrap, created, passwords } = setup({ superAdmins: 1 });
    expect(await bootstrap.ensure('owner@example.com', 'a-long-enough-password')).toBe('already-exists');
    expect(created).toEqual([]);
    expect(passwords.hash).not.toHaveBeenCalled();
  });

  it('refuses to turn an existing ordinary account into the owner', async () => {
    const { bootstrap, created } = setup({ emailTaken: true });
    expect(await bootstrap.ensure('taken@example.com', 'a-long-enough-password')).toBe('email-taken');
    expect(created).toEqual([]);
  });
});

describe('SuperAdminBootstrap.onApplicationBootstrap', () => {
  const credentials = { SUPER_ADMIN_EMAIL: 'owner@example.com', SUPER_ADMIN_PASSWORD: 'a-long-enough-password' };

  it('creates the account from the environment', async () => {
    const { bootstrap, created } = setup({ env: credentials });
    await bootstrap.onApplicationBootstrap();
    expect(created).toHaveLength(1);
  });

  it('does nothing under NODE_ENV=test, so tests never depend on the developer\'s .env', async () => {
    const { bootstrap, prisma } = setup({ env: { ...credentials, NODE_ENV: 'test' } });
    await bootstrap.onApplicationBootstrap();
    expect(prisma.user.count).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('does nothing without credentials (and only warns)', async () => {
    const { bootstrap, prisma } = setup();
    await bootstrap.onApplicationBootstrap();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
