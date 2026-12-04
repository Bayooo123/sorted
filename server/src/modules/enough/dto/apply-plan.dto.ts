import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsInt, IsString, Length, Max, Min, ValidateNested } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class PlanPurposeDto {
  @ApiProperty()
  @IsString()
  @Length(1, 100)
  name!: string;

  @ApiProperty({ minimum: 1, maximum: 100 })
  @IsInt()
  @Min(1)
  @Max(100)
  targetPercent!: number;
}

export class ApplyPlanDto {
  @ApiProperty({ type: PlanPurposeDto, isArray: true, minItems: 1, maxItems: 8 })
  @ValidateNested({ each: true })
  @Type(() => PlanPurposeDto)
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  purposes!: PlanPurposeDto[];
}
