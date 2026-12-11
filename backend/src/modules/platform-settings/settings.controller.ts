import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentAuth, Meta, Public, RequirePermissions } from '../auth/auth.decorators.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { PublicConfigDto, SettingDto, UpdateSettingDto } from './dto/settings.dto.js';
import { SettingsService } from './settings.service.js';

@ApiTags('settings')
@Controller()
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  /** No login: the apps need the product name and the dev-mode notice before anyone signs in. */
  @Get('public/config')
  @Public()
  @ApiOperation({ summary: 'Product name and sign-in mode, for the apps before login' })
  @ApiOkResponse({ type: PublicConfigDto })
  publicConfig(): Promise<PublicConfigDto> {
    return this.settings.publicConfig();
  }

  @Get('admin/settings')
  @RequirePermissions('settings.read')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'All platform settings, with their type, limits and whether they are still stand-ins' })
  @ApiOkResponse({ type: [SettingDto] })
  list(): Promise<SettingDto[]> {
    return this.settings.list();
  }

  @Patch('admin/settings/:key')
  @RequirePermissions('settings.write')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Change one setting. Saving marks it as decided (no longer provisional). Audited.' })
  @ApiOkResponse({ type: SettingDto })
  @ApiNotFoundResponse({ description: 'No such editable setting' })
  update(
    @Param('key') key: string,
    @Body() body: UpdateSettingDto,
    @CurrentAuth() actor: AuthContext,
    @Meta() meta: RequestMeta,
  ): Promise<SettingDto> {
    return this.settings.update(key, body.value, actor, meta);
  }
}
