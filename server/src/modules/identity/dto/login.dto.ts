import { IsString, Length } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class LoginDto {
  /** An email or a phone number — IdentityService.login checks both columns. */
  @ApiProperty({ description: 'An email or a phone number' })
  @IsString()
  @Length(1, 200)
  identifier!: string;

  @ApiProperty()
  @IsString()
  @Length(1, 200)
  password!: string;
}
