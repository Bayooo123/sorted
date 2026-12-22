-- CreateEnum
CREATE TYPE "EnoughStrictnessLevel" AS ENUM ('beginner', 'intermediate', 'hardcore');

-- AlterTable
ALTER TABLE "EnoughAccount" ADD COLUMN     "strictnessLevel" "EnoughStrictnessLevel" NOT NULL DEFAULT 'beginner',
ADD COLUMN     "strictnessLockedUntil" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "EnoughPocketTransferEvent" (
    "id" TEXT NOT NULL,
    "enoughAccountId" TEXT NOT NULL,
    "fromPurposeId" TEXT NOT NULL,
    "toPurposeId" TEXT NOT NULL,
    "amountKobo" BIGINT NOT NULL,
    "feeKobo" BIGINT NOT NULL,
    "netKobo" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnoughPocketTransferEvent_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "EnoughPocketTransferEvent" ADD CONSTRAINT "EnoughPocketTransferEvent_enoughAccountId_fkey" FOREIGN KEY ("enoughAccountId") REFERENCES "EnoughAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnoughPocketTransferEvent" ADD CONSTRAINT "EnoughPocketTransferEvent_fromPurposeId_fkey" FOREIGN KEY ("fromPurposeId") REFERENCES "EnoughPurpose"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnoughPocketTransferEvent" ADD CONSTRAINT "EnoughPocketTransferEvent_toPurposeId_fkey" FOREIGN KEY ("toPurposeId") REFERENCES "EnoughPurpose"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
