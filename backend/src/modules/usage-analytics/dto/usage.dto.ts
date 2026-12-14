import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.trim() : value);
/** "a,b,c" (or a repeated parameter) -> ['a','b','c'], blanks dropped. */
const list = ({ value }: { value: unknown }): unknown => {
  const parts = (Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []).map((v) => String(v).trim()).filter(Boolean);
  return parts.length > 0 ? parts : undefined;
};
/** A brand or model key: a catalogue id, or "other:<name typed by the customer>". */
const KEY = /^([0-9a-f-]{36}|other:.{1,80})$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const READING_STATES = ['with', 'none', 'current', 'stale', 'flagged', 'verified'] as const;
export const SERVICE_STATES = ['serviced', 'never'] as const;
export const CUSTOMER_STATES = ['active', 'suspended'] as const;
export const PERIOD_BASES = ['registered', 'reading', 'updated', 'not_updated'] as const;

/** Every analytics view takes the same filters, so all charts agree with each other. */
export class UsageFiltersDto {
  @ApiPropertyOptional({ description: 'Brand keys (catalogue id or other:<name>), comma-separated' })
  @IsOptional() @Transform(list) @IsString({ each: true }) @Matches(KEY, { each: true }) brand?: string[];

  @ApiPropertyOptional({ description: 'Model keys (catalogue id or other:<name>), comma-separated' })
  @IsOptional() @Transform(list) @IsString({ each: true }) @Matches(KEY, { each: true }) model?: string[];

  @ApiPropertyOptional({ description: 'Variant ids, comma-separated' })
  @IsOptional() @Transform(list) @IsString({ each: true }) @Matches(/^[0-9a-f-]{36}$/i, { each: true }) variant?: string[];

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1000) hpMin?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1000) hpMax?: number;
  @ApiPropertyOptional({ description: 'Year made, from' }) @IsOptional() @Type(() => Number) @IsInt() @Min(1900) @Max(2200) madeFrom?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1900) @Max(2200) madeTo?: number;
  @ApiPropertyOptional({ description: 'Year bought, from' }) @IsOptional() @Type(() => Number) @IsInt() @Min(1900) @Max(2200) boughtFrom?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1900) @Max(2200) boughtTo?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(200000) hoursMin?: number;
  @ApiPropertyOptional({ description: 'Exclusive upper limit, so ranges do not overlap' }) @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(200000) hoursMax?: number;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(80) state?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(80) district?: string;
  @ApiPropertyOptional({ description: 'Tractor added on or after (YYYY-MM-DD)' }) @IsOptional() @Matches(DAY) registeredFrom?: string;
  @ApiPropertyOptional({ description: 'Tractor added on or before (YYYY-MM-DD)' }) @IsOptional() @Matches(DAY) registeredTo?: string;
  @ApiPropertyOptional({ description: 'Latest reading on or after (YYYY-MM-DD)' }) @IsOptional() @Matches(DAY) readingFrom?: string;
  @ApiPropertyOptional({ description: 'Latest reading on or before (YYYY-MM-DD)' }) @IsOptional() @Matches(DAY) readingTo?: string;
  @ApiPropertyOptional({ enum: SERVICE_STATES }) @IsOptional() @IsIn(SERVICE_STATES) service?: (typeof SERVICE_STATES)[number];
  @ApiPropertyOptional({ enum: CUSTOMER_STATES }) @IsOptional() @IsIn(CUSTOMER_STATES) customer?: (typeof CUSTOMER_STATES)[number];
  @ApiPropertyOptional({ enum: READING_STATES, description: 'with/none: hours known or not; current/stale: by the out-of-date setting; flagged: a reading awaits review; verified: latest reading verified' })
  @IsOptional() @IsIn(READING_STATES) reading?: (typeof READING_STATES)[number];
  @ApiPropertyOptional({ description: 'Reporting period, first day (YYYY-MM-DD, business time zone)' }) @IsOptional() @Matches(DAY) periodFrom?: string;
  @ApiPropertyOptional({ description: 'Reporting period, last day, inclusive' }) @IsOptional() @Matches(DAY) periodTo?: string;
  @ApiPropertyOptional({ enum: PERIOD_BASES, description: 'Which tractors the period selects: registered in it, with a reading in it (hours = latest reading in the period), updated in it (not counting the figure given when added), or not updated in it' })
  @IsOptional() @IsIn(PERIOD_BASES) periodBasis?: (typeof PERIOD_BASES)[number];
}

export const TABLE_SORTS = ['hours', 'updated', 'registered', 'brand', 'customer', 'readings'] as const;

export class UsageTractorsQueryDto extends UsageFiltersDto {
  @ApiPropertyOptional({ description: 'Customer name, phone, registration number, brand or model' }) @IsOptional() @Transform(trim) @IsString() @MaxLength(80) q?: string;
  @ApiPropertyOptional({ enum: TABLE_SORTS }) @IsOptional() @IsIn(TABLE_SORTS) sort?: (typeof TABLE_SORTS)[number];
  @ApiPropertyOptional({ enum: ['asc', 'desc'] }) @IsOptional() @IsIn(['asc', 'desc']) dir?: 'asc' | 'desc';
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) page?: number;
  @ApiPropertyOptional({ default: 25 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize?: number;
}

export const GRANULARITIES = ['day', 'week', 'month'] as const;

export class UsageTrendsQueryDto extends UsageFiltersDto {
  @ApiProperty({ description: 'Period start (YYYY-MM-DD, business time zone)' }) @Matches(DAY) from!: string;
  @ApiProperty({ description: 'Period end, inclusive (YYYY-MM-DD)' }) @Matches(DAY) to!: string;
  @ApiPropertyOptional({ enum: GRANULARITIES }) @IsOptional() @IsIn(GRANULARITIES) granularity?: (typeof GRANULARITIES)[number];
  @ApiPropertyOptional({ description: 'Comparison period start' }) @IsOptional() @Matches(DAY) compareFrom?: string;
  @ApiPropertyOptional({ description: 'Comparison period end, inclusive' }) @IsOptional() @Matches(DAY) compareTo?: string;
}

export class AdminCorrectReadingDto {
  @ApiProperty({ description: 'The right figure', example: 1250 }) @IsNumber({ maxDecimalPlaces: 1 }) @Min(0) @Max(200000) hours!: number;
  @ApiProperty({ description: 'What was wrong and how it was checked' }) @Transform(trim) @IsString() @MinLength(3) @MaxLength(300) reason!: string;
}

export class ReviewNoteDto {
  @ApiProperty() @Transform(trim) @IsString() @MinLength(3) @MaxLength(300) reason!: string;
}

export class VerifyReadingDto {
  @ApiPropertyOptional({ description: 'How it was checked (e.g. "called the owner")' }) @IsOptional() @Transform(trim) @IsString() @MaxLength(300) note?: string;
}

export const isIsoDay = (s: string) => DAY.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
