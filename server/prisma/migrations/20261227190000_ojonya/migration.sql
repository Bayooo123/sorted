-- CreateTable
CREATE TABLE "OjonyaProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "surname" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "age" INTEGER NOT NULL,
    "shopsFor" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OjonyaProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OjonyaDesigner" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "brandName" TEXT NOT NULL,
    "sews" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "bankName" TEXT,
    "accountNumber" TEXT,
    "accountName" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "statusNote" TEXT,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OjonyaDesigner_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OjonyaItem" (
    "id" TEXT NOT NULL,
    "designerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "wearer" TEXT NOT NULL,
    "photoId" TEXT NOT NULL,
    "sewingKobo" BIGINT NOT NULL,
    "material" TEXT NOT NULL,
    "yards" DOUBLE PRECISION NOT NULL,
    "materialKobo" BIGINT NOT NULL,
    "days" INTEGER NOT NULL,
    "sleeves" TEXT[],
    "colours" TEXT[],
    "capKobo" BIGINT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "statusNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OjonyaItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OjonyaPerson" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "wearer" TEXT NOT NULL,
    "measurements" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OjonyaPerson_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OjonyaPhoto" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OjonyaPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OjonyaOrder" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "userId" TEXT NOT NULL,
    "designerId" TEXT,
    "itemId" TEXT,
    "title" TEXT NOT NULL,
    "wearer" TEXT NOT NULL,
    "choices" JSONB NOT NULL,
    "notes" TEXT,
    "photoIds" TEXT[],
    "personName" TEXT NOT NULL,
    "measurements" JSONB NOT NULL,
    "addressText" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "contactPhone" TEXT NOT NULL,
    "neededBy" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'requested',
    "arriveBy" TIMESTAMP(3),
    "quoteNote" TEXT,
    "materialKobo" BIGINT,
    "sewingKobo" BIGINT,
    "deliveryKobo" BIGINT,
    "totalKobo" BIGINT,
    "depositKobo" BIGINT,
    "designerKobo" BIGINT,
    "payPlan" TEXT,
    "paidKobo" BIGINT NOT NULL DEFAULT 0,
    "designerPaidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OjonyaOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OjonyaOrderEvent" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "note" TEXT,
    "photoId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OjonyaOrderEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OjonyaPayment" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "amountKobo" BIGINT NOT NULL,
    "method" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "confirmedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OjonyaPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OjonyaMessage" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "sender" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OjonyaMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OjonyaReview" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "designerId" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "stars" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "reply" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OjonyaReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OjonyaComplaint" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "userId" TEXT NOT NULL,
    "orderId" TEXT,
    "reason" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "wants" TEXT NOT NULL,
    "photoId" TEXT,
    "designerReply" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "decision" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OjonyaComplaint_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OjonyaProfile_userId_key" ON "OjonyaProfile"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "OjonyaDesigner_userId_key" ON "OjonyaDesigner"("userId");

-- CreateIndex
CREATE INDEX "OjonyaItem_status_idx" ON "OjonyaItem"("status");

-- CreateIndex
CREATE INDEX "OjonyaItem_designerId_idx" ON "OjonyaItem"("designerId");

-- CreateIndex
CREATE INDEX "OjonyaPerson_userId_idx" ON "OjonyaPerson"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "OjonyaOrder_number_key" ON "OjonyaOrder"("number");

-- CreateIndex
CREATE INDEX "OjonyaOrder_userId_idx" ON "OjonyaOrder"("userId");

-- CreateIndex
CREATE INDEX "OjonyaOrder_designerId_idx" ON "OjonyaOrder"("designerId");

-- CreateIndex
CREATE INDEX "OjonyaOrder_status_idx" ON "OjonyaOrder"("status");

-- CreateIndex
CREATE INDEX "OjonyaOrderEvent_orderId_idx" ON "OjonyaOrderEvent"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "OjonyaPayment_reference_key" ON "OjonyaPayment"("reference");

-- CreateIndex
CREATE INDEX "OjonyaPayment_orderId_idx" ON "OjonyaPayment"("orderId");

-- CreateIndex
CREATE INDEX "OjonyaMessage_orderId_idx" ON "OjonyaMessage"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "OjonyaReview_orderId_key" ON "OjonyaReview"("orderId");

-- CreateIndex
CREATE INDEX "OjonyaReview_designerId_idx" ON "OjonyaReview"("designerId");

-- CreateIndex
CREATE UNIQUE INDEX "OjonyaComplaint_number_key" ON "OjonyaComplaint"("number");

-- CreateIndex
CREATE INDEX "OjonyaComplaint_userId_idx" ON "OjonyaComplaint"("userId");

-- CreateIndex
CREATE INDEX "OjonyaComplaint_status_idx" ON "OjonyaComplaint"("status");

-- AddForeignKey
ALTER TABLE "OjonyaItem" ADD CONSTRAINT "OjonyaItem_designerId_fkey" FOREIGN KEY ("designerId") REFERENCES "OjonyaDesigner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OjonyaOrder" ADD CONSTRAINT "OjonyaOrder_designerId_fkey" FOREIGN KEY ("designerId") REFERENCES "OjonyaDesigner"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OjonyaOrder" ADD CONSTRAINT "OjonyaOrder_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "OjonyaItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OjonyaOrderEvent" ADD CONSTRAINT "OjonyaOrderEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OjonyaOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OjonyaPayment" ADD CONSTRAINT "OjonyaPayment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OjonyaOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OjonyaMessage" ADD CONSTRAINT "OjonyaMessage_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OjonyaOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OjonyaReview" ADD CONSTRAINT "OjonyaReview_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OjonyaOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OjonyaReview" ADD CONSTRAINT "OjonyaReview_designerId_fkey" FOREIGN KEY ("designerId") REFERENCES "OjonyaDesigner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OjonyaComplaint" ADD CONSTRAINT "OjonyaComplaint_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OjonyaOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;
