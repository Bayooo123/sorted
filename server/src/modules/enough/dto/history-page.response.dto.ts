import { ApiProperty } from '@nestjs/swagger';
import { HistoryEntryResponseDto } from './history-entry.response.dto';

export class HistoryPageResponseDto {
  @ApiProperty({ type: HistoryEntryResponseDto, isArray: true })
  items!: HistoryEntryResponseDto[];

  @ApiProperty()
  page!: number;

  @ApiProperty()
  limit!: number;

  @ApiProperty({ description: 'Total entries across every page, not just this one.' })
  total!: number;

  @ApiProperty()
  hasMore!: boolean;
}
