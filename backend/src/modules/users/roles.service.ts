import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import type { CreateRoleDto, PermissionDto, RoleDto, UpdateRoleDto } from './dto/users.dto.js';
import { isPermissionKey, PERMISSION_DEFINITIONS } from './permissions.js';

const roleNotFound = () => new NotFoundException({ code: 'ROLE_NOT_FOUND', message: 'Role not found.' });

function unknownPermissions(keys: string[]): BadRequestException | null {
  const unknown = keys.filter((key) => !isPermissionKey(key));
  if (unknown.length === 0) return null;
  return new BadRequestException({
    code: 'VALIDATION_FAILED',
    message: 'Request validation failed',
    errors: [{ field: 'permissions', messages: [`Unknown permission: ${unknown.join(', ')}`] }],
  });
}

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  permissions(): PermissionDto[] {
    return PERMISSION_DEFINITIONS.map((p) => ({ key: p.key, group: p.group, description: p.description }));
  }

  async list(): Promise<RoleDto[]> {
    const rows = await this.prisma.adminRole.findMany({
      orderBy: { name: 'asc' },
      include: { adminRolePermissions: { select: { permissionKey: true } }, _count: { select: { userAdminRoles: true } } },
    });
    return rows.map((r) => this.toDto(r));
  }

  async create(dto: CreateRoleDto, actor: AuthContext, meta: RequestMeta): Promise<RoleDto> {
    const unknown = unknownPermissions(dto.permissions);
    if (unknown) throw unknown;
    await this.assertNameFree(dto.name);

    const created = await this.prisma.$transaction(async (tx) => {
      const role = await tx.adminRole.create({
        data: {
          name: dto.name,
          description: dto.description,
          adminRolePermissions: { create: dto.permissions.map((permissionKey) => ({ permissionKey })) },
        },
        include: { adminRolePermissions: { select: { permissionKey: true } }, _count: { select: { userAdminRoles: true } } },
      });
      await this.audit.record(tx, {
        actor,
        meta,
        action: 'role.create',
        entityType: 'admin_role',
        entityId: role.id,
        after: { name: role.name, description: role.description, permissions: [...dto.permissions].sort() },
      });
      return role;
    });
    return this.toDto(created);
  }

  async update(id: string, dto: UpdateRoleDto, actor: AuthContext, meta: RequestMeta): Promise<RoleDto> {
    if (dto.permissions) {
      const unknown = unknownPermissions(dto.permissions);
      if (unknown) throw unknown;
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const before = await tx.adminRole.findUnique({
        where: { id },
        include: { adminRolePermissions: { select: { permissionKey: true } } },
      });
      if (!before) throw roleNotFound();
      if (before.isSystem) throw this.systemRoleLocked();
      if (dto.name !== undefined && dto.name.toLowerCase() !== before.name.toLowerCase()) await this.assertNameFree(dto.name, tx);

      if (dto.permissions) {
        await tx.adminRolePermission.deleteMany({ where: { roleId: id } });
        await tx.adminRolePermission.createMany({
          data: dto.permissions.map((permissionKey) => ({ roleId: id, permissionKey })),
        });
      }
      const role = await tx.adminRole.update({
        where: { id },
        data: { name: dto.name, description: dto.description },
        include: { adminRolePermissions: { select: { permissionKey: true } }, _count: { select: { userAdminRoles: true } } },
      });
      await this.audit.record(tx, {
        actor,
        meta,
        action: 'role.update',
        entityType: 'admin_role',
        entityId: id,
        before: {
          name: before.name,
          description: before.description,
          permissions: before.adminRolePermissions.map((p) => p.permissionKey).sort(),
        },
        after: {
          name: role.name,
          description: role.description,
          permissions: role.adminRolePermissions.map((p) => p.permissionKey).sort(),
        },
      });
      return role;
    });
    return this.toDto(updated);
  }

  async remove(id: string, actor: AuthContext, meta: RequestMeta): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const role = await tx.adminRole.findUnique({
        where: { id },
        include: { adminRolePermissions: { select: { permissionKey: true } }, _count: { select: { userAdminRoles: true } } },
      });
      if (!role) throw roleNotFound();
      if (role.isSystem) throw this.systemRoleLocked();
      if (role._count.userAdminRoles > 0) {
        throw new ConflictException({
          code: 'ROLE_IN_USE',
          message: `${role._count.userAdminRoles} admin(s) still hold this role. Remove it from them first.`,
        });
      }
      await tx.adminRole.delete({ where: { id } });
      await this.audit.record(tx, {
        actor,
        meta,
        action: 'role.delete',
        entityType: 'admin_role',
        entityId: id,
        before: { name: role.name, permissions: role.adminRolePermissions.map((p) => p.permissionKey).sort() },
      });
    });
  }

  private systemRoleLocked(): ForbiddenException {
    return new ForbiddenException({ code: 'SYSTEM_ROLE_LOCKED', message: 'System roles cannot be changed.' });
  }

  private async assertNameFree(name: string, db: Pick<PrismaService, 'adminRole'> = this.prisma): Promise<void> {
    const clash = await db.adminRole.findFirst({ where: { name: { equals: name, mode: 'insensitive' } }, select: { id: true } });
    if (clash) throw new ConflictException({ code: 'ROLE_NAME_TAKEN', message: `A role named "${name}" already exists.` });
  }

  private toDto(row: {
    id: string;
    name: string;
    description: string | null;
    isSystem: boolean;
    updatedAt: Date;
    adminRolePermissions: { permissionKey: string }[];
    _count: { userAdminRoles: number };
  }): RoleDto {
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      isSystem: row.isSystem,
      permissions: row.adminRolePermissions.map((p) => p.permissionKey).sort(),
      adminCount: row._count.userAdminRoles,
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
