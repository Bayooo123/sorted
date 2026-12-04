import { ApiProperty } from '@nestjs/swagger';

export class BankOptionResponseDto {
  @ApiProperty()
  code!: string;

  @ApiProperty()
  name!: string;
}
