import { Module } from '@nestjs/common';
import { DevicesController, NotificationPreferencesController, NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { PushService } from './push.service.js';

@Module({
  controllers: [NotificationsController, NotificationPreferencesController, DevicesController],
  providers: [NotificationsService, PushService],
  exports: [NotificationsService, PushService],
})
export class NotificationsModule {}
