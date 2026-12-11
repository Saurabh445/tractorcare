import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { IsMoneyString } from '../../../common/http/dto-helpers.js';

export class ServicePriceQueryDto {
  @ApiPropertyOptional({ description: "Show prices for this tractor (must be the caller's own)" })
  @IsOptional()
  @IsUUID()
  tractorId?: string;
}

export class AdminServiceQueryDto {
  @ApiPropertyOptional({ description: 'Include services switched off' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === 'true' || value === true)
  @IsBoolean()
  includeInactive?: boolean;
}

export class CreateServiceDto {
  @ApiProperty() @IsUUID() categoryId!: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(120) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(600) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(5) @Max(1440) estimatedDurationMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() allowsEmergency?: boolean;
  @ApiPropertyOptional({ description: 'Tax charged on this service. Leave empty for none.' })
  @IsOptional()
  @IsUUID()
  taxRateId?: string;
}

export class UpdateServiceDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(2) @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(600) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(5) @Max(1440) estimatedDurationMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() allowsEmergency?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsUUID() taxRateId?: string;
}

export class CreatePricingDto {
  @ApiPropertyOptional({ description: 'Price for exactly this tractor model' })
  @IsOptional()
  @IsUUID()
  tractorModelId?: string;
  @ApiPropertyOptional({ description: 'Horsepower range start (inclusive)' }) @IsOptional() @IsInt() @Min(1) @Max(500) hpMin?: number;
  @ApiPropertyOptional({ description: 'Horsepower range end (inclusive)' }) @IsOptional() @IsInt() @Min(1) @Max(500) hpMax?: number;
  @IsMoneyString() basePrice!: string;
  @IsOptional() @IsMoneyString() labourCharge?: string;
  @ApiPropertyOptional({ description: 'Defaults to now' }) @IsOptional() @IsISO8601() validFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() validTo?: string;
}

export class UpdatePricingDto {
  @IsOptional() @IsMoneyString() basePrice?: string;
  @IsOptional() @IsMoneyString() labourCharge?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() validTo?: string;
}

export class CreateTaxRateDto {
  @ApiProperty({ example: 'GST18' }) @IsString() @Matches(/^[A-Za-z0-9_.-]{2,20}$/) code!: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(80) name!: string;
  @ApiProperty({ description: 'Percent, 0-100, up to 4 decimals', example: '18' })
  @Matches(/^\d{1,3}(\.\d{1,4})?$/, { message: 'must be a percentage such as 18 or 2.5' })
  rate!: string;
}

export class CreateBrandDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(80) name!: string;
}

export class CreateTractorModelDto {
  @ApiProperty() @IsUUID() brandId!: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(80) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(500) horsepower?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) category?: string;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export class CreateTimeSlotDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(80) label!: string;
  @ApiProperty({ example: '08:00' }) @Matches(TIME, { message: 'must be a 24-hour time like 08:00' }) start!: string;
  @ApiProperty({ example: '11:00' }) @Matches(TIME, { message: 'must be a 24-hour time like 11:00' }) end!: string;
}

export class UpdateTimeSlotDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(2) @MaxLength(80) label?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(TIME, { message: 'must be a 24-hour time like 08:00' }) start?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(TIME, { message: 'must be a 24-hour time like 11:00' }) end?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}
