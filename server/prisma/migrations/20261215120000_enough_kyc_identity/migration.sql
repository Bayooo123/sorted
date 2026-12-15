-- CreateEnum
CREATE TYPE "KycPurpose" AS ENUM ('professional', 'enough_identity');

-- CreateEnum
CREATE TYPE "KycDocumentType" AS ENUM ('nin_slip', 'passport', 'drivers_license', 'voters_card');

-- AlterTable
ALTER TABLE "KycRequest" ADD COLUMN     "documentType" "KycDocumentType",
ADD COLUMN     "purpose" "KycPurpose" NOT NULL DEFAULT 'professional';

-- CreateIndex
CREATE INDEX "KycRequest_purpose_status_idx" ON "KycRequest"("purpose", "status");
