-- AlterTable
ALTER TABLE "EnoughPurpose" ADD COLUMN "lockedUntil" TIMESTAMP(3);
ALTER TABLE "EnoughPurpose" ADD COLUMN "lockTermMonths" INTEGER;

-- CreateTable
CREATE TABLE "EnoughPurposeLockBreakEvent" (
    "id" TEXT NOT NULL,
    "enoughAccountId" TEXT NOT NULL,
    "purposeId" TEXT NOT NULL,
    "amountKobo" BIGINT NOT NULL,
    "feeKobo" BIGINT NOT NULL,
    "netKobo" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnoughPurposeLockBreakEvent_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "EnoughPurposeLockBreakEvent" ADD CONSTRAINT "EnoughPurposeLockBreakEvent_enoughAccountId_fkey" FOREIGN KEY ("enoughAccountId") REFERENCES "EnoughAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnoughPurposeLockBreakEvent" ADD CONSTRAINT "EnoughPurposeLockBreakEvent_purposeId_fkey" FOREIGN KEY ("purposeId") REFERENCES "EnoughPurpose"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
