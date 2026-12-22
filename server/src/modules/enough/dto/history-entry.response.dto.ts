import { ApiProperty } from '@nestjs/swagger';

export class HistoryEntryResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ['deposit', 'allocation', 'payment', 'pocket_transfer'] })
  type!: 'deposit' | 'allocation' | 'payment' | 'pocket_transfer';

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

  @ApiProperty({ required: false, description: "Only set for type 'pocket_transfer'." })
  fromPurposeName?: string;

  @ApiProperty({ required: false, description: "Only set for type 'pocket_transfer'." })
  toPurposeName?: string;

  @ApiProperty({ required: false, description: "Only set for type 'pocket_transfer' — kept by Enough." })
  feeKobo?: string;
}
