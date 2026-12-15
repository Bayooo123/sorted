import { ApiProperty } from '@nestjs/swagger';
import { TrancheViewResponseDto } from './tranche-view.response.dto';

export class TranchePageResponseDto {
  @ApiProperty({ type: TrancheViewResponseDto, isArray: true })
  items!: TrancheViewResponseDto[];

  @ApiProperty()
  page!: number;

  @ApiProperty()
  limit!: number;

  @ApiProperty({ description: 'Total tranches across every page, not just this one.' })
  total!: number;

  @ApiProperty()
  hasMore!: boolean;
}
