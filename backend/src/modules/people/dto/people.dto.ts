import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { MechanicApprovalStatus } from '../../../generated/prisma/client.js';

const trim = ({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.trim() : value);

export class UpdateCustomerProfileDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MinLength(2) @MaxLength(100) fullName?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(200) addressLine?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(80) villageTown?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(80) district?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(80) state?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d{6}$/, { message: 'pincode must be 6 digits' }) pincode?: string;
  @ApiPropertyOptional() @IsOptional() @IsLatitude() lat?: number;
  @ApiPropertyOptional() @IsOptional() @IsLongitude() lng?: number;
}

export class TractorInputDto {
  @ApiPropertyOptional({ description: 'A model from the catalogue. Otherwise give brandOther and modelOther.' })
  @IsOptional()
  @IsUUID()
  tractorModelId?: string;
  @ApiPropertyOptional({ description: 'A variant of that model (for example 2WD or 4WD). Must belong to the chosen model.' })
  @IsOptional()
  @IsUUID()
  tractorVariantId?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MinLength(2) @MaxLength(80) brandOther?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(80) modelOther?: string;
  @ApiPropertyOptional({ example: 'RJ14 AB 1234' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(4)
  @MaxLength(20)
  registrationNumber?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1950) @Max(2100) manufacturingYear?: number;
  @ApiPropertyOptional({ description: 'The year it was bought. Its age is worked out from this.' }) @IsOptional() @IsInt() @Min(1950) @Max(2100) purchaseYear?: number;
  @ApiPropertyOptional({ enum: ['2WD', '4WD'], description: 'Two- or four-wheel drive, where the model comes in both' }) @IsOptional() @IsIn(['2WD', '4WD']) driveType?: '2WD' | '4WD';
  @ApiPropertyOptional({ description: 'Hours on the meter' }) @IsOptional() @IsNumber({ maxDecimalPlaces: 1 }) @Min(0) @Max(200000) engineHours?: number;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(120) locationLabel?: string;
  @ApiPropertyOptional() @IsOptional() @IsLatitude() lat?: number;
  @ApiPropertyOptional() @IsOptional() @IsLongitude() lng?: number;
}

export class UpdateMechanicProfileDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MinLength(2) @MaxLength(100) fullName?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(200) addressLine?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(80) villageTown?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(80) district?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(80) state?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d{6}$/, { message: 'pincode must be 6 digits' }) pincode?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(70) experienceYears?: number;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(120) workshopName?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(200) workshopAddress?: string;
}

export class SetSkillsDto {
  @ApiProperty({ type: [String], description: 'Service categories this mechanic works on (all tractor brands)' })
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(30)
  @IsUUID('all', { each: true })
  categoryIds!: string[];
}

export class SetServiceAreaDto {
  @ApiProperty({ example: 'Around Sikar' }) @Transform(trim) @IsString() @MinLength(2) @MaxLength(100) label!: string;
  @ApiProperty() @IsLatitude() centerLat!: number;
  @ApiProperty() @IsLongitude() centerLng!: number;
  @ApiProperty({ description: 'How far the mechanic will travel from the centre' })
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(1)
  @Max(300)
  radiusKm!: number;
}

export class SetAvailabilityDto {
  @ApiProperty({ description: 'true: receive job offers' }) @IsBoolean() isAvailable!: boolean;
}

export class AdminPeopleQueryDto {
  @ApiPropertyOptional({ description: 'Name or phone contains' }) @IsOptional() @Transform(trim) @IsString() @MaxLength(60) search?: string;
  @ApiPropertyOptional({ enum: MechanicApprovalStatus }) @IsOptional() @IsEnum(MechanicApprovalStatus) status?: MechanicApprovalStatus;
  @ApiPropertyOptional({ description: 'Mechanics only: true = on duty, false = off duty' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  onDuty?: boolean;
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) cursor?: string;
}

export class ReasonDto {
  @ApiProperty({ description: 'Shown to the person and kept in the audit trail' })
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reason!: string;
}
