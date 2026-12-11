import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { FILTER_CATEGORIES, MAINTENANCE_TASKS, type FilterCategoryName, type MaintenanceTaskName } from './intelligence.dto.js';

const trim = ({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.trim() : value);
const STATUSES = ['UNVERIFIED', 'NEEDS_REVIEW', 'VERIFIED'] as const;
export const ENTITY_KINDS = ['series', 'model', 'filter', 'fluid', 'schedule'] as const;
export type EntityKind = (typeof ENTITY_KINDS)[number];

class PageDto {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ default: 25, maximum: 100 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
  @ApiPropertyOptional({ description: 'Search text' }) @IsOptional() @Transform(trim) @IsString() @MaxLength(80) q?: string;
}

export class SeriesQueryDto extends PageDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() brandId?: string;
  @ApiPropertyOptional({ enum: STATUSES }) @IsOptional() @IsEnum(STATUSES) status?: (typeof STATUSES)[number];
}
export class ModelsQueryDto extends PageDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() brandId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() seriesId?: string;
  @ApiPropertyOptional({ enum: STATUSES }) @IsOptional() @IsEnum(STATUSES) status?: (typeof STATUSES)[number];
  @ApiPropertyOptional({ description: 'true: only models whose specification is not verified (or missing)' }) @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() specUnverified?: boolean;
}
export class FiltersQueryDto extends PageDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() brandId?: string;
  @ApiPropertyOptional({ enum: FILTER_CATEGORIES }) @IsOptional() @IsEnum(FILTER_CATEGORIES) category?: FilterCategoryName;
  @ApiPropertyOptional({ enum: STATUSES }) @IsOptional() @IsEnum(STATUSES) status?: (typeof STATUSES)[number];
  @ApiPropertyOptional({ description: 'true: only rows with a model that is not tied to the catalogue' }) @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() hasUnmatched?: boolean;
}
export class FluidsQueryDto extends PageDto {
  @ApiPropertyOptional({ enum: STATUSES }) @IsOptional() @IsEnum(STATUSES) status?: (typeof STATUSES)[number];
}
export class ImportsQueryDto extends PageDto {}
export class IssuesQueryDto extends PageDto {
  @ApiPropertyOptional({ enum: ['INFO', 'WARNING', 'ERROR'] }) @IsOptional() @IsEnum(['INFO', 'WARNING', 'ERROR']) severity?: 'INFO' | 'WARNING' | 'ERROR';
}
export class UnmappedQueryDto extends PageDto {}

export class ImportUploadQueryDto {
  @ApiPropertyOptional({ description: 'true: do all the work and report it, but save nothing' })
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  dryRun?: boolean;
}

export class CreateModelDto {
  @ApiProperty() @IsUUID() brandId!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() seriesId?: string;
  @ApiProperty({ example: '575 DI XP Plus' }) @Transform(trim) @IsString() @MinLength(1) @MaxLength(80) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(5) @Max(250) horsepower?: number;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(60) category?: string;
}

export class UpdateSeriesDto {
  @ApiPropertyOptional() @IsOptional() @IsNumber({ maxDecimalPlaces: 1 }) @Min(1) @Max(300) hpMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber({ maxDecimalPlaces: 1 }) @Min(1) @Max(300) hpMax?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() offers2wd?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() offers4wd?: boolean;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(200) segment?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateFilterDto {
  @ApiPropertyOptional({ description: 'Approximate retail price in rupees' }) @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10000000) approxPrice?: number;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(1000) notesText?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(200) modelsQualifier?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(20000) intervalHoursMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(20000) intervalHoursMax?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class ReferenceDto {
  @ApiProperty({ enum: ['OEM', 'AFTERMARKET', 'INTERCHANGE'] }) @IsEnum(['OEM', 'AFTERMARKET', 'INTERCHANGE']) kind!: 'OEM' | 'AFTERMARKET' | 'INTERCHANGE';
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(60) brand?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(80) partNumber?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(200) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10000000) priceHint?: number;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string;
}
export class UpdateReferenceDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(60) brand?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(80) partNumber?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(200) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10000000) priceHint?: number;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string;
}

export class LinkModelDto {
  @ApiProperty({ description: 'The catalogue model this row really applies to' }) @IsUUID() modelId!: string;
  @ApiPropertyOptional({ description: 'Why you are sure (kept with the link)' }) @IsOptional() @Transform(trim) @IsString() @MaxLength(300) note?: string;
}

export class UpdateCapacityDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(200) gradeText?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(1000) litresMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(1000) litresMax?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(20000) intervalHoursMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(20000) intervalHoursMax?: number;
}

export class SetScheduleDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(120) label?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(200) gradeText?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(20000) intervalHoursMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(20000) intervalHoursMax?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(240) intervalMonths?: number;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(400) ruleText?: string;
}

export class VerifyDto {
  @ApiProperty({ description: 'What you checked it against (the manufacturer\'s manual, a page, a call). Required: a verification without a source is not one.' })
  @Transform(trim)
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  note!: string;
}
export class UnverifyDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(500) note?: string;
}

export { MAINTENANCE_TASKS, type MaintenanceTaskName };
export const TASK_ENUM = MAINTENANCE_TASKS;
