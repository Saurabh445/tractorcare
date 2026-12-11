import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { IsMoneyString } from '../../../common/http/dto-helpers.js';

const trim = ({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.trim() : value);

export class UpdateBrandDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MinLength(2) @MaxLength(80) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateModelDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(500) horsepower?: number;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(60) category?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CreateVariantDto {
  @ApiProperty({ example: 'DI 4WD' }) @Transform(trim) @IsString() @MinLength(1) @MaxLength(80) name!: string;
  @ApiPropertyOptional({ example: '4WD' }) @IsOptional() @Transform(trim) @IsString() @MaxLength(20) driveType?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1950) @Max(2100) yearFrom?: number;
  @ApiPropertyOptional({ description: 'Last year it was made; leave empty if still in production' }) @IsOptional() @IsInt() @Min(1950) @Max(2100) yearTo?: number;
}

export class UpdateVariantDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(20) driveType?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1950) @Max(2100) yearFrom?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1950) @Max(2100) yearTo?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class PartQueryDto {
  @ApiPropertyOptional({ description: 'Name or part number contains' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  search?: string;
}

export class CreatePartDto {
  @ApiProperty() @Transform(trim) @IsString() @MinLength(2) @MaxLength(160) name!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(80) brand?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(80) partNumber?: string;
  @ApiPropertyOptional({ description: 'Created if it does not exist yet, e.g. "Filters" or "Engine oil"' }) @IsOptional() @Transform(trim) @IsString() @MaxLength(80) categoryName?: string;
  @ApiPropertyOptional({ example: 'pcs' }) @IsOptional() @Transform(trim) @IsString() @MaxLength(20) unit?: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() referencePrice?: string;
}

export class UpdatePartDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MinLength(2) @MaxLength(160) name?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(80) brand?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(80) partNumber?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(80) categoryName?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(20) unit?: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() referencePrice?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class FitmentDto {
  @ApiProperty() @IsUUID() sparePartId!: string;
  @ApiPropertyOptional({ description: 'Fits every variant of this model. Give this or tractorVariantId.' }) @IsOptional() @IsUUID() tractorModelId?: string;
  @ApiPropertyOptional({ description: 'Fits only this variant. Give this or tractorModelId.' }) @IsOptional() @IsUUID() tractorVariantId?: string;
  @ApiPropertyOptional({ example: 'front brake' }) @IsOptional() @Transform(trim) @IsString() @MaxLength(80) position?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(300) notes?: string;
}

export class ImportQueryDto {
  @ApiPropertyOptional({ enum: ['missing', 'refreshUnverified'], description: 'missing (default): only add what is not there. refreshUnverified: also overwrite specifications nobody has verified.' })
  @IsOptional()
  @IsIn(['missing', 'refreshUnverified'])
  mode?: 'missing' | 'refreshUnverified';

  @ApiPropertyOptional({ description: 'Check the file and report what would change, without saving anything' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === 'true' || value === true)
  @IsBoolean()
  dryRun?: boolean;
}
