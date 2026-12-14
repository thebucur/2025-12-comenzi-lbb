BEGIN;

-- Link orders, physical stock and its journal to sites, never to login IDs.
ALTER TABLE "CozonacOrder" ADD CONSTRAINT "CozonacOrder_locationId_fkey"
  FOREIGN KEY ("locationId") REFERENCES "Location"(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE "CozonacBalance" ADD CONSTRAINT "CozonacBalance_locationId_fkey"
  FOREIGN KEY ("locationId") REFERENCES "Location"(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE "CozonacMovement" ADD CONSTRAINT "CozonacMovement_locationId_fkey"
  FOREIGN KEY ("locationId") REFERENCES "Location"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

COMMIT;
