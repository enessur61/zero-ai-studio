-- One-time developer data, exclusively for the empty, separate ZERO preview.
-- The operator pins all three Neon settings in THIS transaction. No credential,
-- login, membership, GRANT or change to a pre-existing object is performed.
DO $bootstrap$
BEGIN
  IF current_database() <> 'zero_preview' OR current_user <> 'zero_preview_owner' OR
     session_user <> current_user OR NOT EXISTS (
       SELECT FROM pg_catalog.pg_database WHERE datname=current_database() AND datdba=current_user::regrole
     ) OR EXISTS (
       SELECT FROM pg_catalog.pg_database WHERE datallowconn AND datname NOT IN ('postgres','template1','zero_preview')
     ) OR NOT EXISTS (
       SELECT FROM pg_catalog.pg_roles WHERE rolname=current_user AND NOT rolsuper
     ) THEN
    RAISE EXCEPTION 'Wrong database or owner for the isolated draft preview';
  END IF;
  IF EXISTS (
    SELECT FROM (VALUES ('project_id'),('branch_id'),('endpoint_id')) AS pins(key)
    WHERE nullif(current_setting('zero.draft_' || key,true),'') IS NULL OR
      current_setting('neon.' || key,true) IS DISTINCT FROM current_setting('zero.draft_' || key,true)
  ) THEN
    RAISE EXCEPTION 'Unconfirmed Neon destination';
  END IF;
  IF to_regnamespace('zero_director') IS NOT NULL OR to_regrole('zero_iphone_drafts') IS NOT NULL OR
     to_regclass('zero_restore_probe.fixture') IS NULL OR EXISTS (
       SELECT FROM pg_catalog.pg_namespace WHERE nspname !~ '^pg_' AND nspname NOT IN
       ('public','information_schema','neon','neon_stat','zero_restore_probe')
     ) OR EXISTS (SELECT FROM pg_catalog.pg_class WHERE relnamespace='public'::regnamespace) OR
     EXISTS (SELECT FROM pg_catalog.pg_default_acl d, LATERAL aclexplode(d.defaclacl) a
       WHERE d.defaclrole=current_user::regrole AND a.grantee<>d.defaclrole) THEN
    RAISE EXCEPTION 'Unexpected objects, privileges or existing draft area';
  END IF;

  CREATE SCHEMA zero_director AUTHORIZATION zero_preview_owner;
  CREATE TABLE zero_director.draft_shelf (
    shelf text PRIMARY KEY CHECK(shelf IN ('example','iphone')),
    revision bigint NOT NULL CHECK (revision BETWEEN 0 AND 9007199254740990),
    entries jsonb NOT NULL CHECK (jsonb_typeof(entries)='array' AND
      jsonb_array_length(entries)<=12 AND octet_length(entries::text)<=2400000 AND
      (revision>0 OR entries='[]'::jsonb))
  );
  ALTER TABLE zero_director.draft_shelf ENABLE ROW LEVEL SECURITY;
  ALTER TABLE zero_director.draft_shelf FORCE ROW LEVEL SECURITY;
  CREATE POLICY editor ON zero_director.draft_shelf TO zero_preview_owner
    USING (session_user='zero_preview_owner' AND current_user=session_user)
    WITH CHECK (session_user='zero_preview_owner' AND current_user=session_user);
  IF EXISTS (
    SELECT FROM pg_catalog.pg_namespace n, LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
    WHERE n.nspname='zero_director' AND a.grantee<>n.nspowner
  ) OR EXISTS (
    SELECT FROM pg_catalog.pg_class c, LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
    WHERE c.oid='zero_director.draft_shelf'::regclass AND a.grantee<>c.relowner
  ) THEN
    RAISE EXCEPTION 'The draft area must be owner-only';
  END IF;
  INSERT INTO zero_director.draft_shelf (shelf,revision,entries) VALUES ('iphone',0,'[]'),('example',0,'[]');
END
$bootstrap$;
