import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { TractorIntelligenceModule } from '../tractor-intelligence/tractor-intelligence.module.js';
import { CampaignsService } from './campaigns.service.js';
import { LookupService } from './lookup.service.js';
import { AdminMessagingController } from './messaging.controller.js';
import { MessagingScheduler } from './messaging.scheduler.js';
import { SuggestionsService } from './suggestions.service.js';

/** Smart recommendations, admin-written messages, maintenance suggestions and their scheduling. See docs/RECOMMENDATIONS_AND_MESSAGING.md. */
@Module({
  imports: [NotificationsModule, TractorIntelligenceModule, FilesModule],
  controllers: [AdminMessagingController],
  providers: [CampaignsService, SuggestionsService, LookupService, MessagingScheduler],
  exports: [CampaignsService, SuggestionsService],
})
export class MessagingModule {}
