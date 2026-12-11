import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { Authenticated, CurrentAuth } from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { MESSAGE_CATEGORIES, type MessageCategoryName } from '../messaging/messaging-rules.js';
import { NotificationsService } from './notifications.service.js';

class NotificationQueryDto {
  @ApiPropertyOptional({ description: 'Only the ones not yet read' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === 'true' || value === true)
  @IsBoolean()
  unreadOnly?: boolean;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 30 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ enum: MESSAGE_CATEGORIES, description: 'Only this kind of message' })
  @IsOptional()
  @IsIn(MESSAGE_CATEGORIES)
  category?: MessageCategoryName;

  @ApiPropertyOptional({ description: 'Also the ones that no longer apply (a reminder for a service since done)' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === 'true' || value === true)
  @IsBoolean()
  includeArchived?: boolean;
}

class ClickDto {
  @ApiProperty({ description: 'Which button was pressed', example: 'BOOK_SERVICE' })
  @IsString()
  @Length(2, 40)
  action!: string;
}

class PreferencesDto {
  @ApiPropertyOptional({ description: 'Offers, service camps and other marketing' })
  @IsOptional()
  @IsBoolean()
  promotional?: boolean;

  @ApiPropertyOptional({ description: 'Maintenance reminders and recommendations about my tractors' })
  @IsOptional()
  @IsBoolean()
  maintenance?: boolean;
}

class DeviceDto {
  @ApiProperty({ description: 'The push token the phone received from its push provider' })
  @IsString()
  @Length(20, 4096)
  token!: string;

  @ApiProperty({ enum: ['ANDROID', 'IOS', 'WEB'] })
  @IsIn(['ANDROID', 'IOS', 'WEB'])
  platform!: 'ANDROID' | 'IOS' | 'WEB';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  appVersion?: string;
}

class RevokeDeviceDto {
  @ApiProperty()
  @IsString()
  @Length(20, 4096)
  token!: string;
}

@ApiTags('notifications')
@ApiBearerAuth()
@Authenticated()
@Controller('me/notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'My notifications, newest first, with the unread count' })
  list(@CurrentAuth() auth: AuthContext, @Query() query: NotificationQueryDto) {
    return this.notifications.list(auth, query);
  }

  @Post('read-all')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark all my notifications as read' })
  readAll(@CurrentAuth() auth: AuthContext) {
    return this.notifications.markAllRead(auth);
  }

  @Post(':id/click')
  @HttpCode(200)
  @ApiOperation({ summary: "Record that I pressed a message's button (it also marks it read)" })
  click(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ClickDto) {
    return this.notifications.click(auth, id, dto.action);
  }

  @Post(':id/read')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark one notification as read' })
  read(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.notifications.markRead(auth, id);
  }
}

/** What a person chose to receive. Booking updates are always sent; promotions and maintenance reminders can be switched off. */
@ApiTags('notifications')
@ApiBearerAuth()
@Authenticated()
@Controller('me/notification-preferences')
export class NotificationPreferencesController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'My notification preferences' })
  get(@CurrentAuth() auth: AuthContext) {
    return this.notifications.getPreferences(auth);
  }

  @Put()
  @ApiOperation({ summary: 'Change my notification preferences (booking updates cannot be switched off)' })
  set(@CurrentAuth() auth: AuthContext, @Body() dto: PreferencesDto) {
    return this.notifications.setPreferences(auth, dto);
  }
}

/** The phones a person is signed in on, so a push provider knows where to send what the notifications table holds. */
@ApiTags('notifications')
@ApiBearerAuth()
@Authenticated()
@Controller('me/devices')
export class DevicesController {
  constructor(private readonly notifications: NotificationsService) {}

  @Put()
  @ApiOperation({ summary: "Remember this phone's push token (pushes are sent once FCM is configured; see docs/NOTIFICATIONS.md)" })
  register(@CurrentAuth() auth: AuthContext, @Body() dto: DeviceDto) {
    return this.notifications.registerDevice(auth, dto);
  }

  @Post('revoke')
  @HttpCode(200)
  @ApiOperation({ summary: 'Stop sending to this phone (call on sign-out)' })
  revoke(@CurrentAuth() auth: AuthContext, @Body() dto: RevokeDeviceDto) {
    return this.notifications.revokeDevice(auth, dto.token);
  }
}
