import { Injectable, NotFoundException } from '@nestjs/common';
import { fmt } from '../../common/money.js';
import { decodeCursor, olderThan, toPage } from '../../common/pagination/cursor.js';
import { businessYear, tractorAgeYears } from '../../common/tractor-age.js';
import { BookingStatus, Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SettingsService } from '../platform-settings/settings.service.js';
import { IntelligenceService } from '../tractor-intelligence/intelligence.service.js';
import { TractorsService, type TechnicalSheet } from '../tractors/tractors.service.js';
import { customerCanAddPhotos, mechanicPhotoPurposes } from './booking-photos.js';
import { MECHANIC_ACTIVE } from './booking-state.js';
import { buildTracker } from './booking-tracker.js';
import { CompletionCodeService } from './completion-code.service.js';
import { REQUEST_KIND_LABEL } from './request-kind.js';

/** Who is looking decides what they may see: a mechanic only learns the customer's phone once the job is theirs. */
export type Viewer = { kind: 'customer'; customerId: string } | { kind: 'mechanic'; mechanicId: string } | { kind: 'admin' };

const iso = (d: Date | null | undefined): string | null => d?.toISOString() ?? null;

const detailInclude = {
  customer: { include: { user: { select: { phone: true } } } },
  tractor: { include: { tractorModel: { include: { brand: true } }, tractorVariant: true, tractorDocuments: { where: { docType: 'PHOTO' as const }, orderBy: { createdAt: 'desc' as const }, take: 1 } } },
  timeSlot: true,
  bookingServices: true,
  currentMechanic: { include: { user: { select: { phone: true } } } },
  // Every quotation that has left DRAFT: the agreed price and the mechanic's estimates (sent, approved, declined, replaced).
  quotations: { where: { status: { in: ['SENT' as const, 'APPROVED' as const, 'REJECTED' as const, 'SUPERSEDED' as const, 'EXPIRED' as const] } }, orderBy: { createdAt: 'asc' as const }, include: { quotationItems: { orderBy: { lineNo: 'asc' as const } } } },
  jobRecord: { include: { partsUsages: { orderBy: { createdAt: 'asc' as const } }, jobActivities: { orderBy: { occurredAt: 'asc' as const } } } },
  invoices: { where: { status: 'ISSUED' as const }, include: { invoiceItems: { orderBy: { lineNo: 'asc' as const } } } },
  payments: { orderBy: { createdAt: 'asc' as const } },
  jobStatusHistories: { orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }] },
  attachments: { where: { kind: 'PHOTO' as const }, orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }], include: { file: { select: { uploadedBy: { select: { role: true } } } } } },
  bookingAssignments: { orderBy: { createdAt: 'asc' as const }, include: { mechanic: { select: { fullName: true } } } },
  review: true,
} satisfies Prisma.BookingInclude;

type DetailRow = Prisma.BookingGetPayload<{ include: typeof detailInclude }>;

const summaryInclude = {
  customer: { select: { fullName: true } },
  tractor: { include: { tractorModel: { include: { brand: true } } } },
  timeSlot: { select: { label: true } },
  bookingServices: { select: { serviceNameSnapshot: true } },
  currentMechanic: { select: { fullName: true } },
  quotations: { where: { status: 'APPROVED' as const, kind: { in: ['STANDARD' as const, 'CUSTOM' as const] } }, take: 1, select: { grandTotal: true } },
  invoices: { where: { status: 'ISSUED' as const }, select: { invoiceNo: true, grandTotal: true } },
} satisfies Prisma.BookingInclude;
type SummaryRow = Prisma.BookingGetPayload<{ include: typeof summaryInclude }>;

function tractorName(t: { tractorModel: { name: string; brand: { name: string } } | null; brandOther: string | null; modelOther: string | null }): string {
  const brand = t.tractorModel?.brand.name ?? t.brandOther ?? 'Tractor';
  return `${brand} ${t.tractorModel?.name ?? t.modelOther ?? ''}`.trim();
}

