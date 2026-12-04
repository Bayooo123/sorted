import { IsString, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UnlockTrancheDto {
  @ApiProperty({ pattern: '^\\d{4}$', description: 'Exactly 4 digits' })
  @IsString()
  @Matches(/^\d{4}$/, { message: 'pin must be exactly 4 digits' })
  pin!: string;
}
