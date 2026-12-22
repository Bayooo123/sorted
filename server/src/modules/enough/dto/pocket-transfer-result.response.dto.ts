import { ApiProperty } from '@nestjs/swagger';
import { PurposeViewResponseDto } from './purpose-view.response.dto';

export class PocketTransferResultResponseDto {
  @ApiProperty({ type: PurposeViewResponseDto })
  fromPurpose!: PurposeViewResponseDto;

  @ApiProperty({ type: PurposeViewResponseDto })
  toPurpose!: PurposeViewResponseDto;

  @ApiProperty()
  amountKobo!: string;

  @ApiProperty({ description: 'Kept by Enough.' })
  feeKobo!: string;

  @ApiProperty({ description: 'amountKobo minus feeKobo — what actually landed in toPurpose.' })
  netKobo!: string;

  @ApiProperty({ description: 'ISO timestamp — now for beginner; otherwise when the delay lifts.' })
  availableAt!: string;
}
