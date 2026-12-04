import { IsString, Length } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class SubmitIdentityDto {
  @ApiProperty()
  @IsString()
  @Length(1, 200)
  firstName!: string;

  @ApiProperty()
  @IsString()
  @Length(1, 200)
  lastName!: string;

  @ApiProperty({ minLength: 11, maxLength: 11, description: '11-digit Nigerian Bank Verification Number' })
  @IsString()
  @Length(11, 11)
  bvn!: string;
}
