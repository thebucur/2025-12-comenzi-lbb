BEGIN;

CREATE TYPE "UserRole" AS ENUM ('ADMIN', 'LABORATORY', 'STORE');
CREATE TABLE "Location" (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  "isDeliveryLocation" BOOLEAN NOT NULL DEFAULT false,
  "isProduction" BOOLEAN NOT NULL DEFAULT false,
  "canSell" BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT production_site CHECK (
    ("isProduction" = (id = 'lab')) AND
    (NOT "isProduction" OR ("isDeliveryLocation" AND NOT "canSell"))
  )
);
CREATE UNIQUE INDEX "Location_lower_name" ON "Location" (lower(name));
INSERT INTO "Location" (id, name, "isDeliveryLocation", "isProduction", "canSell")
VALUES ('lab', 'LABORATOR', true, true, false);

-- Keep historic store identifiers stable. Never combine potentially overlapping physical counts.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "User" u WHERE lower(u.username) = 'laborator' AND u.id <> 'lab' AND (
      EXISTS (SELECT FROM "CozonacBalance" WHERE "locationId" = u.id)
      OR EXISTS (SELECT FROM "CozonacMovement" WHERE "locationId" = u.id)
      OR EXISTS (SELECT FROM "CozonacOrder" WHERE "locationId" = u.id)
      OR EXISTS (SELECT FROM "CozonacDispatch" WHERE "locationId" = u.id)
    )
  ) THEN
    RAISE EXCEPTION 'Reconcile the legacy LABORATOR shop and central lab inventory before migrating';
  END IF;
END $$;
INSERT INTO "Location" (id, name, "isDeliveryLocation")
SELECT id, username, "isDeliveryLocation" FROM "User"
WHERE lower(username) NOT IN ('admin','laborator');

ALTER TABLE "User" ADD COLUMN role "UserRole" NOT NULL DEFAULT 'STORE',
  ADD COLUMN "locationId" TEXT REFERENCES "Location"(id) ON UPDATE CASCADE ON DELETE RESTRICT;
UPDATE "User" SET role = (CASE lower(username) WHEN 'admin' THEN 'ADMIN'
  WHEN 'laborator' THEN 'LABORATORY' ELSE 'STORE' END)::"UserRole",
  "locationId" = CASE WHEN lower(username) IN ('admin','laborator') THEN 'lab' ELSE id END;
ALTER TABLE "User" ADD CONSTRAINT role_location CHECK (
  CASE WHEN role = 'STORE' THEN "locationId" IS DISTINCT FROM 'lab'
       ELSE "locationId" IS NOT DISTINCT FROM 'lab' END
);
CREATE INDEX "User_locationId_idx" ON "User" ("locationId");
ALTER TABLE "User" DROP COLUMN "isDeliveryLocation";

-- Invalidate pre-role credentials and discard the obsolete delegation relationship.
DELETE FROM "AuthSession";
ALTER TABLE "AuthSession" DROP COLUMN "parentId";
ALTER TABLE "AuthSession" ADD CONSTRAINT valid_scope CHECK (scope IN ('store', 'admin'));
ALTER TABLE "Location" ENABLE ROW LEVEL SECURITY;
COMMIT;
