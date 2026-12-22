import { IsIn } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export const STRICTNESS_LEVELS = ['beginner', 'intermediate', 'hardcore'] as const;
export type StrictnessLevelValue = (typeof STRICTNESS_LEVELS)[number];

export class SetStrictnessLevelDto {
  @ApiProperty({ enum: STRICTNESS_LEVELS })
  @IsIn(STRICTNESS_LEVELS)
  level!: StrictnessLevelValue;
}
