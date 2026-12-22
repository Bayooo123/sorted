import { ApiProperty } from '@nestjs/swagger';

export class PayeeViewResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  bankCode!: string;

  @ApiProperty({ type: String, nullable: true })
  bankName!: string | null;

  @ApiProperty()
  accountNumber!: string;

  @ApiProperty()
  accountName!: string;

  @ApiProperty()
  lastUsedAt!: string;
}
