import { IsInt, IsString, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class TransferBetweenPurposesDto {
  @ApiProperty()
  @IsString()
  fromPurposeId!: string;

  @ApiProperty()
  @IsString()
  toPurposeId!: string;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  amountKobo!: number;
}
