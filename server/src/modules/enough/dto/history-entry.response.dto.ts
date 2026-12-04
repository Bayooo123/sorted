import { ApiProperty } from '@nestjs/swagger';

export class HistoryEntryResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ['deposit', 'allocation', 'payment'] })
  type!: 'deposit' | 'allocation' | 'payment';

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
}
