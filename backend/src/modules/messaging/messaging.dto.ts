import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDate, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { MAINTENANCE_TASKS } from '../tractor-intelligence/dto/intelligence.dto.js';
import { ACTIONS, ADMIN_CATEGORIES, BASES, PRIORITIES, REQUEST_KINDS, type BasisName, type MessageActionName } from './messaging-rules.js';

const toNumber = ({ value }: { value: unknown }) => (value === '' || value === null || value === undefined ? undefined : Number(value));
const toBool = ({ value }: { value: unknown }) => value === 'true' || value === true;

export class AudienceDto {
  @ApiPropertyOptional({ description: 'Every active customer (narrowed by any filter below)' })
  @IsOptional()
  @IsBoolean()
  allCustomers?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5000)
  @IsUUID('all', { each: true })
  customerIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5000)
  @IsUUID('all', { each: true })
  tractorIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  brandIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  modelIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true })
  variantIds?: string[];

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(1000) hpMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(1000) hpMax?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1950) @Max(2100) yearFrom?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1950) @Max(2100) yearTo?: number;
}

export class ActionDataDto {
  @ApiPropertyOptional({ enum: REQUEST_KINDS, description: 'What "Book service" opens the booking form for' })
  @IsOptional()
  @IsIn(REQUEST_KINDS)
  requestKind?: string;
}

/** Everything about a campaign an admin can write. Create needs kind, category, title, body and audience. */
export class CampaignDto {
  @ApiProperty({ enum: ['CUSTOM', 'RECOMMENDATION'] })
  @IsIn(['CUSTOM', 'RECOMMENDATION'])
  kind!: 'CUSTOM' | 'RECOMMENDATION';

  @ApiProperty({ enum: ADMIN_CATEGORIES })
  @IsIn(ADMIN_CATEGORIES)
  category!: string;

  @ApiPropertyOptional({ enum: PRIORITIES, default: 'NORMAL' })
  @IsOptional()
  @IsIn(PRIORITIES)
  priority?: (typeof PRIORITIES)[number];

  @ApiProperty({ description: 'Shown in bold; {customer}, {tractor}, {hours} and {due} are filled in per person', maxLength: 90 })
  @IsString()
  @Length(3, 90)
  title!: string;

  @ApiProperty({ maxLength: 600 })
  @IsString()
  @Length(3, 600)
  body!: string;

  @ApiPropertyOptional({ enum: ACTIONS, default: 'NONE' })
  @IsOptional()
  @IsIn(ACTIONS)
  action?: MessageActionName;

  @ApiPropertyOptional({ maxLength: 24 })
  @IsOptional()
  @IsString()
  @MaxLength(24)
  actionLabel?: string;

