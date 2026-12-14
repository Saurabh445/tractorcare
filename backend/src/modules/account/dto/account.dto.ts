import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsEnum, IsIn, IsLatitude, IsLongitude, IsNumber, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { AddressLabel, ComplaintKind, ComplaintStatus } from '../../../generated/prisma/client.js';

const trim = ({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.trim() : value);
const emptyToNull = ({ value }: { value: unknown }): unknown => (typeof value === 'string' ? (value.trim() === '' ? null : value.trim()) : value);

/** The languages the apps are translated into. */
export const APP_LANGUAGES = ['en', 'hi'] as const;

export class UpdateAccountDto {
  @ApiPropertyOptional({ enum: APP_LANGUAGES, description: 'The language the apps are shown in' })
  @IsOptional()
  @IsIn(APP_LANGUAGES)
  preferredLanguage?: (typeof APP_LANGUAGES)[number];

  @ApiPropertyOptional({ nullable: true, description: 'An email address for receipts and account help. Empty text removes it.' })
  @IsOptional()
  @Transform(emptyToNull)
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(160)
  email?: string | null;
}

export class PhoneChangeRequestDto {
  @ApiProperty({ example: '+919876543210', description: 'The new mobile number, with country code' })
  @Transform(trim)
  @Matches(/^\+[1-9]\d{7,14}$/, { message: 'Enter the mobile number with country code, like +919876543210.' })
  phone!: string;
}

export class PhoneChangeVerifyDto extends PhoneChangeRequestDto {
  @ApiProperty({ example: '123456' })
  @Matches(/^\d{6}$/, { message: 'The code has 6 digits.' })
  code!: string;
}

export class DeleteAccountDto {
  @ApiPropertyOptional({ description: 'Why the person is leaving (kept in the audit trail)' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  reason?: string;

  @ApiProperty({ description: 'Must be the word DELETE, typed by the person, so an account is never removed by a stray tap' })
  @Transform(trim)
  @IsIn(['DELETE'], { message: 'Type DELETE to confirm.' })
  confirm!: string;
}

export class AddressInputDto {
  @ApiProperty({ enum: AddressLabel }) @IsEnum(AddressLabel) label!: AddressLabel;
  @ApiPropertyOptional({ description: 'A name for OTHER, such as "Uncle\'s farm"' }) @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(40) name?: string | null;
  @ApiProperty({ description: 'House, street, landmark' }) @Transform(trim) @IsString() @MinLength(3) @MaxLength(200) addressLine!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(80) villageTown?: string | null;
  @ApiPropertyOptional() @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(80) district?: string | null;
  @ApiPropertyOptional() @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(80) state?: string | null;
  @ApiPropertyOptional() @IsOptional() @Transform(emptyToNull) @Matches(/^\d{6}$/, { message: 'pincode must be 6 digits' }) pincode?: string | null;
  @ApiProperty() @IsLatitude() lat!: number;
  @ApiProperty() @IsLongitude() lng!: number;
  @ApiPropertyOptional({ description: 'Make this the selected place straight away (default true for the first one)' }) @IsOptional() @IsBoolean() select?: boolean;
}

export class GeoSearchDto {
  @ApiProperty({ description: 'A village, town, pincode or address' }) @Transform(trim) @IsString() @MinLength(3) @MaxLength(120) q!: string;
  @ApiPropertyOptional({ enum: APP_LANGUAGES }) @IsOptional() @IsIn(APP_LANGUAGES) lang?: string;
}

export class GeoReverseDto {
  @ApiProperty() @Transform(({ value }: { value: unknown }) => Number(value)) @IsNumber() @IsLatitude() lat!: number;
  @ApiProperty() @Transform(({ value }: { value: unknown }) => Number(value)) @IsNumber() @IsLongitude() lng!: number;
  @ApiPropertyOptional({ enum: APP_LANGUAGES }) @IsOptional() @IsIn(APP_LANGUAGES) lang?: string;
}

/** What a customer or mechanic can raise from Help & Support. Disputes and refunds go through their own flows. */
export const SELF_SERVICE_COMPLAINT_KINDS = [ComplaintKind.COMPLAINT, ComplaintKind.SUPPORT, ComplaintKind.BOOKING_HELP] as const;

export class RaiseComplaintDto {
  @ApiProperty({ enum: SELF_SERVICE_COMPLAINT_KINDS }) @IsIn(SELF_SERVICE_COMPLAINT_KINDS) kind!: (typeof SELF_SERVICE_COMPLAINT_KINDS)[number];
  @ApiProperty() @Transform(trim) @IsString() @MinLength(4) @MaxLength(120) subject!: string;
  @ApiProperty() @Transform(trim) @IsString() @MinLength(10, { message: 'Tell us a little more (at least 10 letters).' }) @MaxLength(2000) description!: string;
  @ApiPropertyOptional({ description: 'The booking (customer) or job (mechanic) it is about' }) @IsOptional() @IsUUID() bookingId?: string;
}

export class AdminComplaintQueryDto {
  @ApiPropertyOptional({ enum: ComplaintStatus }) @IsOptional() @IsEnum(ComplaintStatus) status?: ComplaintStatus;
}

export class AdminComplaintUpdateDto {
  @ApiPropertyOptional({ enum: ComplaintStatus }) @IsOptional() @IsEnum(ComplaintStatus) status?: ComplaintStatus;
  @ApiPropertyOptional({ description: 'What was done. Shown to the person.' }) @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) resolution?: string;
  @ApiPropertyOptional({ description: 'Notes for the team only' }) @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) adminNotes?: string;
}
