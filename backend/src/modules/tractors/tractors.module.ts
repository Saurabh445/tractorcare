import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module.js';
import { AdminTractorsController, TractorCatalogueController } from './tractors.controller.js';
import { TractorsService } from './tractors.service.js';

@Module({
  imports: [FilesModule],
  controllers: [TractorCatalogueController, AdminTractorsController],
  providers: [TractorsService],
  exports: [TractorsService],
})
export class TractorsModule {}
