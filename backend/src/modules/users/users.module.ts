import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AdminsService } from './admins.service.js';
import { RolesService } from './roles.service.js';
import { UsersController } from './users.controller.js';

@Module({
  imports: [AuthModule],
  controllers: [UsersController],
  providers: [RolesService, AdminsService],
})
export class UsersModule {}
