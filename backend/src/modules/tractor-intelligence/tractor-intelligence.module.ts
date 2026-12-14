import { FilesModule } from '../files/files.module.js';
import { Module } from '@nestjs/common';
import { PeopleModule } from '../people/people.module.js';
import { TractorsModule } from '../tractors/tractors.module.js';
import { AdminIntelligenceController } from './intelligence-admin.controller.js';
import { IntelligenceAdminService } from './intelligence-admin.service.js';
import { CustomerIntelligenceController, MechanicIntelligenceController } from './intelligence.controller.js';
import { IntelligenceService } from './intelligence.service.js';

/** Tractor Intelligence: the technical profile of a tractor, built from the imported lists and the tractor's own history. */
@Module({
  imports: [FilesModule, PeopleModule, TractorsModule],
  controllers: [CustomerIntelligenceController, MechanicIntelligenceController, AdminIntelligenceController],
  providers: [IntelligenceService, IntelligenceAdminService],
  exports: [IntelligenceService],
})
export class TractorIntelligenceModule {}
