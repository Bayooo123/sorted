import { ApiProperty } from '@nestjs/swagger';

export class PlanPurposeResponseDto {
  @ApiProperty()
  name!: string;

  @ApiProperty()
  targetPercent!: number;
}
