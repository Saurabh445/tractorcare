import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsLatitude, IsLongitude, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { IsMoneyString } from '../../../common/http/dto-helpers.js';

const trim = ({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.trim() : value);

export class ArrivedDto {
  @ApiPropertyOptional({ description: 'Where the mechanic is on arrival (recorded as evidence)' }) @IsOptional() @IsLatitude() lat?: number;
  @ApiPropertyOptional() @IsOptional() @IsLongitude() lng?: number;
}

/** Where the mechanic is now, sent by the app every half minute or so while they are on the way. */
export class LiveLocationDto {
  @ApiProperty() @IsLatitude() lat!: number;
  @ApiProperty() @IsLongitude() lng!: number;
  @ApiPropertyOptional({ description: 'How accurate the fix is, in metres' }) @IsOptional() @IsNumber() @Min(0) @Max(100000) accuracyM?: number;
}

export class AddPartDto {
  @ApiProperty({ example: 'Oil filter' }) @Transform(trim) @IsString() @MinLength(2) @MaxLength(120) name!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(80) brand?: string;
  @ApiProperty({ example: 2, description: 'How many (up to 3 decimals, e.g. litres)' })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(10000)
  quantity!: number;
  @IsMoneyString() unitPrice!: string;
}

export class WorkDoneDto {
  @ApiProperty({ description: 'What was done, in a few words. Shown to the customer.' })
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  workSummary!: string;

  @ApiPropertyOptional({ description: 'Hours on the tractor meter now' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(0)
  @Max(200000)
  engineHours?: number;
}

export class CompleteJobDto {
  @ApiProperty({ example: '123456', description: 'The code shown in the customer app' })
  @Matches(/^\d{6}$/, { message: 'The code is 6 digits' })
  code!: string;
}

export class OverrideCompleteDto {
  @ApiProperty({ description: 'Why the customer code could not be used. Kept in the audit trail.' })
  @Transform(trim)
  @IsString()
  @MinLength(5)
  @MaxLength(300)
  reason!: string;
}

export class RejectJobDto {
  @ApiProperty({ description: 'Why the mechanic cannot take this job. The admin reads it before choosing someone else.', minLength: 3, maxLength: 300 })
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reason!: string;
}

export class ConfirmVisitDto {
  @ApiPropertyOptional({ description: 'Anything agreed with the customer, e.g. a new arrival time or where to meet' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class FaultyComponentDto {
  @ApiProperty({ example: 'Clutch plate' }) @Transform(trim) @IsString() @MinLength(2) @MaxLength(80) component!: string;
  @ApiPropertyOptional({ example: 'Worn to the rivets' }) @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string;
}

export const CHECKLIST_RESULTS = ['OK', 'FIX', 'REPLACE'] as const;

/** One item of the inspection checklist: what was looked at and what it needs. */
export class ChecklistItemDto {
  @ApiProperty({ example: 'Fuel filter' }) @Transform(trim) @IsString() @MinLength(2) @MaxLength(80) item!: string;
  @ApiProperty({ enum: CHECKLIST_RESULTS, description: 'OK, FIX (repair or adjust) or REPLACE (fit a new one)' }) @IsIn(CHECKLIST_RESULTS) result!: (typeof CHECKLIST_RESULTS)[number];
  @ApiPropertyOptional({ example: 'Clogged' }) @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string;
}

/** What the mechanic found when they looked at the tractor. Saving again replaces it. */
export class InspectionDto {
  @ApiPropertyOptional({ description: 'What was found, in plain words' }) @IsOptional() @Transform(trim) @IsString() @MaxLength(1000) summary?: string;
  @ApiPropertyOptional({ type: [FaultyComponentDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => FaultyComponentDto)
  faultyComponents?: FaultyComponentDto[];
  @ApiPropertyOptional({ type: [ChecklistItemDto], description: 'The inspection checklist, one entry per item looked at' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => ChecklistItemDto)
  checklist?: ChecklistItemDto[];
}

export class ProgressNoteDto {
  @ApiProperty({ description: 'A short update the customer can read, e.g. "Old clutch plate removed, fitting the new one"', minLength: 3, maxLength: 500 })
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  note!: string;
}

export const ESTIMATE_ITEM_TYPES = ['LABOUR', 'PART', 'OTHER'] as const;
export type EstimateItemType = (typeof ESTIMATE_ITEM_TYPES)[number];

export class EstimateItemDto {
  @ApiProperty({ enum: ESTIMATE_ITEM_TYPES }) @IsIn(ESTIMATE_ITEM_TYPES) type!: EstimateItemType;
  @ApiProperty({ example: 'Clutch plate, genuine' }) @Transform(trim) @IsString() @MinLength(2) @MaxLength(120) description!: string;
  @ApiProperty({ description: 'Pieces, or hours for labour', example: 1 }) @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(10000) quantity!: number;
  @ApiProperty({ description: 'Price of one, in rupees, e.g. "1850.00"' }) @IsMoneyString() unitPrice!: string;
  @ApiPropertyOptional({ description: 'A catalogue spare part this line is for (parts only)' }) @IsOptional() @IsUUID() sparePartId?: string;
}

/** The mechanic's estimate after inspecting the tractor, or for extra work found during the job. */
export class SubmitEstimateDto {
  @ApiProperty({ type: [EstimateItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => EstimateItemDto)
  items!: EstimateItemDto[];

  @ApiPropertyOptional({ description: 'A note for the customer, e.g. why this is needed' }) @IsOptional() @Transform(trim) @IsString() @MaxLength(500) notes?: string;
}

export class DecideEstimateDto {
  @ApiPropertyOptional({ description: 'Why the estimate was declined (shown to the mechanic and the admin)' }) @IsOptional() @Transform(trim) @IsString() @MaxLength(300) reason?: string;
}
