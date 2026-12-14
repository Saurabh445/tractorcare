import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ReviewStatus } from '../../../generated/prisma/client.js';
import { REVIEW_TAGS, type ReviewTag } from '../review-tags.js';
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
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { BookingStatus, RequestKind } from '../../../generated/prisma/client.js';

const trim = ({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.trim() : value);
const toNumber = ({ value }: { value: unknown }): unknown => (value === undefined || value === '' ? undefined : Number(value));

export class CreateBookingDto {
  @ApiProperty() @IsUUID() tractorId!: string;

  @ApiPropertyOptional({ enum: RequestKind, default: RequestKind.SERVICING, description: 'What the customer needs. Spare parts, lubricants and other can only be direct requests.' })
  @IsOptional()
  @IsEnum(RequestKind)
  requestKind?: RequestKind;

  @ApiPropertyOptional({ type: [String], description: 'Priced services to book together. Leave empty to raise a direct request and describe the need in customerNotes.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  serviceIds?: string[];

  @ApiPropertyOptional({ description: 'What the customer needs or what is wrong with the tractor. Required for a direct request.' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  customerNotes?: string;

  @ApiProperty({ example: '2026-12-15', description: 'Calendar date of the visit, in the business time zone' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must look like 2026-12-15' })
  date!: string;

  @ApiProperty() @IsUUID() timeSlotId!: string;

  @ApiProperty({ example: 'Near the water tank, Ward 4, Sikar' })
  @Transform(trim)
  @IsString()
  @MinLength(5)
  @MaxLength(300)
  serviceAddress!: string;

  @ApiPropertyOptional({ description: 'Where the tractor is. Without it the tractor or profile location is used; with none, an admin assigns the mechanic.' })
  @IsOptional()
  @IsLatitude()
  serviceLat?: number;

  @ApiPropertyOptional() @IsOptional() @IsLongitude() serviceLng?: number;
}

export class CancelBookingDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MinLength(3) @MaxLength(300) reason?: string;
}

export class RejectOfferDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(200) reason?: string;
}

export class AssignMechanicDto {
  @ApiProperty() @IsUUID() mechanicId!: string;
}

export class BookingListQueryDto {
  @ApiPropertyOptional({ enum: ['active', 'history'], description: 'active: not finished; history: completed or cancelled' })
  @IsOptional()
  @IsEnum({ active: 'active', history: 'history' })
  scope?: 'active' | 'history';

  @ApiPropertyOptional({ enum: BookingStatus }) @IsOptional() @IsEnum(BookingStatus) status?: BookingStatus;

  @ApiPropertyOptional({ enum: RequestKind, description: 'Only this kind of request (admin)' }) @IsOptional() @IsEnum(RequestKind) requestKind?: RequestKind;

  @ApiPropertyOptional({ description: 'Admin: only bookings still waiting for a mechanic (new, searching or unassigned)' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === 'true' || value === true)
  @IsBoolean()
  needsMechanic?: boolean;

  @ApiPropertyOptional({ description: 'Booking number contains (admin)' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  search?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) cursor?: string;
}

/** The owner's rating of a completed job. */
export class ReviewDto {
  @ApiProperty({ minimum: 1, maximum: 5, example: 5 }) @IsInt() @Min(1) @Max(5) rating!: number;
  @ApiPropertyOptional({ enum: REVIEW_TAGS, isArray: true, description: 'Quick tags the owner tapped' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(REVIEW_TAGS.length)
  @ArrayUnique()
  @IsIn(REVIEW_TAGS, { each: true })
  tags?: ReviewTag[];
  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @Transform(trim) @IsString() @MaxLength(500) comment?: string;
}

export class ReviewStatusDto {
  @ApiProperty({ enum: ReviewStatus }) @IsEnum(ReviewStatus) status!: ReviewStatus;
}
