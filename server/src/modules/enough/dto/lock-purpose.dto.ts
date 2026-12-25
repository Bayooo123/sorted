import { IsIn } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class LockPurposeDto {
  @ApiProperty({ enum: [6, 12], description: 'Term length in months' })
  @IsIn([6, 12])
  termMonths!: 6 | 12;
}
