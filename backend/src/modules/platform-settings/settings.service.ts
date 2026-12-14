import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthMode, type EnvironmentVariables } from '../../config/env.validation.js';
import type { PlatformSetting, User } from '../../generated/prisma/client.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import type { PublicConfigDto, SettingDto } from './dto/settings.dto.js';
import { checkSettingValue, settingDefinition, SETTING_DEFINITIONS, type SettingDefinition } from './settings.registry.js';

export const DEV_MODE_NOTICE =
  'Development mode: sign-in uses a fixed code and no SMS is sent. Not for real users.';

/**
 * Which sign-in buttons work, and the public IDs the apps hand to the Google / Apple sign-in sheets: the FIRST ID in
 * each list (Google: the Web client, used as serverClientId; Apple: the Services ID, used on Android). Public, not secret.
 */
function socialAvailability(googleIds: string | undefined, appleIds: string | undefined) {
  const first = (raw: string | undefined) => raw?.split(',').map((x) => x.trim()).find(Boolean);
  const googleClientId = first(googleIds);
  const appleServiceId = first(appleIds);
  return {
    google: Boolean(googleClientId),
    apple: Boolean(appleServiceId),
    ...(googleClientId ? { googleClientId } : {}),
    ...(appleServiceId ? { appleServiceId } : {}),
  };
}

type SettingRow = PlatformSetting & { updatedBy: Pick<User, 'email'> | null };

function toDto(definition: SettingDefinition | undefined, row: SettingRow | undefined, key: string): SettingDto {
  return {
    key,
    value: row?.value ?? null,
    isSet: row !== undefined,
    description: row?.description ?? null,
    isProvisional: row?.isProvisional ?? false,
    type: definition?.type ?? null,
    group: definition?.group ?? 'Other',
    label: definition?.label ?? key,
    editable: definition !== undefined,
    minLength: definition?.minLength ?? null,
    maxLength: definition?.maxLength ?? null,
    min: definition?.min ?? null,
    max: definition?.max ?? null,
    allowed: definition?.allowed ? [...definition.allowed] : null,
    updatedAt: row?.updatedAt.toISOString() ?? null,
    updatedByEmail: row?.updatedBy?.email ?? null,
  };
}

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  /** Every setting the platform knows about. A defined setting nobody has decided yet appears with `isSet: false`. */
  async list(): Promise<SettingDto[]> {
    const rows = await this.prisma.platformSetting.findMany({ include: { updatedBy: { select: { email: true } } } });
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const known = SETTING_DEFINITIONS.map((d) => toDto(d, byKey.get(d.key), d.key));
    const unlisted = rows
      .filter((r) => !settingDefinition(r.key))
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((r) => toDto(undefined, r, r.key));
    return [...known, ...unlisted];
  }

  async update(key: string, value: unknown, actor: AuthContext, meta: RequestMeta): Promise<SettingDto> {
    const definition = settingDefinition(key);
    if (!definition) throw new NotFoundException({ code: 'SETTING_NOT_FOUND', message: `There is no editable setting "${key}".` });

    const checked = checkSettingValue(definition, value);
    if (!checked.ok) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Request validation failed',
        errors: [{ field: 'value', messages: [`${definition.label} ${checked.reason}`] }],
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.platformSetting.findUnique({ where: { key } });
      // Saving a value is the owner deciding it, so it stops being a stand-in. A setting that was never decided
      // (no row yet) is created here.
      const row = existing
        ? await tx.platformSetting.update({
            where: { key },
            data: { value: checked.value, isProvisional: false, updatedById: actor.userId },
            include: { updatedBy: { select: { email: true } } },
          })
        : await tx.platformSetting.create({
            data: { key, value: checked.value, isProvisional: false, updatedById: actor.userId, description: definition.label },
            include: { updatedBy: { select: { email: true } } },
          });
      await this.audit.record(tx, {
        actor,
        meta,
        action: 'settings.update',
        entityType: 'platform_setting',
        entityId: row.id,
        before: existing ? { key, value: existing.value, isProvisional: existing.isProvisional } : { key, value: null },
        after: { key, value: checked.value, isProvisional: false },
      });
      return row;
    });
    return toDto(definition, updated, key);
  }

  private async raw(key: string, db: DbClient = this.prisma): Promise<PlatformSetting['value'] | undefined> {
    return (await db.platformSetting.findUnique({ where: { key } }))?.value;
  }

  private notConfigured(key: string): ServiceUnavailableException {
    return new ServiceUnavailableException({
      code: 'SETTING_NOT_CONFIGURED',
      message: `Setting "${key}" is not configured. Run the database seed or set it in the admin dashboard.`,
    });
  }

  /** Reads a text setting for another module. A missing row means the database was not seeded: fail loudly. */
  async getString(key: string, db?: DbClient): Promise<string> {
    const value = await this.raw(key, db);
    if (typeof value !== 'string') throw this.notConfigured(key);
    return value;
  }

  async getInteger(key: string, db?: DbClient): Promise<number> {
    const value = await this.raw(key, db);
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw this.notConfigured(key);
    return value;
  }

  /** For integer settings that are allowed to be unset: returns null instead of failing. */
  async getOptionalInteger(key: string, db?: DbClient): Promise<number | null> {
    const value = await this.raw(key, db);
    return typeof value === 'number' && Number.isSafeInteger(value) ? value : null;
  }

  /** For settings that are allowed to be unset: returns null instead of failing. */
  async getOptionalString(key: string, db?: DbClient): Promise<string | null> {
    const value = await this.raw(key, db);
    return typeof value === 'string' ? value : null;
  }

  async publicConfig(): Promise<PublicConfigDto> {
    const authMode = this.config.getOrThrow<AuthMode>('AUTH_MODE');
    const devMode = authMode === AuthMode.Dev;
    return {
      brandName: await this.getString('brand.name'),
      authMode,
      devMode,
      paymentsMode: this.config.getOrThrow('PAYMENTS_MODE'),
      ...(devMode ? { devNotice: DEV_MODE_NOTICE } : {}),
      // Which sign-in buttons work. The apps show both either way and explain when one is not set up yet.
      socialSignIn: socialAvailability(
        this.config.get<string | undefined>('GOOGLE_OAUTH_CLIENT_IDS'),
        this.config.get<string | undefined>('APPLE_CLIENT_IDS'),
      ),
      // Help & Support and About in the apps. null: not set up yet, and the apps say so instead of guessing.
      support: {
        phone: await this.getOptionalString('support.phone'),
        whatsapp: await this.getOptionalString('support.whatsapp'),
        email: await this.getOptionalString('support.email'),
        hours: await this.getOptionalString('support.hours'),
      },
      legal: {
        companyName: await this.getOptionalString('invoice.issuer_legal_name'),
        companyAddress: await this.getOptionalString('invoice.issuer_address'),
        termsVersion: await this.getOptionalString('legal.terms_version'),
        privacyVersion: await this.getOptionalString('legal.privacy_version'),
        termsUrl: await this.getOptionalString('legal.terms_url'),
        privacyUrl: await this.getOptionalString('legal.privacy_url'),
      },
    };
  }
}
