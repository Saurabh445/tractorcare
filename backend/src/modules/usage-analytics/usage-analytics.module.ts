import { Module } from '@nestjs/common';
import { TractorIntelligenceModule } from '../tractor-intelligence/tractor-intelligence.module.js';
import { UsageAnalyticsController } from './usage-analytics.controller.js';
import { UsageAnalyticsService } from './usage-analytics.service.js';

/** Tractor usage analytics: engine-hour readings turned into figures for the dashboard. */
@Module({ imports: [TractorIntelligenceModule], controllers: [UsageAnalyticsController], providers: [UsageAnalyticsService] })
export class UsageAnalyticsModule {}