  @ApiPropertyOptional({ type: ActionDataDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ActionDataDto)
  actionData?: ActionDataDto;

  @ApiPropertyOptional({ enum: BASES, description: 'CUSTOM is always MANUAL. VERIFIED_TECHNICAL needs a verified part or interval.' })
  @IsOptional()
  @IsIn(BASES)
  basis?: BasisName;

  @ApiPropertyOptional({ description: 'Marketing (offers, camps): customers who switched promotions off do not receive it' })
  @IsOptional()
  @IsBoolean()
  isPromotional?: boolean;

  @ApiProperty({ type: AudienceDto })
  @IsObject()
  @ValidateNested()
  @Type(() => AudienceDto)
  audience!: AudienceDto;

  @ApiPropertyOptional({ description: 'Recommend this part: only tractors it is listed for receive it' })
  @IsOptional()
  @IsUUID()
  sparePartId?: string | null;

  @ApiPropertyOptional({ enum: MAINTENANCE_TASKS })
  @IsOptional()
  @IsIn(MAINTENANCE_TASKS)
  maintenanceTask?: string | null;

  @ApiPropertyOptional({ description: 'With a maintenance job: only tractors on which it is due or overdue' })
  @IsOptional()
  @IsBoolean()
  onlyWhenDue?: boolean;

  @ApiPropertyOptional({ description: 'When to send (ISO time). Empty: as soon as it is sent or approved' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  scheduledFor?: Date | null;

  @ApiPropertyOptional({ description: 'Send again every N days' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(366)
  repeatEveryDays?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  repeatUntil?: Date | null;
}

export class AudiencePreviewDto {
  @ApiProperty({ enum: ['CUSTOM', 'RECOMMENDATION'] })
  @IsIn(['CUSTOM', 'RECOMMENDATION'])
  kind!: 'CUSTOM' | 'RECOMMENDATION';

  @ApiProperty({ type: AudienceDto })
  @IsObject()
  @ValidateNested()
  @Type(() => AudienceDto)
  audience!: AudienceDto;

  @ApiPropertyOptional() @IsOptional() @IsUUID() sparePartId?: string | null;
  @ApiPropertyOptional({ enum: MAINTENANCE_TASKS }) @IsOptional() @IsIn(MAINTENANCE_TASKS) maintenanceTask?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() onlyWhenDue?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPromotional?: boolean;
}

export class ReasonDto {
  @ApiProperty()
  @IsString()
  @Length(3, 500)
  reason!: string;
}

export class CampaignQueryDto {
  @ApiPropertyOptional({ enum: ['DRAFT', 'PENDING_APPROVAL', 'SCHEDULED', 'SENT', 'CANCELLED'] })
  @IsOptional()
  @IsIn(['DRAFT', 'PENDING_APPROVAL', 'SCHEDULED', 'SENT', 'CANCELLED'])
  status?: string;

  @ApiPropertyOptional({ enum: ['CUSTOM', 'RECOMMENDATION'] })
  @IsOptional()
  @IsIn(['CUSTOM', 'RECOMMENDATION'])
  kind?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(toNumber) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ description: 'Accepted for the dashboard pager; the page size is fixed by the server' }) @IsOptional() @Transform(toNumber) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class TractorSearchDto {
  @ApiPropertyOptional({ description: 'Customer name, phone or registration' }) @IsOptional() @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() brandId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() modelId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() variantId?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(toNumber) @IsInt() @Min(0) hpMin?: number;
  @ApiPropertyOptional() @IsOptional() @Transform(toNumber) @IsInt() @Min(0) hpMax?: number;
  @ApiPropertyOptional() @IsOptional() @Transform(toNumber) @IsInt() @Min(1950) yearFrom?: number;
  @ApiPropertyOptional() @IsOptional() @Transform(toNumber) @IsInt() @Min(1950) yearTo?: number;
  @ApiPropertyOptional() @IsOptional() @Transform(toNumber) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ description: 'Accepted for the dashboard pager; the page size is fixed by the server' }) @IsOptional() @Transform(toNumber) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class SearchDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) q?: string;
}

export class SuggestionQueryDto {
  @ApiPropertyOptional({ enum: ['PENDING', 'SENT', 'DISMISSED', 'OUTDATED'] })
  @IsOptional()
  @IsIn(['PENDING', 'SENT', 'DISMISSED', 'OUTDATED'])
  status?: 'PENDING' | 'SENT' | 'DISMISSED' | 'OUTDATED';

  @ApiPropertyOptional() @IsOptional() @Transform(toNumber) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ description: 'Accepted for the dashboard pager; the page size is fixed by the server' }) @IsOptional() @Transform(toNumber) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class SuggestionIdsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  ids!: string[];
}

export class DismissDto extends SuggestionIdsDto {
  @ApiProperty()
  @IsString()
  @Length(3, 500)
  reason!: string;
}

export class RecipientsQueryDto {
  @ApiPropertyOptional() @IsOptional() @Transform(toNumber) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ description: 'Accepted for the dashboard pager; the page size is fixed by the server' }) @IsOptional() @Transform(toNumber) @IsInt() @Min(1) @Max(100) pageSize?: number;
  @ApiPropertyOptional() @IsOptional() @Transform(toBool) @IsBoolean() clickedOnly?: boolean;
}
