import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { decodeCursor, olderThan, toPage } from '../../common/pagination/cursor.js';
import { MechanicApprovalStatus, Prisma, UserStatus } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import type { AdminPeopleQueryDto } from './dto/people.dto.js';
import { SettingsService } from '../platform-settings/settings.service.js';
import { tractorInclude, tractorView } from './profiles.service.js';
import { businessYear } from '../../common/tractor-age.js';

const iso = (d: Date | null | undefined): string | null => d?.toISOString() ?? null;

@Injectable()
export class AdminPeopleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  // ---------------------------------------------------------------------------------------------- customers

  async customers(query: AdminPeopleQueryDto) {
    const limit = query.limit ?? 25;
    const search = query.search?.trim();
    const rows = await this.prisma.customer.findMany({
      where: {
        deletedAt: null,
        ...(search ? { OR: [{ fullName: { contains: search, mode: 'insensitive' } }, { user: { phone: { contains: search } } }] } : {}),
        ...(query.cursor ? olderThan(decodeCursor(query.cursor)) : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: { user: { select: { phone: true, status: true } }, _count: { select: { bookings: true, tractors: true } } },
    });
    const page = toPage(rows, limit);
    return {
      items: page.items.map((c) => ({
        id: c.id,
        fullName: c.fullName,
        phone: c.user.phone,
        status: c.user.status,
        district: c.district,
        state: c.state,
        bookingCount: c._count.bookings,
        tractorCount: c._count.tractors,
        createdAt: c.createdAt.toISOString(),
      })),
      nextCursor: page.nextCursor,
    };
  }

  async customer(id: string) {
    const c = await this.prisma.customer.findFirst({
      where: { id, deletedAt: null },
      include: {
        user: { select: { phone: true, status: true, lastLoginAt: true } },
        tractors: { where: { deletedAt: null }, include: tractorInclude, orderBy: { createdAt: 'desc' } },
        bookings: { orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, bookingNo: true, status: true, scheduledStart: true, createdAt: true } },
      },
    });
    if (!c) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'That customer was not found.' });
    const year = businessYear(new Date(), await this.settings.getInteger('business.utc_offset_minutes'));
    return {
      id: c.id,
      userId: c.userId,
      fullName: c.fullName,
      phone: c.user.phone,
      status: c.user.status,
      lastLoginAt: iso(c.user.lastLoginAt),
      addressLine: c.addressLine,
      villageTown: c.villageTown,
      district: c.district,
      state: c.state,
      pincode: c.pincode,
      createdAt: c.createdAt.toISOString(),
      tractors: c.tractors.map((t) => tractorView(t, year)),
      recentBookings: c.bookings.map((b) => ({ id: b.id, bookingNo: b.bookingNo, status: b.status, scheduledStart: iso(b.scheduledStart), createdAt: b.createdAt.toISOString() })),
    };
  }

  async setCustomerStatus(id: string, status: UserStatus, actor: AuthContext, meta: RequestMeta) {
    const customer = await this.prisma.customer.findFirst({ where: { id, deletedAt: null }, include: { user: { select: { id: true, status: true } } } });
    if (!customer) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'That customer was not found.' });
    if (customer.user.status === status) return { id, status };
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: customer.user.id }, data: { status } });
      if (status === UserStatus.SUSPENDED) {
        await tx.authSession.updateMany({ where: { userId: customer.user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      await this.audit.record(tx, {
        actor,
        meta,
        action: status === UserStatus.SUSPENDED ? 'customer.suspend' : 'customer.reactivate',
        entityType: 'customer',
        entityId: id,
        before: { status: customer.user.status },
        after: { status },
      });
    });
    return { id, status };
  }

  // ---------------------------------------------------------------------------------------------- mechanics

  private mechanicRow(m: Prisma.MechanicGetPayload<{ include: { user: { select: { phone: true; status: true } } } }>) {
    return {
      id: m.id,
      fullName: m.fullName,
      phone: m.user.phone,
      userStatus: m.user.status,
      approvalStatus: m.approvalStatus,
      isAvailable: m.isAvailable,
      availabilityUpdatedAt: iso(m.availabilityUpdatedAt),
      district: m.district,
      state: m.state,
      experienceYears: m.experienceYears,
      jobsCompleted: m.jobsCompleted,
      ratingAvg: m.ratingAvg.toString(),
      createdAt: m.createdAt.toISOString(),
    };
  }

  async mechanics(query: AdminPeopleQueryDto) {
    const limit = query.limit ?? 25;
    const search = query.search?.trim();
    const rows = await this.prisma.mechanic.findMany({
      where: {
        deletedAt: null,
        ...(query.status ? { approvalStatus: query.status } : {}),
        ...(query.onDuty === undefined ? {} : { isAvailable: query.onDuty }),
        ...(search ? { OR: [{ fullName: { contains: search, mode: 'insensitive' } }, { user: { phone: { contains: search } } }] } : {}),
        ...(query.cursor ? olderThan(decodeCursor(query.cursor)) : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: { user: { select: { phone: true, status: true } } },
    });
    const page = toPage(rows, limit);
    return { items: page.items.map((m) => this.mechanicRow(m)), nextCursor: page.nextCursor };
  }

  async mechanic(id: string) {
    const m = await this.prisma.mechanic.findFirst({
      where: { id, deletedAt: null },
      include: {
        user: { select: { phone: true, status: true } },
        mechanicSkills: { include: { serviceCategory: { select: { name: true } } } },
        mechanicServiceAreas: { where: { isActive: true } },
        mechanicDocuments: { select: { id: true, docType: true, verificationStatus: true } },
      },
    });
    if (!m) throw new NotFoundException({ code: 'MECHANIC_NOT_FOUND', message: 'That mechanic was not found.' });
    return {
      ...this.mechanicRow(m),
      addressLine: m.addressLine,
      villageTown: m.villageTown,
      pincode: m.pincode,
      workshopName: m.workshopName,
      workshopAddress: m.workshopAddress,
      rejectionReason: m.rejectionReason,
      suspensionReason: m.suspensionReason,
      reviewedAt: iso(m.reviewedAt),
      ratingCount: m.ratingCount,
      skills: m.mechanicSkills.map((s) => s.serviceCategory.name),
      serviceAreas: m.mechanicServiceAreas.map((a) => ({ label: a.label, centerLat: a.centerLat, centerLng: a.centerLng, radiusKm: a.radiusKm })),
      documents: m.mechanicDocuments,
    };
  }

  /**
   * One place for every approval move, so each is checked against the state it is allowed from and audited.
   *   approve   PENDING | UNDER_REVIEW -> APPROVED
   *   reject    PENDING | UNDER_REVIEW -> REJECTED (reason)
   *   suspend   APPROVED -> SUSPENDED (reason; goes unavailable; open offers are withdrawn)
   *   reinstate SUSPENDED -> APPROVED
   */
  async decide(
    id: string,
    action: 'approve' | 'reject' | 'suspend' | 'reinstate',
    reason: string | undefined,
    actor: AuthContext,
    meta: RequestMeta,
  ) {
    const rules = {
      approve: { from: ['PENDING', 'UNDER_REVIEW'], to: MechanicApprovalStatus.APPROVED },
      reject: { from: ['PENDING', 'UNDER_REVIEW'], to: MechanicApprovalStatus.REJECTED },
      suspend: { from: ['APPROVED'], to: MechanicApprovalStatus.SUSPENDED },
      reinstate: { from: ['SUSPENDED'], to: MechanicApprovalStatus.APPROVED },
    } as const;
    const rule = rules[action];
    const mechanic = await this.prisma.mechanic.findFirst({ where: { id, deletedAt: null } });
    if (!mechanic) throw new NotFoundException({ code: 'MECHANIC_NOT_FOUND', message: 'That mechanic was not found.' });
    if (!(rule.from as readonly string[]).includes(mechanic.approvalStatus)) {
      throw new ConflictException({
        code: 'ILLEGAL_APPROVAL_CHANGE',
        message: `A mechanic who is ${mechanic.approvalStatus.toLowerCase()} cannot be ${action === 'reinstate' ? 'reinstated' : action + 'd'}.`,
      });
    }
    await this.prisma.$transaction(async (tx) => {
      // Compare-and-set on the status we read: two admins clicking at once cannot both win.
      const changed = await tx.mechanic.updateMany({
        where: { id, approvalStatus: mechanic.approvalStatus },
        data: {
          approvalStatus: rule.to,
          reviewedById: actor.userId,
          reviewedAt: new Date(),
          rejectionReason: action === 'reject' ? reason : action === 'approve' ? null : undefined,
          suspensionReason: action === 'suspend' ? reason : action === 'reinstate' ? null : undefined,
          ...(rule.to === MechanicApprovalStatus.APPROVED ? {} : { isAvailable: false, availabilityUpdatedAt: new Date() }),
        },
      });
      if (changed.count === 0) throw new ConflictException({ code: 'MECHANIC_CHANGED', message: 'Someone else just changed this mechanic. Reload and try again.' });
      if (rule.to !== MechanicApprovalStatus.APPROVED) {
        await tx.bookingAssignment.updateMany({ where: { mechanicId: id, status: 'OFFERED' }, data: { status: 'CANCELLED', respondedAt: new Date() } });
      }
      await this.audit.record(tx, {
        actor,
        meta,
        action: `mechanic.${action}`,
        entityType: 'mechanic',
        entityId: id,
        before: { approvalStatus: mechanic.approvalStatus },
        after: { approvalStatus: rule.to, ...(reason ? { reason } : {}) },
      });
    });
    return this.mechanic(id);
  }
}
