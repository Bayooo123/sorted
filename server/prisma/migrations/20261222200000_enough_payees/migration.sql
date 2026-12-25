-- CreateTable
CREATE TABLE "EnoughPayee" (
    "id" TEXT NOT NULL,
    "enoughAccountId" TEXT NOT NULL,
    "bankCode" TEXT NOT NULL,
    "bankName" TEXT,
    "accountNumber" TEXT NOT NULL,
    "accountName" TEXT NOT NULL,
    "lastUsedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnoughPayee_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EnoughPayee_enoughAccountId_bankCode_accountNumber_key" ON "EnoughPayee"("enoughAccountId", "bankCode", "accountNumber");

-- AddForeignKey
ALTER TABLE "EnoughPayee" ADD CONSTRAINT "EnoughPayee_enoughAccountId_fkey" FOREIGN KEY ("enoughAccountId") REFERENCES "EnoughAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
