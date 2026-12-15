/**
 * Mirrors Prisma's KycDocumentType enum as a plain string-literal union, so
 * DTOs outside this module (Enough's SubmitIdentityDto) can validate
 * against it with class-validator's @IsIn without importing @prisma/client
 * types into a DTO file, matching how KycRequestStatus's values are
 * inlined in ReviewKycDto rather than imported from Prisma.
 */
export const KYC_DOCUMENT_TYPES = ['nin_slip', 'passport', 'drivers_license', 'voters_card'] as const;

export type KycDocumentTypeValue = (typeof KYC_DOCUMENT_TYPES)[number];
