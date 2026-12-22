import { IsIn, IsOptional, IsString, Length } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { KYC_DOCUMENT_TYPES, KycDocumentTypeValue } from '../../identity/kyc-document-type';

/**
 * The Tier-2 upgrade path — callable any time after the Enough account
 * already exists (never during SubmitIdentityDto's own call, and never
 * blocking account activation): a typed ID number instead of a document
 * photo upload, since CBN's own Tier 1 KYC floor doesn't require a
 * document at all (see design/enough-mobile-screens.html's "Verify your
 * identity" card-caption) and a number is what an eventual BVN/NIN
 * verification provider can actually check electronically — a photo
 * upload would only ever support manual review.
 */
export class AddIdentityDocumentDto {
  @ApiProperty({ enum: KYC_DOCUMENT_TYPES })
  @IsIn(KYC_DOCUMENT_TYPES)
  documentType!: KycDocumentTypeValue;

  // Deliberately lenient — Nigerian ID number formats vary by type (NIN is
  // 11 digits, driver's license/voter's card formats aren't as fixed, a
  // passport is alphanumeric) and real-world data is messy; reject only
  // the obviously-wrong lengths, not a plausible format per type.
  @ApiProperty({ minLength: 4, maxLength: 20, description: 'The ID number itself (e.g. the 11-digit NIN) — not a document upload.' })
  @IsString()
  @Length(4, 20)
  documentNumber!: string;

  @ApiProperty({ required: false, description: 'Optional note to the reviewer.' })
  @IsOptional()
  @IsString()
  @Length(0, 500)
  note?: string;
}
