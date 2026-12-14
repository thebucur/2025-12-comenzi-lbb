BEGIN;
ALTER TABLE "CozonacOrder" ADD COLUMN "requestHash" TEXT;
CREATE INDEX "CozonacOrder_pickupDay_pickupTime_number_idx" ON "CozonacOrder" ("pickupDay","pickupTime","number");
ALTER TABLE "CozonacMovement" ADD COLUMN "requestId" TEXT, ADD COLUMN "requestHash" TEXT, ADD COLUMN result JSONB;
CREATE UNIQUE INDEX "CozonacMovement_requestId_key" ON "CozonacMovement" ("requestId");
ALTER TABLE "CozonacDispatch" ADD COLUMN "freeSheetId" TEXT REFERENCES "CozonacDispatch"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "CozonacDispatch_freeSheetId_locationId_idx" ON "CozonacDispatch" ("freeSheetId","locationId");
UPDATE "CozonacDispatch" lot SET "freeSheetId" = sheet.id
FROM "CozonacDispatch" sheet
CROSS JOIN LATERAL jsonb_array_elements_text(sheet.snapshot->'freeShipmentIds') AS ref(id)
WHERE sheet.snapshot->>'type' = 'delivery-sheet' AND lot.id=ref.id
 AND lot."locationId"=sheet."locationId" AND lot.snapshot->>'type'='shipment';
COMMIT;
