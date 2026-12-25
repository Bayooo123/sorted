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

  @ApiProperty({ description: "Sum of this purpose's not-yet-released tranches, or its full balance while term-locked." })
  lockedKobo!: string;

  @ApiProperty({ type: String, nullable: true, description: 'ISO timestamp this pocket is locked until, null if not term-locked.' })
  lockedUntil!: string | null;

  @ApiProperty({ type: Number, nullable: true, description: '6 or 12 — the term this pocket was locked for.' })
  lockTermMonths!: number | null;
}
