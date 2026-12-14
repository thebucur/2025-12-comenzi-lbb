BEGIN;
ALTER TABLE "Order" ADD COLUMN "requestHash" TEXT, ADD COLUMN "createdById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- Only exact, unique usernames that existed when the order was created are safe to match.
UPDATE "Order" o SET "createdById" = u.id FROM "User" u
WHERE o."createdByUsername" = u.username AND u."createdAt" <= o."createdAt"
  AND NOT EXISTS (SELECT 1 FROM "User" other WHERE other.id <> u.id AND lower(other.username) = lower(u.username));
CREATE INDEX "Order_createdById_pickupDate_idx" ON "Order" ("createdById","pickupDate");
CREATE INDEX "Order_pickupDate_idx" ON "Order" ("pickupDate");
ALTER TABLE "UploadSession" ADD COLUMN "ownerId" TEXT, ADD COLUMN "closedAt" TIMESTAMP(3);
UPDATE "UploadSession" SET "closedAt"=CURRENT_TIMESTAMP WHERE "orderId" IS NOT NULL;
CREATE TABLE "AuthSession" (
  id TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  scope TEXT NOT NULL,
  "passwordVersion" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "parentId" TEXT REFERENCES "AuthSession"(id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "AuthSession_userId_idx" ON "AuthSession" ("userId");
CREATE INDEX "AuthSession_parentId_idx" ON "AuthSession" ("parentId");
CREATE INDEX "AuthSession_expiresAt_idx" ON "AuthSession" ("expiresAt");
COMMIT;
