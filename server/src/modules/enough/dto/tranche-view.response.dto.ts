import { ApiProperty } from '@nestjs/swagger';

export class TrancheViewResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  amountKobo!: string;

  @ApiProperty()
  releaseAt!: string;

  @ApiProperty()
  released!: boolean;

  @ApiProperty()
  releasedEarly!: boolean;
}
