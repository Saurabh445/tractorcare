import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

/** A money amount sent as text so no precision is lost on the way: "1500", "1500.5" or "1500.50"; never negative. */
export function IsMoneyString() {
  return applyDecorators(
    ApiProperty({ type: String, example: '1500.00', description: 'Rupees as text, at most 2 decimals' }),
    Matches(/^\d{1,10}(\.\d{1,2})?$/, { message: 'must be an amount in rupees with at most 2 decimals, e.g. 1500.50' }),
  );
}
