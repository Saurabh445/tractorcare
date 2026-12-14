import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDefined } from 'class-validator';

export class UpdateSettingDto {
  @ApiProperty({
    oneOf: [{ type: 'string' }, { type: 'integer' }, { type: 'boolean' }],
    description: "The new value. Its type and limits come from the setting's definition (see GET /admin/settings).",
  })
  @IsDefined()
  value!: unknown;
}

export class SettingDto {
  @ApiProperty({ example: 'brand.name' }) key!: string;
  @ApiPropertyOptional({ nullable: true, oneOf: [{ type: 'string' }, { type: 'integer' }, { type: 'boolean' }] }) value!: unknown;
  @ApiProperty({ description: 'false: nobody has decided this setting yet (value is null)' }) isSet!: boolean;
  @ApiPropertyOptional({ nullable: true }) description!: string | null;
  @ApiProperty({ description: 'true while the value is only a stand-in awaiting a business decision' })
  isProvisional!: boolean;
  @ApiPropertyOptional({ enum: ['string', 'integer', 'boolean'], nullable: true, description: 'null: not editable here' })
  type!: string | null;
  @ApiProperty() group!: string;
  @ApiProperty() label!: string;
  @ApiProperty() editable!: boolean;
  @ApiPropertyOptional({ nullable: true }) minLength!: number | null;
  @ApiPropertyOptional({ nullable: true }) maxLength!: number | null;
  @ApiPropertyOptional({ nullable: true }) min!: number | null;
  @ApiPropertyOptional({ nullable: true }) max!: number | null;
  @ApiPropertyOptional({ nullable: true, type: [String], description: 'When set, the only values this text setting accepts' }) allowed!: string[] | null;
  @ApiPropertyOptional({ nullable: true }) updatedAt!: string | null;
  @ApiPropertyOptional({ nullable: true }) updatedByEmail!: string | null;
}

export class SocialSignInAvailabilityDto {
  @ApiProperty({ description: 'Google sign-in is set up on the server (GOOGLE_OAUTH_CLIENT_IDS)' }) google!: boolean;
  @ApiProperty({ description: 'Apple sign-in is set up on the server (APPLE_CLIENT_IDS)' }) apple!: boolean;
  @ApiPropertyOptional({ description: 'Google Web client ID (the apps pass it as serverClientId)' }) googleClientId?: string;
  @ApiPropertyOptional({ description: 'Apple Services ID (Sign in with Apple on Android)' }) appleServiceId?: string;
}

export class SupportContactsDto {
  @ApiPropertyOptional({ nullable: true }) phone!: string | null;
  @ApiPropertyOptional({ nullable: true }) whatsapp!: string | null;
  @ApiPropertyOptional({ nullable: true }) email!: string | null;
  @ApiPropertyOptional({ nullable: true }) hours!: string | null;
}

export class LegalInfoDto {
  @ApiPropertyOptional({ nullable: true }) companyName!: string | null;
  @ApiPropertyOptional({ nullable: true }) companyAddress!: string | null;
  @ApiPropertyOptional({ nullable: true }) termsVersion!: string | null;
  @ApiPropertyOptional({ nullable: true }) privacyVersion!: string | null;
  @ApiPropertyOptional({ nullable: true }) termsUrl!: string | null;
  @ApiPropertyOptional({ nullable: true }) privacyUrl!: string | null;
}

export class PublicConfigDto {
  @ApiProperty({ description: 'Product name to show in the app' }) brandName!: string;
  @ApiProperty({ enum: ['dev', 'sms'] }) authMode!: string;
  @ApiProperty({ description: 'true: sign-in uses a fixed development code. Show devNotice.' }) devMode!: boolean;
  @ApiProperty({ enum: ['simulated', 'disabled'], description: 'simulated: online payment is a simulation, no real money' }) paymentsMode!: string;
  @ApiPropertyOptional() devNotice?: string;
  @ApiProperty({ type: SocialSignInAvailabilityDto }) socialSignIn!: SocialSignInAvailabilityDto;
  @ApiProperty({ type: SupportContactsDto, description: 'Support contacts for Help & Support; null where not set up' }) support!: SupportContactsDto;
  @ApiProperty({ type: LegalInfoDto, description: 'Company details and legal documents for About' }) legal!: LegalInfoDto;
}