@Injectable()
export class BookingViewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CompletionCodeService,
    private readonly settings: SettingsService,
    private readonly tractors: TractorsService,
    private readonly intelligence: IntelligenceService,
  ) {}

  /** Throws 404 (never 403) for a booking the viewer may not see, so ids cannot be probed. */
  async detail(bookingId: string, viewer: Viewer) {
    const row = await this.prisma.booking.findUnique({ where: { id: bookingId }, include: detailInclude });
    const hidden = () => new NotFoundException({ code: 'BOOKING_NOT_FOUND', message: 'That booking was not found.' });
    if (!row) throw hidden();
    if (viewer.kind === 'customer' && row.customerId !== viewer.customerId) throw hidden();
    if (viewer.kind === 'mechanic') {
      const involved = row.currentMechanicId === viewer.mechanicId || row.bookingAssignments.some((a) => a.mechanicId === viewer.mechanicId);
      if (!involved) throw hidden();
    }
    // The customer knows their own tractor; the people doing or arranging the work get its full technical sheet.
    const sheet = viewer.kind === 'customer' ? null : await this.tractors.technicalSheet(this.prisma, row.tractor);
    const year = businessYear(new Date(), await this.settings.getInteger('business.utc_offset_minutes'));
    // The people doing or arranging the work also get the tractor's Tractor Intelligence profile (fluids, filters, reminders, history).
    const intelligence = viewer.kind === 'customer' ? null : await this.intelligence.profileForTractor(this.prisma, row.tractor.id);
    const view = { ...this.build(row, viewer, sheet, year), tractorIntelligence: intelligence };
    // Only the dashboard needs this: it decides whether "Search again" (automatic offers) makes sense. Same rule as DispatchService.mode().
    if (viewer.kind !== 'admin') return view;
    const mode = await this.settings.getOptionalString('dispatch.mode');
    return { ...view, dispatchMode: mode === 'automatic' ? ('automatic' as const) : ('manual' as const) };
  }

  private build(row: DetailRow, viewer: Viewer, sheet: TechnicalSheet | null, currentYear: number) {
    const isMyActiveJob = viewer.kind === 'mechanic' && row.currentMechanicId === viewer.mechanicId && MECHANIC_ACTIVE.includes(row.status);
    const showCustomerContact = viewer.kind === 'admin' || viewer.kind === 'customer' || isMyActiveJob;
    // Before the job is theirs, a mechanic sees the place and the work, not who is asking.
    const showCustomerAtAll = viewer.kind !== 'mechanic' || row.currentMechanicId === viewer.mechanicId;

    // The mechanic's number is shared with the customer only while the job is live; admins always see it.
    const showMechanicPhone = viewer.kind === 'admin' || (viewer.kind === 'customer' && MECHANIC_ACTIVE.includes(row.status));

    // The agreed price is the newest approved quotation of the base kinds; estimates are listed separately.
    const quote = [...row.quotations].reverse().find((q) => q.status === 'APPROVED' && (q.kind === 'STANDARD' || q.kind === 'CUSTOM'));
    const estimateRows = row.quotations.filter((q) => q.kind === 'CUSTOM' || q.kind === 'ADDITIONAL_WORK');
    const invoice = row.invoices[0];
    const job = row.jobRecord;
    const activePayments = row.payments.filter((p) => p.status !== 'FAILED' && p.status !== 'CANCELLED');
    const payment = activePayments.at(-1);

    let completionCode: string | undefined;
    if (viewer.kind === 'customer' && row.status === BookingStatus.COMPLETION_PENDING && job?.completionCodeExpiresAt && job.completionCodeExpiresAt > new Date()) {
      completionCode = this.codes.codeFor(job.id, job.completionCodeExpiresAt);
    }

    return {
      id: row.id,
      bookingNo: row.bookingNo,
      status: row.status,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      scheduledStart: iso(row.scheduledStart),
      scheduledEnd: iso(row.scheduledEnd),
      timeSlot: row.timeSlot ? { id: row.timeSlot.id, label: row.timeSlot.label } : null,
      serviceAddress: row.serviceAddress,
      serviceLat: row.serviceLat,
      serviceLng: row.serviceLng,
      requestKind: row.requestKind,
      requestLabel: REQUEST_KIND_LABEL[row.requestKind],
      type: row.type,
      customerNotes: row.customerNotes,
      tractor: {
        id: row.tractor.id,
        displayName: tractorName(row.tractor),
        registrationNumber: row.tractor.registrationNumber,
        horsepower: row.tractor.tractorModel?.horsepower ?? null,
        variantName: row.tractor.tractorVariant?.name ?? null,
        // 2WD or 4WD as the customer chose it (or as the catalogue version says): the customer is told "the mechanic needs to know".
        driveType: row.tractor.driveType ?? row.tractor.tractorVariant?.driveType ?? null,
        manufacturingYear: row.tractor.manufacturingYear,
        purchaseYear: row.tractor.purchaseYear,
        ageYears: tractorAgeYears(row.tractor.purchaseYear, currentYear),
        engineHours: row.tractor.engineHours.toString(),
        // The customer's own photo: a mechanic gets it only once the job is theirs.
        photoUrl: showCustomerAtAll && row.tractor.tractorDocuments[0] ? `/files/${row.tractor.tractorDocuments[0].fileId}` : null,
      },
      /** Full specification and compatible spare parts. Not sent to the customer. */
      technicalSheet: sheet,
      services: row.bookingServices.map((s) => ({ id: s.serviceId, name: s.serviceNameSnapshot })),
      customer: showCustomerAtAll ? { id: row.customer.id, fullName: row.customer.fullName, phone: showCustomerContact ? row.customer.user.phone : null } : null,
      mechanic: row.currentMechanic
        ? {
            id: row.currentMechanic.id,
            fullName: row.currentMechanic.fullName,
            phone: showMechanicPhone ? row.currentMechanic.user.phone : null,
            ratingAvg: row.currentMechanic.ratingAvg.toString(),
            ratingCount: row.currentMechanic.ratingCount,
            jobsCompleted: row.currentMechanic.jobsCompleted,
          }
        : null,
      quote: quote
        ? {
            id: quote.id,
            status: quote.status,
            subtotal: fmt(quote.subtotal),
            discountTotal: fmt(quote.discountTotal),
            taxTotal: fmt(quote.taxTotal),
            grandTotal: fmt(quote.grandTotal),
            lines: quote.quotationItems.map((i) => ({
              lineNo: i.lineNo,
              itemType: i.itemType,
              description: i.description,
              quantity: i.quantity.toString(),
              unitPrice: fmt(i.unitPrice),
              taxAmount: fmt(i.taxAmount),
              lineTotal: fmt(i.lineTotal),
            })),
          }
        : null,
      parts: (job?.partsUsages ?? []).map((p) => ({
        id: p.id,
        name: p.nameSnapshot,
        quantity: p.quantity.toString(),
        unitPrice: fmt(p.unitPrice),
        lineTotal: fmt(p.quantity.mul(p.unitPrice)),
        source: p.source,
        status: p.status,
        flagReason: p.flagReason,
      })),
      job: job
        ? {
            enRouteAt: iso(job.enRouteAt),
            arrivedAt: iso(job.arrivedAt),
            startedAt: iso(job.startedAt),
            completedAt: iso(job.completedAt),
            workSummary: job.workSummary,
            engineHoursAtService: job.engineHoursAtService?.toString() ?? null,
            customerAckMethod: job.customerAckMethod,
            mechanicConfirmedAt: iso(job.mechanicConfirmedAt),
            mechanicConfirmNote: job.mechanicConfirmNote,
            inspectionStartedAt: iso(job.inspectionStartedAt),
            inspectionSummary: job.inspectionSummary,
            faultyComponents: Array.isArray(job.faultyComponents) ? job.faultyComponents : [],
            inspectionChecklist: Array.isArray(job.inspectionChecklist) ? job.inspectionChecklist : [],
            // Where the mechanic is, only while they are on the way and the point is recent (a phone that went quiet
            // for 15 minutes is not shown as if it were live).
            liveLocation:
              row.status === BookingStatus.EN_ROUTE && job.liveAt && job.liveLat !== null && job.liveLng !== null && Date.now() - job.liveAt.getTime() < 15 * 60_000
                ? { lat: job.liveLat, lng: job.liveLng, accuracyM: job.liveAccuracyM, at: job.liveAt.toISOString() }
                : null,
            progress: job.jobActivities.map((a) => ({ id: a.id, note: a.description, at: a.occurredAt.toISOString() })),
          }
        : null,
      estimates: estimateRows.map((q) => ({
        id: q.id,
        kind: q.kind,
        status: q.status,
        revisionNo: q.revisionNo,
        notes: q.notes,
        subtotal: fmt(q.subtotal),
        taxTotal: fmt(q.taxTotal),
        grandTotal: fmt(q.grandTotal),
        sentAt: iso(q.sentAt),
        decidedAt: iso(q.decidedAt),
        decisionNote: q.decisionNote,
        lines: q.quotationItems.map((i) => ({ lineNo: i.lineNo, itemType: i.itemType, description: i.description, quantity: i.quantity.toString(), unitPrice: fmt(i.unitPrice), taxAmount: fmt(i.taxAmount), lineTotal: fmt(i.lineTotal) })),
      })),
      tracker: buildTracker({
        status: row.status,
        createdAt: row.createdAt,
        hasMechanic: row.currentMechanicId !== null,
        history: row.jobStatusHistories.map((h) => ({ status: h.toStatus, at: h.createdAt })),
        mechanicConfirmedAt: job?.mechanicConfirmedAt ?? null,
        enRouteAt: job?.enRouteAt ?? null,
        arrivedAt: job?.arrivedAt ?? null,
        inspectionStartedAt: job?.inspectionStartedAt ?? null,
        startedAt: job?.startedAt ?? null,
        completedAt: job?.completedAt ?? null,
        latestEstimateStatus: ((): 'SENT' | 'APPROVED' | 'REJECTED' | null => {
          const last = estimateRows.at(-1);
          return last && (last.status === 'SENT' || last.status === 'APPROVED' || last.status === 'REJECTED') ? last.status : null;
        })(),
        firstEstimateSentAt: estimateRows.find((q) => q.sentAt)?.sentAt ?? null,
        firstEstimateApprovedAt: estimateRows.find((q) => q.status === 'APPROVED')?.decidedAt ?? null,
        hasInvoice: invoice !== undefined,
        invoiceIssuedAt: invoice?.issuedAt ?? null,
        paid: payment?.status === 'SUCCEEDED',
        paidAt: payment?.status === 'SUCCEEDED' ? payment.paidAt : null,
      }),
      completionCode,
      invoice: invoice
        ? {
            id: invoice.id,
            invoiceNo: invoice.invoiceNo,
            status: invoice.status,
            issuedAt: invoice.issuedAt.toISOString(),
            subtotal: fmt(invoice.subtotal),
            discountTotal: fmt(invoice.discountTotal),
            taxTotal: fmt(invoice.taxTotal),
            grandTotal: fmt(invoice.grandTotal),
            lines: invoice.invoiceItems.map((i) => ({
              lineNo: i.lineNo,
              itemType: i.itemType,
              description: i.description,
              quantity: i.quantity.toString(),
              unitPrice: fmt(i.unitPrice),
              taxAmount: fmt(i.taxAmount),
              lineTotal: fmt(i.lineTotal),
            })),
          }
        : null,
      payment: payment
        ? { id: payment.id, method: payment.method, status: payment.status, amount: fmt(payment.amount), isSimulated: payment.isSimulated, paidAt: iso(payment.paidAt) }
        : null,
      // Pictures: the customer's of the problem, the mechanic's before / inspection / progress / after. A mechanic sees them once the job is theirs.
      photos: showCustomerAtAll
        ? row.attachments.map((a) => ({
            id: a.id,
            url: `/files/${a.fileId}`,
            purpose: a.purpose,
            caption: a.caption,
            by: a.file.uploadedBy?.role === 'MECHANIC' ? 'MECHANIC' : a.file.uploadedBy?.role === 'CUSTOMER' ? 'CUSTOMER' : 'ADMIN',
            at: a.createdAt.toISOString(),
          }))
        : [],
      // What this viewer may add right now (the apps show only these buttons).
      photoPurposes: viewer.kind === 'mechanic' && row.currentMechanicId === viewer.mechanicId ? mechanicPhotoPurposes(row.status) : [],
      canAddPhotos: viewer.kind === 'customer' && customerCanAddPhotos(row.status),
      // The owner's rating of the job. A hidden one is shown only to admins (and to the owner who wrote it).
      review:
        row.review && (row.review.status === 'VISIBLE' || viewer.kind !== 'mechanic')
          ? { rating: row.review.rating, tags: row.review.tags, comment: row.review.comment, status: row.review.status, at: row.review.createdAt.toISOString() }
          : null,
      canReview: viewer.kind === 'customer' && row.status === BookingStatus.COMPLETED && row.currentMechanicId !== null && !row.review,
      timeline: row.jobStatusHistories.map((h) => ({ status: h.toStatus, at: h.createdAt.toISOString(), actorRole: h.actorRole, reason: h.reason })),
      cancellation: row.status === BookingStatus.CANCELLED ? { by: row.cancelledBy, reason: row.cancelReason, at: iso(row.cancelledAt) } : null,
      ...(viewer.kind === 'admin'
        ? {
            assignments: row.bookingAssignments.map((a) => ({
              id: a.id,
              mechanicId: a.mechanicId,
              mechanicName: a.mechanic.fullName,
              status: a.status,
              offeredAt: a.offeredAt.toISOString(),
              expiresAt: a.expiresAt.toISOString(),
              respondedAt: iso(a.respondedAt),
              rejectReason: a.rejectReason,
              assignedByAdmin: a.assignedById !== null,
            })),
            payments: row.payments.map((p) => ({ id: p.id, method: p.method, provider: p.provider, status: p.status, amount: fmt(p.amount), isSimulated: p.isSimulated, paidAt: iso(p.paidAt) })),
          }
        : {}),
    };
  }

  private summary(row: SummaryRow, viewer: Viewer['kind']) {
    const quoted = row.quotations[0]?.grandTotal;
    const invoice = row.invoices[0];
    return {
      id: row.id,
      bookingNo: row.bookingNo,
      status: row.status,
      requestKind: row.requestKind,
      requestLabel: REQUEST_KIND_LABEL[row.requestKind],
      createdAt: row.createdAt.toISOString(),
      scheduledStart: iso(row.scheduledStart),
      scheduledEnd: iso(row.scheduledEnd),
      slotLabel: row.timeSlot?.label ?? null,
      serviceAddress: row.serviceAddress,
      tractorName: tractorName(row.tractor),
      services: row.bookingServices.map((s) => s.serviceNameSnapshot),
      customerName: viewer === 'customer' ? null : row.customer.fullName,
      mechanicName: row.currentMechanic?.fullName ?? null,
      quotedTotal: quoted ? fmt(quoted) : null,
      invoiceNo: invoice?.invoiceNo ?? null,
      invoiceTotal: invoice ? fmt(invoice.grandTotal) : null,
    };
  }

  async list(where: Prisma.BookingWhereInput, options: { cursor?: string; limit: number; viewer: Viewer['kind'] }) {
    const rows = await this.prisma.booking.findMany({
      where: { AND: [where, options.cursor ? olderThan(decodeCursor(options.cursor)) : {}] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: options.limit + 1,
      include: summaryInclude,
    });
    const page = toPage(rows, options.limit);
    return { items: page.items.map((r) => this.summary(r, options.viewer)), nextCursor: page.nextCursor };
  }
}
