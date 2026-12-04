import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min, ValidateNested } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class PurposeScheduleDto {
  @ApiProperty({ minimum: 1, maximum: 90 })
  @IsInt()
  @Min(1)
  @Max(90)
  tranches!: number;

  @ApiProperty({ minimum: 1, maximum: 90 })
  @IsInt()
  @Min(1)
  @Max(90)
  intervalDays!: number;
}

export class AllocatePurposeDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  amountKobo!: number;

  @ApiProperty({ type: PurposeScheduleDto, required: false, description: 'Splits this allocation into N tranches releasing every intervalDays' })
  @IsOptional()
  @ValidateNested()
  @Type(() => PurposeScheduleDto)
  schedule?: PurposeScheduleDto;
}
