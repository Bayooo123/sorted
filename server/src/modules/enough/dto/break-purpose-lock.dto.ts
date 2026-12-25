import { IsInt, IsString, Matches, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class BreakPurposeLockDto {
  @ApiProperty({ minimum: 1, description: "Amount to break out early — up to the pocket's full balance. The rest, if any, stays locked under the original term." })
  @IsInt()
  @Min(1)
  amountKobo!: number;

  @ApiProperty({ pattern: '^\\d{4}$', description: 'Exactly 4 digits' })
  @IsString()
  @Matches(/^\d{4}$/, { message: 'pin must be exactly 4 digits' })
  pin!: string;
}
