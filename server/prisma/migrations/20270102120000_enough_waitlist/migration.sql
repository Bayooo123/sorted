-- CreateTable
CREATE TABLE "EnoughWaitlistSignup" (
    "id" TEXT NOT NULL,
    "contact" TEXT NOT NULL,
    "source" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EnoughWaitlistSignup_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EnoughWaitlistSignup_contact_key" ON "EnoughWaitlistSignup"("contact");

-- CreateIndex
CREATE INDEX "EnoughWaitlistSignup_createdAt_idx" ON "EnoughWaitlistSignup"("createdAt");
