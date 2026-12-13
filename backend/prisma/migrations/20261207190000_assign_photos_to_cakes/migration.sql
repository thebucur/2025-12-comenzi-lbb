ALTER TABLE "OrderCake" ADD COLUMN "photoKey" TEXT;
ALTER TABLE "Photo" ADD COLUMN "cakeKey" TEXT;
CREATE UNIQUE INDEX "OrderCake_photoKey_key" ON "OrderCake"("photoKey");
