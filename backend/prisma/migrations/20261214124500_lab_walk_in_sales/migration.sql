BEGIN;

-- Production and pickup share a location. Its sale permission is independent.
ALTER TABLE "Location" DROP CONSTRAINT production_site,
  ADD CONSTRAINT production_site CHECK (
    ("isProduction" = (id = 'lab')) AND
    (NOT "isProduction" OR "isDeliveryLocation")
  );

UPDATE "Location" SET "canSell" = true WHERE id = 'lab';

COMMIT;
