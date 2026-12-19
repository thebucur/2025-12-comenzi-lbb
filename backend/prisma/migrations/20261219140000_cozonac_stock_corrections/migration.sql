BEGIN;
ALTER TABLE "CozonacOrder" ADD COLUMN "cancelledAt" TIMESTAMP(3), ADD COLUMN "cancelledById" TEXT;
ALTER TABLE "CozonacDispatch" ADD COLUMN "freeCancelledAt" TIMESTAMP(3), ADD COLUMN "freeCancelledById" TEXT;
ALTER TABLE "CozonacMovement"
  ADD COLUMN "actorName" TEXT, ADD COLUMN "difference" INTEGER,
  ADD COLUMN "closedAt" TIMESTAMP(3), ADD COLUMN "closedById" TEXT,
  ADD COLUMN "saleId" TEXT, ADD COLUMN "sequence" INTEGER;

-- Preserve the order of historical quick corrections. Future writes get a sequence
-- after acquiring the stock lock, independent of transaction start time.
WITH ranked AS (
  SELECT id, row_number() OVER (ORDER BY "createdAt", id) AS n FROM "CozonacMovement"
)
UPDATE "CozonacMovement" m SET "sequence" = ranked.n FROM ranked WHERE m.id = ranked.id;
CREATE SEQUENCE "CozonacMovement_sequence_seq" AS INTEGER OWNED BY "CozonacMovement"."sequence";
SELECT setval('"CozonacMovement_sequence_seq"', COALESCE(MAX("sequence"), 0) + 1, false) FROM "CozonacMovement";
ALTER TABLE "CozonacMovement" ALTER COLUMN "sequence" SET NOT NULL,
  ALTER COLUMN "sequence" SET DEFAULT nextval('"CozonacMovement_sequence_seq"');
CREATE UNIQUE INDEX "CozonacMovement_sequence_key" ON "CozonacMovement"("sequence");
CREATE UNIQUE INDEX "CozonacMovement_saleId_key" ON "CozonacMovement"("saleId");
CREATE INDEX "CozonacMovement_kind_closedAt_idx" ON "CozonacMovement"("kind","closedAt");
COMMIT;
