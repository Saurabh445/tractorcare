import { Injectable, NotFoundException } from '@nestjs/common';
import { fmt } from '../../common/money.js';
import { decodeCursor, olderThan, toPage } from '../../common/pagination/cursor.js';
import { PrismaService } from '../../prisma/prisma.service.js';

@Injectable()
export class InvoiceQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: { search?: string; cursor?: string; limit?: number }) {
    const limit = query.limit ?? 25;
    const rows = await this.prisma.invoice.findMany({
      where: {
        ...(query.search ? { OR: [{ invoiceNo: { contains: query.search, mode: 'insensitive' } }, { booking: { bookingNo: { contains: query.search, mode: 'insensitive' } } }] } : {}),
        ...(query.cursor ? olderThan(decodeCursor(query.cursor)) : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: { booking: { select: { bookingNo: true, customer: { select: { fullName: true } } } }, payments: { where: { status: { in: ['RECORDED', 'SUCCEEDED'] } }, select: { status: true, method: true, isSimulated: true } } },
    });
    const page = toPage(rows, limit);
    return {
      items: page.items.map((i) => ({
        id: i.id,
        invoiceNo: i.invoiceNo,
        status: i.status,
        bookingId: i.bookingId,
        bookingNo: i.booking.bookingNo,
        customerName: i.booking.customer.fullName,
        grandTotal: fmt(i.grandTotal),
        issuedAt: i.issuedAt.toISOString(),
        paymentStatus: i.payments[0]?.status ?? 'UNPAID',
        paymentMethod: i.payments[0]?.method ?? null,
        paymentSimulated: i.payments[0]?.isSimulated ?? false,
      })),
      nextCursor: page.nextCursor,
    };
  }

  async get(id: string) {
    const i = await this.prisma.invoice.findUnique({
      where: { id },
      include: { booking: { select: { bookingNo: true } }, invoiceItems: { orderBy: { lineNo: 'asc' } }, payments: { orderBy: { createdAt: 'asc' } } },
    });
    if (!i) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'That invoice was not found.' });
    return {
      id: i.id,
      invoiceNo: i.invoiceNo,
      status: i.status,
      bookingId: i.bookingId,
      bookingNo: i.booking.bookingNo,
      issuedAt: i.issuedAt.toISOString(),
      customer: i.customerSnapshot,
      tractor: i.tractorSnapshot,
      mechanic: i.mechanicSnapshot,
      issuer: i.issuerSnapshot,
      subtotal: fmt(i.subtotal),
      discountTotal: fmt(i.discountTotal),
      taxTotal: fmt(i.taxTotal),
      grandTotal: fmt(i.grandTotal),
      lines: i.invoiceItems.map((l) => ({
        lineNo: l.lineNo,
        itemType: l.itemType,
        description: l.description,
        hsnSac: l.hsnSac,
        quantity: l.quantity.toString(),
        unitPrice: fmt(l.unitPrice),
        discount: fmt(l.discount),
        taxRate: l.taxRate.toString(),
        taxAmount: fmt(l.taxAmount),
        lineTotal: fmt(l.lineTotal),
      })),
      payments: i.payments.map((p) => ({ id: p.id, method: p.method, provider: p.provider, status: p.status, amount: fmt(p.amount), isSimulated: p.isSimulated, paidAt: p.paidAt?.toISOString() ?? null })),
    };
  }
}
