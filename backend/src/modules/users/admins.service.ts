import { ConflictException, ForbiddenException, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { Prisma, UserRole, UserStatus } from '../../generated/prisma/client.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { PasswordService } from '../auth/password.service.js';
import type { AdminDto, CreateAdminDto, UpdateAdminDto } from './dto/users.dto.js';

const ADMIN_ROLES: UserRole[] = [UserRole.ADMIN, UserRole.SUPER_ADMIN];
const adminInclude = { userAdminRoles: { include: { role: { select: { id: true, name: true } } } } } as const;
type AdminRow = Prisma.UserGetPayload<{ include: typeof adminInclude }>;

const notFound = () => new NotFoundException({ code: 'ADMIN_NOT_FOUND', message: 'Admin not found.' });

function toDto(row: AdminRow): AdminDto {
  return {
    id: row.id,
    email: row.email ?? '',
    role: row.role,
    status: row.status,
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    roles: row.userAdminRoles.map((r) => r.role).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** Audit snapshot of the fields an admin can change. Never includes the password hash. */
const snapshot = (row: AdminRow) => ({
  email: row.email,
  status: row.status,
  roles: row.userAdminRoles.map((r) => r.role.name).sort(),
});

/**
 * Admin accounts. Only a Super Admin reaches this (enforced on the controller). Admins are never deleted:
 * a former admin is suspended, so the audit trail keeps pointing at a real account.
 * Further Super Admins cannot be created here; the first one comes from the environment (see SuperAdminBootstrap).
 */
@Injectable()
export class AdminsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<AdminDto[]> {
    const rows = await this.prisma.user.findMany({
      where: { role: { in: ADMIN_ROLES }, deletedAt: null },
      include: adminInclude,
      orderBy: [{ role: 'desc' }, { email: 'asc' }],
    });
    return rows.map(toDto);
  }

  async get(id: string): Promise<AdminDto> {
    const row = await this.prisma.user.findFirst({
      where: { id, role: { in: ADMIN_ROLES }, deletedAt: null },
      include: adminInclude,
    });
    if (!row) throw notFound();
    return toDto(row);
  }

  async create(dto: CreateAdminDto, actor: AuthContext, meta: RequestMeta): Promise<AdminDto> {
    await this.assertRolesExist(this.prisma, dto.roleIds);
    const passwordHash = await this.passwords.hash(dto.password);
    const emailTaken = () =>
      new ConflictException({ code: 'EMAIL_TAKEN', message: 'An account with this email already exists.' });

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        if (await tx.user.findFirst({ where: { email: dto.email, deletedAt: null }, select: { id: true } })) {
          throw emailTaken();
        }
        const user = await tx.user.create({
          data: {
            role: UserRole.ADMIN,
            email: dto.email,
            passwordHash,
            userAdminRoles: { create: dto.roleIds.map((roleId) => ({ roleId })) },
          },
          include: adminInclude,
        });
        await this.audit.record(tx, {
          actor,
          meta,
          action: 'admin.create',
          entityType: 'user',
          entityId: user.id,
          after: snapshot(user),
        });
        return user;
      });
      return toDto(created);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw emailTaken();
      throw error;
    }
  }

  async update(id: string, dto: UpdateAdminDto, actor: AuthContext, meta: RequestMeta): Promise<AdminDto> {
    if (dto.roleIds) await this.assertRolesExist(this.prisma, dto.roleIds);

    const updated = await this.prisma.$transaction(async (tx) => {
      const before = await this.loadManageable(tx, id);

      if (dto.roleIds) {
        await tx.userAdminRole.deleteMany({ where: { userId: id } });
        await tx.userAdminRole.createMany({ data: dto.roleIds.map((roleId) => ({ userId: id, roleId })) });
      }
      if (dto.status) await tx.user.update({ where: { id }, data: { status: dto.status } });
      if (dto.status === UserStatus.SUSPENDED) {
        // Takes effect now, not when the access token expires: the guard also re-checks status on every request.
        await tx.authSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      }

      const after = await tx.user.findUniqueOrThrow({ where: { id }, include: adminInclude });
      await this.audit.record(tx, {
        actor,
        meta,
        action: 'admin.update',
        entityType: 'user',
        entityId: id,
        before: snapshot(before),
        after: snapshot(after),
      });
      return after;
    });
    return toDto(updated);
  }

  async resetPassword(id: string, newPassword: string, actor: AuthContext, meta: RequestMeta): Promise<void> {
    const passwordHash = await this.passwords.hash(newPassword);
    await this.prisma.$transaction(async (tx) => {
      await this.loadManageable(tx, id);
      await tx.user.update({ where: { id }, data: { passwordHash } });
      await tx.authSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record(tx, {
        actor,
        meta,
        action: 'admin.reset_password',
        entityType: 'user',
        entityId: id,
      });
    });
  }

  /** An ordinary admin account. Super Admins are out of reach of this API, so nobody can lock the owner out. */
  private async loadManageable(db: DbClient, id: string): Promise<AdminRow> {
    const row = await db.user.findFirst({
      where: { id, role: { in: ADMIN_ROLES }, deletedAt: null },
      include: adminInclude,
    });
    if (!row) throw notFound();
    if (row.role === UserRole.SUPER_ADMIN) {
      throw new ForbiddenException({
        code: 'CANNOT_MODIFY_SUPER_ADMIN',
        message: 'A Super Admin account cannot be changed through the API.',
      });
    }
    return row;
  }

  private async assertRolesExist(db: DbClient, roleIds: string[]): Promise<void> {
    if (roleIds.length === 0) return;
    const found = await db.adminRole.count({ where: { id: { in: roleIds } } });
    if (found !== roleIds.length) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Request validation failed',
        errors: [{ field: 'roleIds', messages: ['One or more roles do not exist'] }],
      });
    }
  }
}
