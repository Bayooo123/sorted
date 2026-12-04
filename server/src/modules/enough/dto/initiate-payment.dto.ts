import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Length, Matches, Min, ValidateIf, ValidateNested } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class PaymentSourceDto {
  @ApiProperty({ enum: ['landing_spot', 'purpose'] })
  @IsIn(['landing_spot', 'purpose'])
  type!: 'landing_spot' | 'purpose';

  @ApiProperty({ required: false, description: "Required when type is 'purpose'" })
  @ValidateIf((o) => o.type === 'purpose')
  @IsString()
  purposeId?: string;
}

export class InitiatePaymentDto {
  @ApiProperty({ type: PaymentSourceDto, description: 'Where the payment draws from — the landing spot, or a specific purpose' })
  @ValidateNested()
  @Type(() => PaymentSourceDto)
  source!: PaymentSourceDto;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  amountKobo!: number;

  @ApiProperty()
  @IsString()
  @Length(1, 20)
  bankCode!: string;

  @ApiProperty()
  @IsString()
  @Length(4, 20)
  accountNumber!: string;

  @ApiProperty({ pattern: '^\\d{4}$', description: 'Exactly 4 digits' })
  @IsString()
  @Matches(/^\d{4}$/, { message: 'pin must be exactly 4 digits' })
  pin!: string;
}
