import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { Equals, IsEmail, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../auth.constants.js';
import type { AppKind } from '../auth.types.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** Phone numbers arrive as people type them; strip the separators before checking the E.164 shape. */
const phoneInput = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.replace(/[\s\-().]/g, '') : value;
const emailInput = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

const E164 = /^\+[1-9]\d{7,14}$/;
const E164_MESSAGE = 'phone must be in international format, e.g. +<country code><number>';

export class RequestOtpDto {
  @ApiProperty({ example: '+910000000000', description: 'International format (E.164). No country is assumed.' })
  @Transform(phoneInput)
  @Matches(E164, { message: E164_MESSAGE })
  phone!: string;
}

export class VerifyOtpDto {
  @ApiProperty({ example: '+910000000000' })
  @Transform(phoneInput)
  @Matches(E164, { message: E164_MESSAGE })
  phone!: string;

  @ApiProperty({ example: '123456', description: 'The six-digit code' })
  @Matches(/^\d{6}$/, { message: 'code must be exactly 6 digits' })
  code!: string;

  @ApiProperty({ enum: ['customer', 'mechanic'], description: 'Which app is signing in' })
  @IsIn(['customer', 'mechanic'])
  app!: AppKind;

  @ApiPropertyOptional({ example: 'Pixel 8', description: 'Shown in the list of signed-in devices' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  deviceLabel?: string;

  @ApiPropertyOptional({ description: 'From POST /auth/social (PHONE_REQUIRED): links that Google/Apple account to this phone' })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  socialLinkToken?: string;
}

export class RegisterDto {
  @ApiProperty({ description: 'The registrationToken returned by a successful code check for an unknown phone' })
  @IsString()
  @MaxLength(2000)
  registrationToken!: string;

  @ApiProperty({ example: 'Ramesh Kumar' })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  fullName!: string;

  @ApiProperty({ description: 'Must be true: the person accepted the Terms and the Privacy Policy' })
  @Equals(true, { message: 'acceptTerms must be true' })
  acceptTerms!: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  deviceLabel?: string;

  @ApiPropertyOptional({ description: 'From POST /auth/social (PHONE_REQUIRED): links that Google/Apple account to this phone' })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  socialLinkToken?: string;
}

export class SocialSignInDto {
  @ApiProperty({ enum: ['google', 'apple'] })
  @IsIn(['google', 'apple'])
  provider!: 'google' | 'apple';

  @ApiProperty({ description: 'The ID token the Google or Apple sign-in sheet returned to the app' })
  @IsString()
  @MinLength(20)
  @MaxLength(8000)
  idToken!: string;

  @ApiProperty({ enum: ['customer', 'mechanic'] })
  @IsIn(['customer', 'mechanic'])
  app!: AppKind;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  deviceLabel?: string;
}

export class AdminLoginDto {
  @ApiProperty({ example: 'admin@example.com' })
  @Transform(emailInput)
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  deviceLabel?: string;
}

export class RefreshDto {
  @ApiProperty()
  @IsString()
  @MaxLength(200)
  refreshToken!: string;
}

export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  @MaxLength(PASSWORD_MAX_LENGTH)
  currentPassword!: string;

  @ApiProperty({ minLength: PASSWORD_MIN_LENGTH, maxLength: PASSWORD_MAX_LENGTH })
  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH)
  @MaxLength(PASSWORD_MAX_LENGTH)
  newPassword!: string;
}

// ---------------------------------------------------------------- responses

export class OtpRequestResponseDto {
  @ApiProperty() expiresInSeconds!: number;
  @ApiProperty() resendAfterSeconds!: number;
  @ApiProperty({ description: 'true when the server accepts a fixed development code instead of sending an SMS' })
  devMode!: boolean;
  @ApiPropertyOptional({ description: 'Show this to the person whenever devMode is true' })
  devNotice?: string;
}

export class TokenPairDto {
  @ApiProperty() accessToken!: string;
  @ApiProperty({ description: 'Opaque. Store securely; it is rotated on every refresh' }) refreshToken!: string;
  @ApiProperty({ enum: ['Bearer'] }) tokenType!: 'Bearer';
  @ApiProperty() expiresInSeconds!: number;
  @ApiProperty({ description: 'ISO 8601; the refresh token stops working after this unless it is used' })
  refreshExpiresAt!: string;
}

export class AuthUserDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['CUSTOMER', 'MECHANIC', 'ADMIN', 'SUPER_ADMIN'] }) role!: string;
  @ApiPropertyOptional({ nullable: true }) phone!: string | null;
  @ApiPropertyOptional({ nullable: true }) email!: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Customers and mechanics only' }) fullName!: string | null;
  @ApiPropertyOptional({
    nullable: true,
    enum: ['PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED'],
    description: 'Mechanics only',
  })
  mechanicApprovalStatus!: string | null;
  @ApiProperty({ enum: ['en', 'hi'], description: 'The language the person chose for the apps' }) preferredLanguage!: string;
  @ApiProperty({ type: [String], description: 'Admin permission keys; empty for customers and mechanics' })
  permissions!: string[];
}

export class SessionResponseDto {
  @ApiProperty({ type: TokenPairDto }) tokens!: TokenPairDto;
  @ApiProperty({ type: AuthUserDto }) user!: AuthUserDto;
}

export class SocialSignInResponseDto {
  @ApiProperty({
    enum: ['AUTHENTICATED', 'PHONE_REQUIRED'],
    description: 'PHONE_REQUIRED: a new Google/Apple account; confirm a phone with the OTP flow, passing socialLinkToken',
  })
  status!: 'AUTHENTICATED' | 'PHONE_REQUIRED';
  @ApiPropertyOptional({ type: TokenPairDto }) tokens?: TokenPairDto;
  @ApiPropertyOptional({ type: AuthUserDto }) user?: AuthUserDto;
  @ApiPropertyOptional({ description: 'When PHONE_REQUIRED' }) socialLinkToken?: string;
  @ApiPropertyOptional({ description: 'When PHONE_REQUIRED: seconds the link token is good for' }) socialLinkExpiresInSeconds?: number;
  @ApiPropertyOptional({ nullable: true, description: 'Name from the provider, to fill in the registration form' })
  name?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Verified email from the provider' }) email?: string | null;
}

export class VerifyOtpResponseDto {
  @ApiProperty({
    enum: ['AUTHENTICATED', 'REGISTRATION_REQUIRED'],
    description: 'REGISTRATION_REQUIRED: the code was right but no account exists; call /auth/register next',
  })
  status!: 'AUTHENTICATED' | 'REGISTRATION_REQUIRED';
  @ApiPropertyOptional({ type: TokenPairDto, description: 'When AUTHENTICATED' }) tokens?: TokenPairDto;
  @ApiPropertyOptional({ type: AuthUserDto, description: 'When AUTHENTICATED' }) user?: AuthUserDto;
  @ApiPropertyOptional({ description: 'When REGISTRATION_REQUIRED' }) registrationToken?: string;
  @ApiPropertyOptional({ description: 'When REGISTRATION_REQUIRED' }) registrationExpiresInSeconds?: number;
}
