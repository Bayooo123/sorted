import { IsString, Length } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ResolveAccountDto {
  @ApiProperty()
  @IsString()
  @Length(1, 20)
  bankCode!: string;

  @ApiProperty()
  @IsString()
  @Length(4, 20)
  accountNumber!: string;
}
