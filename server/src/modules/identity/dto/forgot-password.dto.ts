import { IsString, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ForgotPasswordDto {
  @ApiProperty({ description: 'An email or a phone number' })
  @IsString()
  @MinLength(3)
  identifier!: string;
}
