BEGIN;
SET LOCAL lock_timeout = '5s';
-- CreateTable
CREATE TABLE "CozonacPrintReceipt" (
    "messageId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CozonacPrintReceipt_pkey" PRIMARY KEY ("messageId","orderId")
);

-- CreateIndex
CREATE INDEX "CozonacPrintReceipt_orderId_idx" ON "CozonacPrintReceipt"("orderId");

-- AddForeignKey
ALTER TABLE "CozonacPrintReceipt" ADD CONSTRAINT "CozonacPrintReceipt_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "CozonacOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CozonacPrintReceipt" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "CozonacPrintReceipt" FROM PUBLIC;
COMMIT;
