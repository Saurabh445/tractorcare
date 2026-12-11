import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { tractorName } from './campaigns.service.js';
import type { TractorSearchDto } from './messaging.dto.js';
import { tractorFilterWhere } from './messaging-rules.js';

const PAGE = 25;

/** What the dashboard needs to choose an audience: tractors by their technical facts, customers, parts, the catalogue. */
@Injectable()
export class LookupService {
  constructor(private readonly prisma: PrismaService) {}

  async tractors(q: TractorSearchDto) {
    const where: Prisma.TractorWhereInput = {
      AND: [
        tractorFilterWhere({
          brandIds: q.brandId ? [q.brandId] : undefined,
          modelIds: q.modelId ? [q.modelId] : undefined,
          variantIds: q.variantId ? [q.variantId] : undefined,
          hpMin: q.hpMin,
          hpMax: q.hpMax,
          yearFrom: q.yearFrom,
          yearTo: q.yearTo,
        }),
        ...(q.q
          ? [{ OR: [{ registrationNumber: { contains: q.q, mode: 'insensitive' as const } }, { customer: { fullName: { contains: q.q, mode: 'insensitive' as const } } }, { customer: { user: { phone: { contains: q.q } } } }] }]
          : []),
      ],
    };
    const page = q.page ?? 1;
    const [total, rows] = await Promise.all([
      this.prisma.tractor.count({ where }),
      this.prisma.tractor.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * PAGE,
        take: PAGE,
        select: {
          id: true,
          brandOther: true,
          modelOther: true,
          registrationNumber: true,
          manufacturingYear: true,
          purchaseYear: true,
          engineHours: true,
          driveType: true,
          tractorModelId: true,
          tractorModel: { select: { name: true, horsepower: true, brand: { select: { name: true } } } },
          tractorVariant: { select: { name: true, spec: { select: { engineHp: true, isVerified: true } } } },
          customer: { select: { id: true, fullName: true, user: { select: { phone: true, notificationPreference: true } } } },
          _count: { select: { serviceRecords: true } },
        },
      }),
    ]);
    return {
      total,
      page,
      pageSize: PAGE,
      items: rows.map((t) => ({
        id: t.id,
        name: tractorName(t),
        variant: t.tractorVariant?.name ?? null,
        inCatalogue: t.tractorModelId !== null,
        horsepower: t.tractorModel?.horsepower ?? (t.tractorVariant?.spec?.engineHp ? Number(t.tractorVariant.spec.engineHp) : null),
        specVerified: t.tractorVariant?.spec?.isVerified ?? false,
        year: t.manufacturingYear ?? t.purchaseYear,
        engineHours: Number(t.engineHours),
        driveType: t.driveType,
        registration: t.registrationNumber,
        serviceRecords: t._count.serviceRecords,
        customer: { id: t.customer.id, name: t.customer.fullName, phone: t.customer.user.phone },
        preferences: { promotional: t.customer.user.notificationPreference?.promotional ?? true, maintenance: t.customer.user.notificationPreference?.maintenance ?? true },
      })),
    };
  }

  async customers(q?: string) {
    const rows = await this.prisma.customer.findMany({
      where: { deletedAt: null, user: { status: 'ACTIVE', deletedAt: null }, ...(q ? { OR: [{ fullName: { contains: q, mode: 'insensitive' } }, { user: { phone: { contains: q } } }] } : {}) },
      orderBy: { fullName: 'asc' },
      take: 30,
      select: { id: true, fullName: true, villageTown: true, district: true, user: { select: { phone: true } }, _count: { select: { tractors: { where: { deletedAt: null } } } } },
    });
    return { items: rows.map((c) => ({ id: c.id, name: c.fullName, phone: c.user.phone, place: [c.villageTown, c.district].filter(Boolean).join(', ') || null, tractors: c._count.tractors })) };
  }

  async parts(q?: string) {
    const rows = await this.prisma.sparePart.findMany({
      where: { isActive: true, deletedAt: null, ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { partNumber: { contains: q, mode: 'insensitive' } }, { brand: { contains: q, mode: 'insensitive' } }] } : {}) },
      orderBy: { name: 'asc' },
      take: 30,
      select: { id: true, name: true, brand: true, partNumber: true, referencePrice: true, filterEntry: { select: { verificationStatus: true, modelsText: true, _count: { select: { fitments: { where: { tier: 'EXACT' } } } } } }, _count: { select: { fitments: true } } },
    });
    return {
      items: rows.map((p) => ({
        id: p.id,
        name: p.name,
        brand: p.brand,
        partNumber: p.partNumber,
        price: p.referencePrice ? Number(p.referencePrice) : null,
        verified: p.filterEntry?.verificationStatus === 'VERIFIED',
        listedFor: p.filterEntry?.modelsText ?? null,
        exactFitments: p._count.fitments + (p.filterEntry?._count.fitments ?? 0),
      })),
    };
  }

  /** Brands, their models (with horsepower) and variants: for the audience filters. */
  async catalogue() {
    const brands = await this.prisma.tractorBrand.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, tractorModels: { where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, horsepower: true, variants: { where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } } } } },
    });
    return { brands: brands.map((b) => ({ id: b.id, name: b.name, models: b.tractorModels })) };
  }

  /** The figures on top of the messaging page. */
  async overview() {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const [byStatus, pendingSuggestions, totals, byCategory, pushOwed] = await Promise.all([
      this.prisma.notificationCampaign.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.maintenanceSuggestion.count({ where: { status: 'PENDING' } }),
      this.prisma.$queryRaw<{ sent: bigint; delivered: bigint; read: bigint; clicked: bigint }[]>`
        SELECT count(*) AS sent, count(n.delivered_at) AS delivered, count(n.read_at) AS read, count(n.clicked_at) AS clicked
          FROM notifications n JOIN users u ON u.id = n.user_id
         WHERE u.role = 'CUSTOMER' AND n.created_at >= ${since}`,
      this.prisma.$queryRaw<{ category: string; sent: bigint; read: bigint }[]>`
        SELECT n.category::text AS category, count(*) AS sent, count(n.read_at) AS read
          FROM notifications n JOIN users u ON u.id = n.user_id
         WHERE u.role = 'CUSTOMER' AND n.created_at >= ${since}
         GROUP BY n.category ORDER BY count(*) DESC`,
      this.prisma.notification.count({ where: { pushState: 'PENDING' } }),
    ]);
    const t = totals[0]!;
    return {
      campaigns: Object.fromEntries(byStatus.map((c) => [c.status, c._count._all])),
      pendingSuggestions,
      last30Days: { sent: Number(t.sent), delivered: Number(t.delivered), read: Number(t.read), clicked: Number(t.clicked), byCategory: byCategory.map((c) => ({ category: c.category, sent: Number(c.sent), read: Number(c.read) })) },
      push: { pending: pushOwed },
    };
  }
}
