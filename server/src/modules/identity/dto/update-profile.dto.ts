import { IsOptional, IsString, Length } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/** All optional — only fields present are changed. See IdentityService.updateProfile for phone normalization. */
export class UpdateProfileDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  name?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @Length(1, 20)
  phone?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  state?: string;

  /** Empty string clears it — see IdentityService.updateProfile. */
  @ApiProperty({ required: false, description: 'Empty string clears it' })
  @IsOptional()
  @IsString()
  @Length(0, 200)
  displayName?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @Length(0, 500)
  professionalAddressText?: string;

  /** NIPOST National Digital Postcode, e.g. "LA-11-W06-TC-10" — see PostcodeService. */
  @ApiProperty({ required: false, description: 'NIPOST National Digital Postcode, e.g. "LA-11-W06-TC-10"' })
  @IsOptional()
  @IsString()
  @Length(0, 20)
  professionalAddressPostcode?: string;
}
