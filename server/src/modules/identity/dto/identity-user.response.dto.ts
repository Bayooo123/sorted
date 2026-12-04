import { ApiProperty } from '@nestjs/swagger';

export class BusinessProfileResponseDto {
  @ApiProperty()
  companyRegistrationNumber!: string;

  @ApiProperty({ type: [String] })
  directorNames!: string[];

  @ApiProperty()
  businessEmail!: string;

  @ApiProperty()
  businessPhone!: string;

  @ApiProperty()
  businessAddress!: string;

  @ApiProperty()
  updatedAt!: Date;
}

export class IdentityUserResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, nullable: true })
  phone!: string | null;

  @ApiProperty({ type: String, nullable: true })
  email!: string | null;

  @ApiProperty({ type: String, nullable: true })
  name!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Public-facing name shown in the professional directory' })
  displayName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  state!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Data URI, e.g. "data:image/jpeg;base64,..."' })
  avatarBase64!: string | null;

  @ApiProperty({ enum: ['client', 'professional'], isArray: true })
  roles!: ('client' | 'professional')[];

  @ApiProperty({ enum: ['unverified', 'pending', 'verified', 'rejected'] })
  kycStatus!: 'unverified' | 'pending' | 'verified' | 'rejected';

  @ApiProperty({ enum: ['individual', 'business'] })
  accountType!: 'individual' | 'business';

  @ApiProperty({ type: BusinessProfileResponseDto, nullable: true, description: "Present only when accountType is 'business'" })
  businessProfile!: BusinessProfileResponseDto | null;

  @ApiProperty({ type: [String] })
  serviceOfferingSubmarketIds!: string[];

  @ApiProperty({ type: [String] })
  seekingCategorySubmarketIds!: string[];

  @ApiProperty({ type: String, nullable: true })
  professionalAddressText!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'NIPOST National Digital Postcode, e.g. "LA-11-W06-TC-10"' })
  professionalAddressPostcode!: string | null;
}
