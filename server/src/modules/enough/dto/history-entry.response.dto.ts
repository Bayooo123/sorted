import { ApiProperty } from '@nestjs/swagger';

export class HistoryEntryResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ['deposit', 'allocation', 'payment', 'pocket_transfer', 'lock_break'] })
  type!: 'deposit' | 'allocation' | 'payment' | 'pocket_transfer' | 'lock_break';

  @ApiProperty()
  amountKobo!: string;

  @ApiProperty()
  occurredAt!: string;

  @ApiProperty({ required: false, description: "Only set for type 'allocation' — which purpose the money was pushed into." })
  purposeName?: string;

  @ApiProperty({ required: false, enum: ['processing', 'completed', 'failed'], description: "Only set for type 'payment'." })
  paymentStatus?: 'processing' | 'completed' | 'failed';

  @ApiProperty({ required: false, description: "Only set for type 'payment'." })
  recipientAccountName?: string;

  @ApiProperty({ required: false, description: "Set for type 'pocket_transfer' (the source pocket) and 'lock_break' (the pocket the lock was broken on)." })
  fromPurposeName?: string;

  @ApiProperty({ required: false, description: "Only set for type 'pocket_transfer'." })
  toPurposeName?: string;

  @ApiProperty({ required: false, description: "Set for type 'pocket_transfer' and 'lock_break' — kept by Enough." })
  feeKobo?: string;
}
