import { ApiProperty } from '@nestjs/swagger';

export class PurposeViewResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  balanceKobo!: string;

  @ApiProperty({ type: Number, nullable: true, description: 'Suggested share of income, 1-100, from an applied plan — null for a hand-created purpose.' })
  targetPercent!: number | null;

  @ApiProperty({ description: "Sum of this purpose's not-yet-released tranches — informational only." })
  lockedKobo!: string;
}
