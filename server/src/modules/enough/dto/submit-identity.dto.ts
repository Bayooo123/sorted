import { IsDateString, IsString, Length } from 'class-validator';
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

  // Shown on Screen 2 ("Verify your identity") but previously never reached
  // the backend at all — the design asks for it, CBN's Tier 1 KYC floor
  // doesn't strictly require it, but it's still useful as its own fraud
  // signal and is commonly expected by BVN-lookup providers' match checks.
  // ISO 8601 date-only (YYYY-MM-DD) — the client converts from its date
  // picker before sending.
  @ApiProperty({ description: 'ISO 8601 date (YYYY-MM-DD), e.g. 1991-04-15' })
  @IsDateString({ strict: true }, { message: 'dateOfBirth must be an ISO 8601 date, e.g. 1991-04-15' })
  dateOfBirth!: string;
}
