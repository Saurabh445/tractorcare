import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NodeEnv, type EnvironmentVariables } from '../../config/env.validation.js';
import { UserRole } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { PasswordService } from './password.service.js';

export type BootstrapOutcome = 'created' | 'already-exists' | 'email-taken';

/**
 * Creates the first Super Admin from SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD, and only then: when a Super Admin
 * already exists this does nothing, so the environment can never reset a password or add a second owner.
 * Remove the password from the environment once the account exists.
 */
@Injectable()
export class SuperAdminBootstrap implements OnApplicationBootstrap {
  private readonly logger = new Logger('SuperAdminBootstrap');

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // Tests build their own accounts; they must not depend on (or create) whatever is in the developer's .env.
    if (this.config.getOrThrow<NodeEnv>('NODE_ENV') === NodeEnv.Test) return;
    const email = this.config.get<string>('SUPER_ADMIN_EMAIL');
    const password = this.config.get<string>('SUPER_ADMIN_PASSWORD');
    if (!email || !password) {
      if (!(await this.prisma.user.count({ where: { role: UserRole.SUPER_ADMIN, deletedAt: null } }))) {
        this.logger.warn('No Super Admin exists. Set SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD and restart.');
      }
      return;
    }
    await this.ensure(email, password);
  }

  async ensure(email: string, password: string): Promise<BootstrapOutcome> {
    const normalised = email.trim().toLowerCase();
    if (await this.prisma.user.count({ where: { role: UserRole.SUPER_ADMIN, deletedAt: null } })) {
      this.logger.log('A Super Admin already exists; SUPER_ADMIN_* is ignored. You can remove the password from .env.');
      return 'already-exists';
    }
    if (await this.prisma.user.findFirst({ where: { email: normalised, deletedAt: null }, select: { id: true } })) {
      this.logger.error('SUPER_ADMIN_EMAIL belongs to an existing non-Super-Admin account; nothing was created.');
      return 'email-taken';
    }

    const passwordHash = await this.passwords.hash(password);
    await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({ data: { role: UserRole.SUPER_ADMIN, email: normalised, passwordHash } });
      await this.audit.record(tx, {
        actor: 'SYSTEM',
        action: 'admin.bootstrap_super_admin',
        entityType: 'user',
        entityId: user.id,
        after: { email: normalised, role: UserRole.SUPER_ADMIN },
      });
    });
    this.logger.log(`Super Admin created for ${normalised}.`);
    return 'created';
  }
}
