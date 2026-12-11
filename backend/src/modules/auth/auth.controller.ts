import { BadRequestException, Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Res } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiExcludeEndpoint,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { UserRole } from '../../generated/prisma/client.js';
import {
  Authenticated,
  CredentialEndpoint,
  CurrentAuth,
  Meta,
  Public,
  Roles,
} from './auth.decorators.js';
import { AuthService } from './auth.service.js';
import type { AuthContext, RequestMeta, TokenPair } from './auth.types.js';
import {
  AdminLoginDto,
  AuthUserDto,
  ChangePasswordDto,
  OtpRequestResponseDto,
  RefreshDto,
  RegisterDto,
  RequestOtpDto,
  SessionResponseDto,
  SocialSignInDto,
  SocialSignInResponseDto,
  TokenPairDto,
  VerifyOtpDto,
  VerifyOtpResponseDto,
} from './dto/auth.dto.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('otp/request')
  @Public()
  @CredentialEndpoint()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Send a one-time code to a phone (customer and mechanic apps)' })
  @ApiAcceptedResponse({ type: OtpRequestResponseDto })
  requestOtp(@Body() dto: RequestOtpDto, @Meta() meta: RequestMeta): Promise<OtpRequestResponseDto> {
    return this.auth.requestOtp(dto.phone, meta);
  }

  @Post('otp/verify')
  @Public()
  @CredentialEndpoint()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Check the code. Signs in an existing account, or asks the app to register a new one',
  })
  @ApiOkResponse({ type: VerifyOtpResponseDto })
  verifyOtp(@Body() dto: VerifyOtpDto, @Meta() meta: RequestMeta): Promise<VerifyOtpResponseDto> {
    return this.auth.verifyOtp(dto, meta);
  }

  @Post('register')
  @Public()
  @CredentialEndpoint()
  @ApiOperation({ summary: 'Create the account after a verified code; records acceptance of the Terms and Privacy Policy' })
  @ApiCreatedResponse({ type: SessionResponseDto })
  register(@Body() dto: RegisterDto, @Meta() meta: RequestMeta): Promise<SessionResponseDto> {
    return this.auth.register(dto, meta);
  }

  @Post('social')
  @Public()
  @CredentialEndpoint()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign in with a Google or Apple ID token. A new account must confirm its phone once (PHONE_REQUIRED)',
  })
  @ApiOkResponse({ type: SocialSignInResponseDto })
  socialSignIn(@Body() dto: SocialSignInDto, @Meta() meta: RequestMeta): Promise<SocialSignInResponseDto> {
    return this.auth.socialSignIn(dto, meta);
  }

  /**
   * Sign in with Apple on Android runs in a browser tab; Apple posts the result here, and this hands it back to the
   * app through the Android intent the sign_in_with_apple plugin listens for. Nothing is stored or trusted here: the
   * app sends the token to POST /auth/social, which checks it.
   */
  @Post('social/apple/callback/:app')
  @Public()
  @ApiExcludeEndpoint()
  appleAndroidCallback(@Param('app') app: string, @Body() body: Record<string, unknown>, @Res() res: Response): void {
    if (app !== 'customer' && app !== 'mechanic') throw new BadRequestException({ code: 'UNKNOWN_APP', message: 'Unknown app.' });
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(body ?? {})) if (typeof v === 'string') params.set(k, v);
    const pkg = `app.tractorcare.${app}_app`;
    res.redirect(307, `intent://callback?${params.toString()}#Intent;package=${pkg};scheme=signinwithapple;end`);
  }

  @Post('admin/login')
  @Public()
  @CredentialEndpoint()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Admin dashboard sign-in with email and password' })
  @ApiOkResponse({ type: SessionResponseDto })
  adminLogin(@Body() dto: AdminLoginDto, @Meta() meta: RequestMeta): Promise<SessionResponseDto> {
    return this.auth.adminLogin(dto, meta);
  }

  @Post('refresh')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Exchange a refresh token for a new access token and a new refresh token' })
  @ApiOkResponse({ type: TokenPairDto })
  refresh(@Body() dto: RefreshDto): Promise<TokenPair> {
    return this.auth.refresh(dto.refreshToken);
  }

  @Post('logout')
  @Authenticated()
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'End this device\'s session' })
  @ApiNoContentResponse()
  logout(@CurrentAuth() actor: AuthContext): Promise<void> {
    return this.auth.logout(actor);
  }

  @Post('logout-all')
  @Authenticated()
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'End the sessions on every device' })
  @ApiNoContentResponse()
  logoutAll(@CurrentAuth() actor: AuthContext): Promise<void> {
    return this.auth.logoutAll(actor);
  }

  @Get('me')
  @Authenticated()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'The signed-in account, including an admin\'s permissions' })
  @ApiOkResponse({ type: AuthUserDto })
  me(@CurrentAuth() actor: AuthContext): Promise<AuthUserDto> {
    return this.auth.me(actor);
  }

  @Post('change-password')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Change the admin password; every other device is signed out' })
  @ApiNoContentResponse()
  changePassword(
    @Body() dto: ChangePasswordDto,
    @CurrentAuth() actor: AuthContext,
    @Meta() meta: RequestMeta,
  ): Promise<void> {
    return this.auth.changePassword(actor, dto, meta);
  }
}
