import { ApiProperty } from '@nestjs/swagger';
import { PurposeViewResponseDto } from './purpose-view.response.dto';

export class LockBreakResultResponseDto {
  @ApiProperty({ type: PurposeViewResponseDto })
  purpose!: PurposeViewResponseDto;

  @ApiProperty({ description: "The landing spot's new balance — where the net amount was credited." })
  availableBalanceKobo!: string;

  @ApiProperty()
  amountKobo!: string;

  @ApiProperty({ description: '3% of amountKobo — kept by Enough.' })
  feeKobo!: string;

  @ApiProperty({ description: 'amountKobo minus feeKobo — what actually landed in the landing spot, available immediately.' })
  netKobo!: string;
}
