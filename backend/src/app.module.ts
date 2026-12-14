import { existsSync } from 'node:fs';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CommonModule } from './common/common.module.js';
import { ENV_FILE } from './config/env-file.js';
import { validateEnv } from './config/env.validation.js';
import { AccountModule } from './modules/account/account.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { BookingsModule } from './modules/bookings/bookings.module.js';
import { CatalogueModule } from './modules/catalogue/catalogue.module.js';
import { FilesModule } from './modules/files/files.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { MessagingModule } from './modules/messaging/messaging.module.js';
import { TractorIntelligenceModule } from './modules/tractor-intelligence/tractor-intelligence.module.js';
import { TractorsModule } from './modules/tractors/tractors.module.js';
import { PeopleModule } from './modules/people/people.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { JobsModule } from './modules/jobs/jobs.module.js';
import { MoneyModule } from './modules/money/money.module.js';
import { PlatformSettingsModule } from './modules/platform-settings/platform-settings.module.js';
import { ReportsModule } from './modules/reports/reports.module.js';
import { UsageAnalyticsModule } from './modules/usage-analytics/usage-analytics.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { PrismaModule } from './prisma/prisma.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ENV_FILE,
      // In production the platform injects real environment variables and no file exists.
      ignoreEnvFile: !existsSync(ENV_FILE),
      validate: validateEnv,
      cache: true,
    }),
    PrismaModule,
    CommonModule,
    AuditModule,
    PlatformSettingsModule,
    AuthModule,
    UsersModule,
    FilesModule,
    NotificationsModule,
    CatalogueModule,
    TractorsModule,
    TractorIntelligenceModule,
    PeopleModule,
    BookingsModule,
    MoneyModule,
    JobsModule,
    MessagingModule,
    ReportsModule,
    UsageAnalyticsModule,
    AccountModule,
    HealthModule,
  ],
})
export class AppModule {}
