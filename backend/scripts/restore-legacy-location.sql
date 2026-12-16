-- Maintenance only. Restore the legacy projection before starting the rollback build.
-- Keep all new tables, photos, order metadata and migration records.
BEGIN;
SET LOCAL lock_timeout = '8s';
ALTER TABLE public."User" ADD COLUMN IF NOT EXISTS "isDeliveryLocation" BOOLEAN NOT NULL DEFAULT false;
DO $$
BEGIN
  IF to_regclass('public."Location"') IS NOT NULL AND EXISTS (
    SELECT FROM information_schema.columns WHERE table_schema='public' AND table_name='User' AND column_name='locationId'
  ) THEN
    UPDATE public."User" AS u SET "isDeliveryLocation" = l."isDeliveryLocation" AND u.role <> 'ADMIN'
    FROM public."Location" AS l
    WHERE l.id = u."locationId" AND u."isDeliveryLocation" IS DISTINCT FROM (l."isDeliveryLocation" AND u.role <> 'ADMIN');
  END IF;
END $$;
COMMIT;
