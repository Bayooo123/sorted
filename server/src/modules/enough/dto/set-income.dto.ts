import { IsInt, Max, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class SetIncomeDto {
  @ApiProperty({ minimum: 1, maximum: 31, description: 'Day of the month you get paid. A day past a given month\'s length (e.g. 31 in February) clamps to that month\'s last day.' })
  @IsInt()
  @Min(1)
  @Max(31)
  paydayDayOfMonth!: number;

  @ApiProperty({ minimum: 1, description: 'Expected income per pay period, in kobo.' })
  @IsInt()
  @Min(1)
  incomeKobo!: number;
}
