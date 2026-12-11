import { Injectable } from '@nestjs/common';
import { ActorRole, UserRole, type Prisma } from '../../generated/prisma/client.js';
import type { DbClient } from '../../prisma/prisma.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';

/** A transaction client, or the plain client for the rare event that has no surrounding transaction. */
export type AuditDb = DbClient;

/** Who did it: any signed-in caller (an AuthContext qualifies), or the platform itself. */
export type AuditActor = Pick<AuthContext, 'userId' | 'role'> | 'SYSTEM';

export interface AuditEvent {
  /** The signed-in caller, or `'SYSTEM'` for something the platform did by itself (bootstrap, a scheduled job). */
  actor: AuditActor;
  /** Dotted verb, e.g. `settings.update`, `admin.create`. */
  action: string;
  entityType: string;
  entityId: string;
  /** Snapshots of the changed fields. Build them explicitly: NEVER pass a whole user row (password hash). */
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  meta?: RequestMeta;
}

const ACTOR_ROLE: Record<UserRole, ActorRole> = {
  [UserRole.CUSTOMER]: ActorRole.CUSTOMER,
  [UserRole.MECHANIC]: ActorRole.MECHANIC,
  [UserRole.ADMIN]: ActorRole.ADMIN,
  [UserRole.SUPER_ADMIN]: ActorRole.SUPER_ADMIN,
};

/**
 * Business audit trail (append-only: a database trigger refuses UPDATE and DELETE). Call `record` with the SAME
 * transaction client as the change it describes, so a change can never exist without its audit row, nor the reverse.
 */
@Injectable()
export class AuditService {
  async record(db: AuditDb, event: AuditEvent): Promise<void> {
    const { actor } = event;
    await db.auditLog.create({
      data: {
        actorUserId: actor === 'SYSTEM' ? null : actor.userId,
        actorRole: actor === 'SYSTEM' ? ActorRole.SYSTEM : ACTOR_ROLE[actor.role],
        action: event.action,
        entityType: event.entityType,
        entityId: event.entityId,
        beforeState: event.before,
        afterState: event.after,
        requestId: event.meta?.requestId,
        ip: event.meta?.ip,
        userAgent: event.meta?.userAgent,
      },
    });
  }
}
