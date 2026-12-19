import { IsInt, IsOptional, IsString, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class TestCreditDto {
  @ApiProperty({ minimum: 1, description: 'Amount in kobo to credit.' })
  @IsInt()
  @Min(1)
  amountKobo!: number;

  @ApiPropertyOptional({ description: 'Pocket (purpose) id to credit directly. Omit to credit the landing spot instead.' })
  @IsOptional()
  @IsString()
  purposeId?: string;
}
