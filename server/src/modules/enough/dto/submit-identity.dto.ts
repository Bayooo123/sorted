import { IsDateString, IsIn, IsOptional, IsString, Length, ValidateIf } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { KYC_DOCUMENT_TYPES, KycDocumentTypeValue } from '../../identity/kyc-document-type';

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

  // Both optional on this DTO (BVN/account creation never blocks on these —
  // TransactPay's own createAccount call needs only the BVN above), but if
  // either is sent the other is required too, since a document with no
  // declared type (or a type with no document) can't be filed for review.
  @ApiProperty({
    required: false,
    description: 'Data URI (image/png, image/jpeg or image/webp) of the ID document named by documentType — the "upload your ID" step in the design. Optional at submit time; filed for manual review once both this and documentType are sent.',
  })
  @ValidateIf((o) => o.documentBase64 !== undefined || o.documentType !== undefined)
  @IsString()
  documentBase64?: string;

  @ApiProperty({ required: false, enum: KYC_DOCUMENT_TYPES, description: 'Which document documentBase64 is a photo of.' })
  @ValidateIf((o) => o.documentBase64 !== undefined || o.documentType !== undefined)
  @IsIn(KYC_DOCUMENT_TYPES)
  documentType?: KycDocumentTypeValue;

  @ApiProperty({ required: false, description: 'Optional note to the reviewer, e.g. why a document looks unusual.' })
  @IsOptional()
  @IsString()
  @Length(0, 500)
  documentNote?: string;
}
