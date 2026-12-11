import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { PaymentStatus, SettlementStatus } from '../../../generated/prisma/client.js';

const trim = ({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.trim() : value);
const toNumber = ({ value }: { value: unknown }): unknown => (value === undefined || value === '' ? undefined : Number(value));

class PagedQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 100 }) @IsOptional() @Transform(toNumber) @IsInt() @Min(1) @Max(100) limit?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) cursor?: string;
}

export class InvoiceListQueryDto extends PagedQueryDto {
  @ApiPropertyOptional({ description: 'Invoice or booking number contains' }) @IsOptional() @Transform(trim) @IsString() @MaxLength(40) search?: string;
}

export class PaymentListQueryDto extends PagedQueryDto {
  @ApiPropertyOptional({ enum: PaymentStatus }) @IsOptional() @IsEnum(PaymentStatus) status?: PaymentStatus;
}

export class LedgerQueryDto extends PagedQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() mechanicId?: string;
}

export class SettlementListQueryDto extends PagedQueryDto {
  @ApiPropertyOptional({ enum: SettlementStatus }) @IsOptional() @IsEnum(SettlementStatus) status?: SettlementStatus;
  @ApiPropertyOptional() @IsOptional() @IsUUID() mechanicId?: string;
}

export class RejectPaymentDto {
  @ApiProperty() @Transform(trim) @IsString() @MinLength(3) @MaxLength(300) reason!: string;
}

export class CreateSettlementDto {
  @ApiProperty() @IsUUID() mechanicId!: string;
}

export class PayoutDto {
  @ApiProperty({ description: 'Bank/UPI reference of the payout, for the records' })
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(80)
  payoutReference!: string;
}
