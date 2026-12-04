import { ApiProperty } from '@nestjs/swagger';
import { PurposeViewResponseDto } from './purpose-view.response.dto';

export class AllocateResultResponseDto {
  @ApiProperty({ type: PurposeViewResponseDto })
  purpose!: PurposeViewResponseDto;

  @ApiProperty()
  availableBalanceKobo!: string;
}
