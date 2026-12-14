import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { ComplaintStatus, UserRole, type Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import type { AdminComplaintQueryDto, AdminComplaintUpdateDto, RaiseComplaintDto } from './dto/account.dto.js';

const include = {
  booking: { select: { id: true, bookingNo: true } },
  raisedBy: { select: { id: true, role: true, phone: true, customer: { select: { fullName: true } }, mechanic: { select: { fullName: true } } } },
} satisfies Prisma.ComplaintInclude;
type Row = Prisma.ComplaintGetPayload<{ include: typeof include }>;

const CLOSED: ComplaintStatus[] = [ComplaintStatus.RESOLVED, ComplaintStatus.REJECTED, ComplaintStatus.CLOSED];

/** What the person who raised it sees. */
function mineView(c: Row) {
  return {
    id: c.id,
    kind: c.kind,
    subject: c.subject,
    description: c.description,
    status: c.status,
    isOpen: !CLOSED.includes(c.status),
    resolution: c.resolution,
    bookingId: c.booking?.id ?? null,
    bookingNo: c.booking?.bookingNo ?? null,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

/** What the support team sees: who raised it as well, and their own notes. */
function adminView(c: Row) {
  return {
    ...mineView(c),
    priority: c.priority,
    adminNotes: c.adminNotes,
    resolvedAt: c.resolvedAt?.toISOString() ?? null,
    raisedBy: {
      userId: c.raisedBy.id,
      role: c.raisedBy.role,
      phone: c.raisedBy.phone,
      name: c.raisedBy.customer?.fullName ?? c.raisedBy.mechanic?.fullName ?? null,
    },
  };
}

/** "Raise a complaint" from Help & Support in both apps, and the support queue in the dashboard. */
@Injectable()
export class ComplaintsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async mine(auth: AuthContext) {
    const rows = await this.prisma.complaint.findMany({ where: { raisedById: auth.userId }, include, orderBy: { createdAt: 'desc' }, take: 50 });
    return rows.map(mineView);
  }

  async raise(auth: AuthContext, dto: RaiseComplaintDto, meta: RequestMeta) {
    if (dto.bookingId) await this.assertBookingIsTheirs(auth, dto.bookingId);
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.complaint.create({
        data: { kind: dto.kind, raisedById: auth.userId, bookingId: dto.bookingId, subject: dto.subject, description: dto.description },
        include,
      });
      await this.audit.record(tx, { actor: auth, meta, action: 'complaint.raise', entityType: 'complaint', entityId: created.id, after: { kind: dto.kind, bookingId: dto.bookingId ?? null } });
      return created;
    });
    return mineView(row);
  }

  private async assertBookingIsTheirs(auth: AuthContext, bookingId: string): Promise<void> {
    const where: Prisma.BookingWhereInput =
      auth.role === UserRole.CUSTOMER
        ? { id: bookingId, customer: { userId: auth.userId } }
        : { id: bookingId, OR: [{ currentMechanic: { userId: auth.userId } }, { bookingAssignments: { some: { mechanic: { userId: auth.userId } } } }] };
    if (!(await this.prisma.booking.findFirst({ where, select: { id: true } }))) {
      throw new UnprocessableEntityException({ code: 'BOOKING_NOT_YOURS', message: 'That booking is not one of yours.' });
    }
  }

  async list(query: AdminComplaintQueryDto) {
    const rows = await this.prisma.complaint.findMany({
      where: query.status ? { status: query.status } : {},
      include,
      orderBy: [{ createdAt: 'desc' }],
      take: 200,
    });
    return rows.map(adminView);
  }

  async update(id: string, dto: AdminComplaintUpdateDto, actor: AuthContext, meta: RequestMeta) {
    const current = await this.prisma.complaint.findUnique({ where: { id } });
    if (!current) throw new NotFoundException({ code: 'COMPLAINT_NOT_FOUND', message: 'That complaint was not found.' });
    const closing = dto.status !== undefined && CLOSED.includes(dto.status) && !CLOSED.includes(current.status);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.complaint.update({
        where: { id },
        data: {
          status: dto.status,
          resolution: dto.resolution,
          adminNotes: dto.adminNotes,
          assignedAdminId: current.assignedAdminId ?? actor.userId,
          ...(closing ? { resolvedAt: new Date() } : {}),
          ...(dto.status !== undefined && !CLOSED.includes(dto.status) ? { resolvedAt: null } : {}),
        },
        include,
      });
      await this.audit.record(tx, { actor, meta, action: 'complaint.update', entityType: 'complaint', entityId: id, before: { status: current.status }, after: { status: updated.status, fields: Object.keys(dto) } });
      return updated;
    });
    return adminView(row);
  }
}
