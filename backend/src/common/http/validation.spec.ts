import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsDefined, IsInt, IsString, Length, Min, ValidateNested } from 'class-validator';
import { createValidationPipe } from './validation.js';

class AddressDto {
  @IsString()
  @Length(6, 6)
  pincode!: string;
}

class CreateThingDto {
  @IsString()
  @Length(2, 20)
  name!: string;

  @IsInt()
  @Min(1)
  quantity!: number;

  // A required nested object needs @IsDefined(): @ValidateNested() alone silently accepts a missing value.
  @IsDefined()
  @ValidateNested()
  @Type(() => AddressDto)
  address!: AddressDto;
}

const pipe = createValidationPipe();
const transform = (value: unknown) => pipe.transform(value, { type: 'body', metatype: CreateThingDto });

describe('global validation pipe', () => {
  it('accepts a valid payload and returns a typed DTO instance', async () => {
    const out = await transform({ name: 'Plough', quantity: 2, address: { pincode: '411001' } });
    expect(out).toBeInstanceOf(CreateThingDto);
    expect(out.address).toBeInstanceOf(AddressDto);
  });

  it('rejects with VALIDATION_FAILED and a flat list of field errors, including nested fields', async () => {
    const error = await transform({ name: 'x', quantity: 0, address: { pincode: '12' } }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    const body = (error as BadRequestException).getResponse() as { code: string; errors: { field: string; messages: string[] }[] };
    expect(body.code).toBe('VALIDATION_FAILED');
    expect(body.errors.map((e) => e.field).sort()).toEqual(['address.pincode', 'name', 'quantity']);
  });

  it('rejects unknown properties instead of silently dropping them (no mass-assignment)', async () => {
    const error = await transform({ name: 'Plough', quantity: 1, address: { pincode: '411001' }, role: 'ADMIN' }).catch((e: unknown) => e);

    const body = (error as BadRequestException).getResponse() as { errors: { field: string }[] };
    expect(body.errors.map((e) => e.field)).toContain('role');
  });

  it('rejects a missing required nested object (requires @IsDefined on the DTO field)', async () => {
    await expect(transform({ name: 'Plough', quantity: 1 })).rejects.toBeInstanceOf(BadRequestException);
  });
});
