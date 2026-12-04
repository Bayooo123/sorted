import { ApiProperty } from '@nestjs/swagger';

export class OkResponseDto {
  @ApiProperty({ enum: [true] })
  ok!: true;
}
