import { ApiProperty } from '@nestjs/swagger';

export class ResolvedAccountResponseDto {
  @ApiProperty({ description: 'Resolved server-side, never trusted from the client — shown back for confirmation before send.' })
  accountName!: string;

  @ApiProperty()
  accountNumber!: string;
}
