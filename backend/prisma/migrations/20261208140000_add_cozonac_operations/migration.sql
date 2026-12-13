-- CreateTable
CREATE TABLE "CozonacOrder" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "createdById" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "locationName" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "address" TEXT,
    "clientName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "pickupDay" TEXT NOT NULL,
    "pickupTime" TEXT NOT NULL,
    "notes" TEXT,
    "cakeOrderId" TEXT,
    "cakeOrderNumber" INTEGER,
    "items" JSONB NOT NULL,
    "preparedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "sentFrom" TEXT,
    "deliveredAt" TIMESTAMP(3),
    "dispatchId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CozonacOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CozonacCounter" (
    "id" TEXT NOT NULL,
    "lastNumber" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "CozonacCounter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CozonacBalance" (
    "locationId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "size" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "soldSinceSet" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CozonacBalance_pkey" PRIMARY KEY ("locationId","key")
);

-- CreateTable
CREATE TABLE "CozonacMovement" (
    "id" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CozonacMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CozonacDispatch" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "locationName" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CozonacDispatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CozonacOrder_requestId_key" ON "CozonacOrder"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "CozonacOrder_number_key" ON "CozonacOrder"("number");

-- CreateIndex
CREATE INDEX "CozonacOrder_locationId_pickupDay_pickupTime_idx" ON "CozonacOrder"("locationId", "pickupDay", "pickupTime");

-- CreateIndex
CREATE INDEX "CozonacOrder_createdById_pickupDay_idx" ON "CozonacOrder"("createdById", "pickupDay");

-- CreateIndex
CREATE INDEX "CozonacOrder_cakeOrderId_idx" ON "CozonacOrder"("cakeOrderId");

-- CreateIndex
CREATE INDEX "CozonacMovement_locationId_createdAt_idx" ON "CozonacMovement"("locationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CozonacDispatch_requestId_key" ON "CozonacDispatch"("requestId");

-- CreateIndex
CREATE INDEX "CozonacDispatch_locationId_createdAt_idx" ON "CozonacDispatch"("locationId", "createdAt");

-- AddForeignKey
ALTER TABLE "CozonacOrder" ADD CONSTRAINT "CozonacOrder_cakeOrderId_fkey" FOREIGN KEY ("cakeOrderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
