import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.trim() : value);

export const FILTER_CATEGORIES = ['ENGINE_OIL', 'FUEL', 'HYDRAULIC', 'AIR', 'KIT'] as const;
export const MAINTENANCE_TASKS = ['ENGINE_OIL_CHANGE', 'OIL_FILTER', 'FUEL_FILTER', 'HYDRAULIC_OIL', 'HYDRAULIC_FILTER', 'AIR_FILTER', 'GEAR_OIL', 'STEERING_OIL', 'COOLANT', 'INSPECTION'] as const;
export type FilterCategoryName = (typeof FILTER_CATEGORIES)[number];
export type MaintenanceTaskName = (typeof MAINTENANCE_TASKS)[number];

export class HoursDto {
  @ApiProperty({ description: 'Engine hours on the meter now', example: 1250.5 })
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(0)
  @Max(200000)
  hours!: number;
}

/** A customer's or mechanic's new reading. */
export class RecordHoursDto extends HoursDto {
  @ApiPropertyOptional({ description: 'A random id the app makes once per submission: repeating it saves nothing new', example: '0f8c2b7e-reading-1' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{8,64}$/)
  clientRef?: string;

  @ApiPropertyOptional({ description: 'The person checked the meter after the server asked to confirm an unusual reading (422 HOURS_CONFIRM_REQUIRED)' })
  @IsOptional()
  @IsBoolean()
  confirm?: boolean;
}

/** The right figure for a wrong reading, and why. */
export class CorrectHoursDto extends HoursDto {
  @ApiProperty({ description: 'What was wrong', example: 'I typed one zero too many' })
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reason!: string;
}

export class PageQueryDto {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) page?: number;
  @ApiPropertyOptional({ default: 50 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize?: number;
}

export class ServiceRecordDto {
  @ApiPropertyOptional({ enum: MAINTENANCE_TASKS, description: 'Which routine job this was, so the next reminder counts from here' })
  @IsOptional()
  @IsEnum(MAINTENANCE_TASKS)
  task?: MaintenanceTaskName;
  @ApiProperty({ example: 'Engine oil filter replaced', description: 'What was done or replaced' })
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  description!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(60) partNumber?: string;
  @ApiPropertyOptional({ description: 'A spare part from the catalogue' }) @IsOptional() @IsUUID() sparePartId?: string;
  @ApiPropertyOptional({ description: 'Engine hours when it was done; defaults to the tractor\'s current hours' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(0)
  @Max(200000)
  engineHours?: number;
}

export class PartsQueryDto {
  @ApiPropertyOptional({ description: 'Part number, brand, model name or any words' }) @IsOptional() @Transform(trim) @IsString() @MaxLength(80) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() brandId?: string;
  @ApiPropertyOptional({ description: 'Only parts listed for this model' }) @IsOptional() @IsUUID() modelId?: string;
  @ApiPropertyOptional({ enum: FILTER_CATEGORIES }) @IsOptional() @IsEnum(FILTER_CATEGORIES) category?: FilterCategoryName;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ default: 20, maximum: 50 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) pageSize?: number;
}
