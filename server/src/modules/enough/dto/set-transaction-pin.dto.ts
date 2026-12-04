import { IsOptional, IsString, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class SetTransactionPinDto {
  @ApiProperty({ pattern: '^\\d{4}$', description: 'Exactly 4 digits' })
  @IsString()
  @Matches(/^\d{4}$/, { message: 'pin must be exactly 4 digits' })
  pin!: string;

  /** Required only when changing an existing PIN — omit on first-time setup. */
  @ApiProperty({ required: false, pattern: '^\\d{4}$', description: 'Required only when changing an existing PIN — omit on first-time setup' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}$/, { message: 'currentPin must be exactly 4 digits' })
  currentPin?: string;
}
