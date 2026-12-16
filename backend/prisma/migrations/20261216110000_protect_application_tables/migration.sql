-- This app uses Prisma as the table owner. No browser role needs direct database access.
-- On a legacy installation this file also runs before the first migration is recorded.
BEGIN;
SET LOCAL lock_timeout = '8s';
DO $protect$
DECLARE
  app_tables text[] := ARRAY[
    'Order', 'OrderCake', 'OrderCounter', 'Photo', 'UploadSession', 'UploadPhoto',
    'User', 'GlobalConfig', 'Inventory', 'InventoryCategory', 'InventoryEntry',
    'InventoryProduct', 'Location', 'AuthSession', 'CozonacOrder', 'CozonacCounter',
    'CozonacBalance', 'CozonacMovement', 'CozonacDispatch', '_prisma_migrations'
  ];
  site_schema text := current_schema();
  api_roles text[];
  api_role text;
  relation record;
BEGIN
  SELECT array_agg(rolname::text) INTO api_roles
    FROM pg_roles WHERE rolname IN ('anon', 'authenticated');
  IF api_roles IS NULL THEN RETURN; END IF;

  -- Default grants apply to everything created by this owner. Refuse shared schemas.
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = site_schema AND NOT (tablename = ANY(app_tables))) THEN
    RAISE EXCEPTION 'Unexpected tables in %. Review API grants manually.', site_schema;
  END IF;
  FOREACH api_role IN ARRAY api_roles LOOP
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL ON TABLES FROM %I', site_schema, api_role);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL ON SEQUENCES FROM %I', site_schema, api_role);
  END LOOP;
  FOR relation IN SELECT tablename AS name, tableowner AS owner FROM pg_tables
      WHERE schemaname = site_schema AND tablename = ANY(app_tables) LOOP
    IF relation.owner <> current_user THEN
      RAISE EXCEPTION 'Unexpected table owner for %.%', site_schema, relation.name;
    END IF;
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', site_schema, relation.name);
    EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM PUBLIC', site_schema, relation.name);
    FOREACH api_role IN ARRAY api_roles LOOP
      EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM %I', site_schema, relation.name, api_role);
      IF has_table_privilege(api_role, format('%I.%I', site_schema, relation.name),
          'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR
         has_any_column_privilege(api_role, format('%I.%I', site_schema, relation.name), 'SELECT,INSERT,UPDATE,REFERENCES') THEN
        RAISE EXCEPTION 'Unexpected inherited or column grants on %.%', site_schema, relation.name;
      END IF;
    END LOOP;
  END LOOP;
END
$protect$;
COMMIT;
