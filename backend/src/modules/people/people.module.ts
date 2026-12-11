import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module.js';
import { AdminPeopleService } from './admin-people.service.js';
import { AdminPeopleController, CustomerController, MechanicProfileController } from './people.controller.js';
import { ProfilesService } from './profiles.service.js';

@Module({
  imports: [FilesModule],
  controllers: [CustomerController, MechanicProfileController, AdminPeopleController],
  providers: [ProfilesService, AdminPeopleService],
  exports: [ProfilesService],
})
export class PeopleModule {}
