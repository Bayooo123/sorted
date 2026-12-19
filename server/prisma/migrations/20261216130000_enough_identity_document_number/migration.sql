-- AlterTable
ALTER TABLE "KycRequest" ALTER COLUMN "documentBase64" DROP NOT NULL,
ADD COLUMN     "documentNumber" TEXT;
