import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '../../generated/prisma/client.js';
import { CurrentAuth, Meta, Roles } from '../auth/auth.decorators.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { AdminsService } from './admins.service.js';
import {
  AdminDto,
  CreateAdminDto,
  CreateRoleDto,
  PermissionDto,
  ResetAdminPasswordDto,
  RoleDto,
  UpdateAdminDto,
  UpdateRoleDto,
} from './dto/users.dto.js';
import { RolesService } from './roles.service.js';

/** Roles and admin accounts: Super Admin only (docs/ARCHITECTURE.md §11). */
@ApiTags('admin-access')
@ApiBearerAuth()
@Roles(UserRole.SUPER_ADMIN)
@Controller('admin')
export class UsersController {
  constructor(
    private readonly roles: RolesService,
    private readonly admins: AdminsService,
  ) {}

  @Get('permissions')
  @ApiOperation({ summary: 'Every permission an admin role can grant' })
  @ApiOkResponse({ type: [PermissionDto] })
  permissions(): PermissionDto[] {
    return this.roles.permissions();
  }

  // ---------------------------------------------------------------- roles

  @Get('roles')
  @ApiOperation({ summary: 'Admin roles with their permissions' })
  @ApiOkResponse({ type: [RoleDto] })
  listRoles(): Promise<RoleDto[]> {
    return this.roles.list();
  }

  @Post('roles')
  @ApiOperation({ summary: 'Create an admin role' })
  @ApiCreatedResponse({ type: RoleDto })
  @ApiConflictResponse({ description: 'ROLE_NAME_TAKEN' })
  createRole(@Body() dto: CreateRoleDto, @CurrentAuth() actor: AuthContext, @Meta() meta: RequestMeta): Promise<RoleDto> {
    return this.roles.create(dto, actor, meta);
  }

  @Patch('roles/:id')
  @ApiOperation({ summary: 'Rename a role or replace its permissions. Takes effect on the next request of each admin' })
  @ApiOkResponse({ type: RoleDto })
  updateRole(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRoleDto,
    @CurrentAuth() actor: AuthContext,
    @Meta() meta: RequestMeta,
  ): Promise<RoleDto> {
    return this.roles.update(id, dto, actor, meta);
  }

  @Delete('roles/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a role that no admin holds' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'ROLE_IN_USE' })
  removeRole(@Param('id', ParseUUIDPipe) id: string, @CurrentAuth() actor: AuthContext, @Meta() meta: RequestMeta): Promise<void> {
    return this.roles.remove(id, actor, meta);
  }

  // ---------------------------------------------------------------- admin accounts

  @Get('admins')
  @ApiOperation({ summary: 'Admin accounts' })
  @ApiOkResponse({ type: [AdminDto] })
  listAdmins(): Promise<AdminDto[]> {
    return this.admins.list();
  }

  @Get('admins/:id')
  @ApiOperation({ summary: 'One admin account' })
  @ApiOkResponse({ type: AdminDto })
  getAdmin(@Param('id', ParseUUIDPipe) id: string): Promise<AdminDto> {
    return this.admins.get(id);
  }

  @Post('admins')
  @ApiOperation({ summary: 'Create an admin account with an initial password and roles' })
  @ApiCreatedResponse({ type: AdminDto })
  @ApiConflictResponse({ description: 'EMAIL_TAKEN' })
  createAdmin(@Body() dto: CreateAdminDto, @CurrentAuth() actor: AuthContext, @Meta() meta: RequestMeta): Promise<AdminDto> {
    return this.admins.create(dto, actor, meta);
  }

  @Patch('admins/:id')
  @ApiOperation({ summary: 'Suspend or reactivate an admin, or replace their roles' })
  @ApiOkResponse({ type: AdminDto })
  updateAdmin(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAdminDto,
    @CurrentAuth() actor: AuthContext,
    @Meta() meta: RequestMeta,
  ): Promise<AdminDto> {
    return this.admins.update(id, dto, actor, meta);
  }

  @Post('admins/:id/reset-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Set a new password for an admin and sign them out everywhere' })
  @ApiNoContentResponse()
  resetPassword(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResetAdminPasswordDto,
    @CurrentAuth() actor: AuthContext,
    @Meta() meta: RequestMeta,
  ): Promise<void> {
    return this.admins.resetPassword(id, dto.newPassword, actor, meta);
  }
}
