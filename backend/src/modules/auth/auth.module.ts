import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthMode, type EnvironmentVariables } from '../../config/env.validation.js';
import { AccessGuard } from './access.guard.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { OtpService } from './otp.service.js';
import { PasswordService } from './password.service.js';
import { PermissionsService } from './permissions.service.js';
import { AppThrottlerGuard, THROTTLERS } from './rate-limit.js';
import { DevSmsProvider, SmsProvider, UnconfiguredSmsProvider } from './sms.provider.js';
import { SocialService } from './social.service.js';
import { SuperAdminBootstrap } from './super-admin.bootstrap.js';
import { TokenService } from './token.service.js';

@Module({
  imports: [ThrottlerModule.forRoot({ throttlers: THROTTLERS })],
  controllers: [AuthController],
  providers: [
    {
      provide: SmsProvider,
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>): SmsProvider =>
        config.getOrThrow<AuthMode>('AUTH_MODE') === AuthMode.Dev ? new DevSmsProvider() : new UnconfiguredSmsProvider(),
    },
    TokenService,
    PasswordService,
    PermissionsService,
    OtpService,
    SocialService,
    AuthService,
    SuperAdminBootstrap,
    // Order matters: the flood limiter runs first, so a brute-force burst is stopped before any password work.
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
  exports: [PasswordService, PermissionsService, TokenService, OtpService],
})
export class AuthModule {}
