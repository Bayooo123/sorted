import { IsEmail, IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { NIGERIAN_STATES } from '../../../common/nigerian-states';

export class SignupDto {
  @ApiProperty()
  @IsEmail({}, { message: 'email must be a valid email address' })
  email!: string;

  // Permissive E.164-ish check — Nigeria-focused (+234...) but not hardcoded
  // to it, since HANDOFF.md §8 lists "new cities/currencies" as a config
  // seam, not a hardcoded assumption.
  @ApiProperty({ description: 'E.164-style phone number, e.g. +2348012345678' })
  @Matches(/^\+?[1-9]\d{7,14}$/, { message: 'phone must be a valid E.164-style number' })
  phone!: string;

  @ApiProperty()
  @IsString()
  @Length(1, 200)
  name!: string;

  // Required for Sorted (logistics/pickup routing); not shown on Enough's
  // sign-up screen at all, so this can't be required globally — see
  // IdentityService.signup, which only validates/stores it when sent.
  @ApiProperty({ enum: NIGERIAN_STATES, required: false })
  @IsOptional()
  @IsIn(NIGERIAN_STATES)
  state?: string;

  @ApiProperty({ minLength: 8, description: 'At least 8 characters' })
  @IsString()
  @Length(8, 200, { message: 'password must be at least 8 characters' })
  password!: string;
}
