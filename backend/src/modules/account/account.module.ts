import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FilesModule } from '../files/files.module.js';
import { AccountController, AdminComplaintsController, GeoController } from './account.controller.js';
import { AccountService } from './account.service.js';
import { ComplaintsService } from './complaints.service.js';
import { GeocoderService } from './geocoder.service.js';

/** The person's own account in the apps: photo, language, phone number, saved places, help requests and closing it. */
@Module({
  imports: [AuthModule, FilesModule],
  controllers: [AccountController, GeoController, AdminComplaintsController],
  providers: [AccountService, ComplaintsService, GeocoderService],
})
export class AccountModule {}
