import { Injectable } from '@nestjs/common';
import { UserRole } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { PERMISSION_DEFINITIONS } from '../users/permissions.js';

const ALL_PERMISSIONS: readonly string[] = PERMISSION_DEFINITIONS.map((p) => p.key);

/** Resolves what an admin may do. Read from the database on every request, so a change takes effect at once. */
@Injectable()
export class PermissionsService {
  constructor(private readonly prisma: PrismaService) {}

  async forUser(userId: string, role: UserRole): Promise<ReadonlySet<string>> {
    if (role === UserRole.SUPER_ADMIN) return new Set(ALL_PERMISSIONS);
    if (role !== UserRole.ADMIN) return new Set();

    const rows = await this.prisma.adminRolePermission.findMany({
      where: { role: { userAdminRoles: { some: { userId } } } },
      select: { permissionKey: true },
    });
    // Keys no longer in the registry (a permission removed in a later release) grant nothing.
    const known = new Set(ALL_PERMISSIONS);
    return new Set(rows.map((r) => r.permissionKey).filter((key) => known.has(key)));
  }
}
