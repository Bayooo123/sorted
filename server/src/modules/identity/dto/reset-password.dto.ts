import { IsString, Length, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ResetPasswordDto {
  @ApiProperty({ description: 'An email or a phone number' })
  @IsString()
  @MinLength(3)
  identifier!: string;

  @ApiProperty({ minLength: 6, maxLength: 6, description: 'The 6-digit code sent to the user' })
  @IsString()
  @Length(6, 6)
  code!: string;

  @ApiProperty({ minLength: 8 })
  @IsString()
  @MinLength(8)
  newPassword!: string;
}
