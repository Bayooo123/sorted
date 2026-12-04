import { ApiProperty } from '@nestjs/swagger';

export class PaymentEventViewResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  amountKobo!: string;

  @ApiProperty({ enum: ['processing', 'completed', 'failed'] })
  status!: 'processing' | 'completed' | 'failed';

  @ApiProperty({ type: String, nullable: true })
  failureReason!: string | null;

  @ApiProperty({ type: String, nullable: true })
  recipientBankName!: string | null;

  @ApiProperty()
  recipientBankCode!: string;

  @ApiProperty()
  recipientAccountNumber!: string;

  @ApiProperty()
  recipientAccountName!: string;

  @ApiProperty()
  createdAt!: string;
}
