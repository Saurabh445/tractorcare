import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { financialYear, pad } from '../../common/business-time.js';
import { lineAmounts, ZERO, totalsOf, type LineAmounts, type Money } from '../../common/money.js';
import { SequenceService } from '../../common/sequence.service.js';
import { PartsUsageStatus, QuotationItemType, type Invoice } from '../../generated/prisma/client.js';
import type { DbClient } from '../../prisma/prisma.service.js';
import { SettingsService } from '../platform-settings/settings.service.js';

export interface IssuedInvoice {
  invoice: Invoice;
  grandTotal: Money;
  /** Pre-tax amount of the service and labour lines: what commission "LABOUR_AND_SERVICE" is charged on. */
  serviceAndLabourBase: Money;
  /** Pre-tax amount of the parts lines. */
  partsBase: Money;
}

/**
 * Builds the invoice for a finished booking, on the server, from records only: the quotation the customer approved
 * plus the parts the customer approved. The mechanic never types a total. Everything shown on it (who, what,
 * tractor) is copied in as a snapshot, so later edits to profiles or prices cannot change an issued invoice.
 */
@Injectable()
export class InvoiceService {
  constructor(
    private readonly settings: SettingsService,
    private readonly sequences: SequenceService,
  ) {}

  async issue(tx: DbClient, bookingId: string, now: Date): Promise<IssuedInvoice> {
    const booking = await tx.booking.findUniqueOrThrow({
      where: { id: bookingId },
      include: {
        customer: { include: { user: { select: { phone: true } } } },
        tractor: { include: { tractorModel: { include: { brand: true } } } },
        currentMechanic: { include: { user: { select: { phone: true } } } },
        quotations: { where: { status: 'APPROVED' }, orderBy: { createdAt: 'asc' }, include: { quotationItems: { orderBy: { lineNo: 'asc' }, include: { service: { select: { sacCode: true } } } } } },
        jobRecord: { include: { partsUsages: { where: { status: { in: [PartsUsageStatus.APPROVED, PartsUsageStatus.INSTALLED] } }, orderBy: { createdAt: 'asc' } } } },
      },
    });
    // What is billed: the agreed price (the booking's own priced quotation, or the estimate that replaced it when the
    // repair had no price) and every approved estimate for extra work. A declined or replaced estimate is never here.
    const base = [...booking.quotations].reverse().find((q) => q.kind === 'STANDARD' || q.kind === 'CUSTOM');
    const extras = booking.quotations.filter((q) => q.kind === 'ADDITIONAL_WORK');
    const quotation = base;
    if (!quotation || !booking.currentMechanic) {
      throw new InternalServerErrorException({ code: 'INVOICE_INPUTS_MISSING', message: 'This booking has no approved quotation or no mechanic, so no invoice can be built.' });
    }

    type Row = {
      itemType: QuotationItemType;
      description: string;
      hsnSac: string | null;
      quantity: Money;
      unitPrice: Money;
      discount: Money;
      taxRate: Money;
      quotationItemId: string | null;
      partsUsageId: string | null;
      amounts: LineAmounts;
    };
    const rows: Row[] = [
      ...[quotation, ...extras].flatMap((q) => q.quotationItems).map((i): Row => ({
        itemType: i.itemType,
        description: i.description,
        hsnSac: i.service?.sacCode ?? null,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        discount: i.discount,
        taxRate: i.taxRate,
        quotationItemId: i.id,
        partsUsageId: null,
        amounts: lineAmounts({ unitPrice: i.unitPrice, quantity: i.quantity, discount: i.discount, taxRatePercent: i.taxRate }),
      })),
      // Parts added on the job are billed only because the customer approved each one (the database also refuses
      // an approved part without a recorded basis). Their tax is not known per part yet, so none is added.
      ...(booking.jobRecord?.partsUsages ?? []).map((p): Row => ({
        itemType: QuotationItemType.PART,
        description: p.nameSnapshot,
        hsnSac: null,
        quantity: p.quantity,
        unitPrice: p.unitPrice,
        discount: ZERO,
        taxRate: ZERO,
        quotationItemId: null,
        partsUsageId: p.id,
        amounts: lineAmounts({ unitPrice: p.unitPrice, quantity: p.quantity }),
      })),
    ];
    const totals = totalsOf(rows.map((r) => r.amounts));
    const preTax = (r: Row) => r.amounts.gross.minus(r.amounts.discount);
    const serviceAndLabourBase = rows.filter((r) => r.itemType === QuotationItemType.SERVICE || r.itemType === QuotationItemType.LABOUR).reduce((a, r) => a.plus(preTax(r)), ZERO);
    const partsBase = rows.filter((r) => r.itemType === QuotationItemType.PART).reduce((a, r) => a.plus(preTax(r)), ZERO);

    const offset = await this.settings.getInteger('business.utc_offset_minutes', tx);
    const fy = financialYear(now, offset);
    const invoiceNo = `INV/${fy}/${pad(await this.sequences.next(tx, `INVOICE:${fy}`))}`;

    const [brandName, legalName, address, taxId] = await Promise.all([
      this.settings.getString('brand.name', tx),
      this.settings.getOptionalString('invoice.issuer_legal_name', tx),
      this.settings.getOptionalString('invoice.issuer_address', tx),
      this.settings.getOptionalString('invoice.issuer_tax_id', tx),
    ]);
    const t = booking.tractor;
    const invoice = await tx.invoice.create({
      data: {
        invoiceNo,
        bookingId,
        issuedAt: now,
        customerSnapshot: { name: booking.customer.fullName, phone: booking.customer.user.phone, address: booking.serviceAddress },
        tractorSnapshot: {
          name: `${t.tractorModel?.brand.name ?? t.brandOther ?? ''} ${t.tractorModel?.name ?? t.modelOther ?? ''}`.trim(),
          registrationNumber: t.registrationNumber,
        },
        mechanicSnapshot: { name: booking.currentMechanic.fullName, phone: booking.currentMechanic.user.phone },
        // Issuer details are business facts the owner must provide. Until they do, the invoice says so rather
        // than inventing a legal name or tax number.
        issuerSnapshot: { brandName, legalName, address, taxId, note: legalName && taxId ? null : 'Issuer legal details are not configured yet.' },
        subtotal: totals.subtotal,
        discountTotal: totals.discountTotal,
        taxTotal: totals.taxTotal,
        grandTotal: totals.grandTotal,
        invoiceItems: {
          create: rows.map((r, i) => ({
            lineNo: i + 1,
            itemType: r.itemType,
            description: r.description,
            hsnSac: r.hsnSac,
            quantity: r.quantity,
            unitPrice: r.unitPrice,
            discount: r.amounts.discount,
            taxRate: r.taxRate,
            taxAmount: r.amounts.taxAmount,
            lineTotal: r.amounts.lineTotal,
            quotationItemId: r.quotationItemId,
            partsUsageId: r.partsUsageId,
          })),
        },
      },
    });
    return { invoice, grandTotal: totals.grandTotal, serviceAndLabourBase, partsBase };
  }
}
