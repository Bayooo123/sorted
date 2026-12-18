import { ApiProperty } from '@nestjs/swagger';

export class EnoughAccountViewResponseDto {
  @ApiProperty({ enum: ['unrequested', 'restricted', 'pending', 'active', 'unsupported'] })
  status!: 'unrequested' | 'restricted' | 'pending' | 'active' | 'unsupported';

  @ApiProperty({ type: String, nullable: true, description: "Human-readable reason when not active — null once active." })
  statusDetail!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'The name senders see in their banking app — null until the account exists.' })
  accountName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  virtualAccountNumber!: string | null;

  @ApiProperty({ type: String, nullable: true })
  bankName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  bankCode!: string | null;

  @ApiProperty({ description: 'Running total of confirmed deposits, in kobo — not a full ledger.' })
  availableBalanceKobo!: string;

  @ApiProperty({ description: 'Whether a transaction PIN has been set — never the PIN or its hash.' })
  hasTransactionPin!: boolean;

  @ApiProperty({ type: String, nullable: true, description: 'Free-text "describe yourself" — null until saved.' })
  description!: string | null;

  @ApiProperty({ enum: ['beginner', 'intermediate', 'hardcore'] })
  strictnessLevel!: 'beginner' | 'intermediate' | 'hardcore';

  @ApiProperty({ type: String, nullable: true, description: "Null when not locked (always true for beginner) — otherwise the level can't change again until this date." })
  strictnessLockedUntil!: string | null;

  @ApiProperty({ type: Number, nullable: true, description: 'Day of the month the user gets paid — null until set.' })
  paydayDayOfMonth!: number | null;

  @ApiProperty({ type: String, nullable: true, description: 'Expected income per pay period, in kobo — null until set.' })
  incomeKobo!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Derived from paydayDayOfMonth relative to now — null whenever that is.' })
  nextPaydayAt!: string | null;
}
