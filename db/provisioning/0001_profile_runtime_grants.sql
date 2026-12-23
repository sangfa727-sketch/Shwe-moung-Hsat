-- Separate privileged provisioning step; NOT an application migration.
-- Development-only rehearsal artifact. No credentials are created or stored.
-- Current API scope: GET /v1/me and PATCH /v1/me only.

DO $preflight$
DECLARE
  runtime_role record;
BEGIN
  SELECT rolcanlogin, rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls
    INTO runtime_role
  FROM pg_catalog.pg_roles
  WHERE rolname = 'smh_api_runtime';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Required role smh_api_runtime does not exist; provision its login/secret separately';
  END IF;

  IF NOT runtime_role.rolcanlogin OR runtime_role.rolsuper
     OR runtime_role.rolcreaterole OR runtime_role.rolcreatedb
     OR runtime_role.rolreplication OR runtime_role.rolbypassrls THEN
    RAISE EXCEPTION 'smh_api_runtime has unsafe role attributes';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_auth_members m
    JOIN pg_catalog.pg_roles member_role ON member_role.oid = m.member
    WHERE member_role.rolname = 'smh_api_runtime'
  ) THEN
    RAISE EXCEPTION 'smh_api_runtime has inherited role memberships; review before provisioning';
  END IF;
END;
$preflight$;

GRANT USAGE ON SCHEMA public TO smh_api_runtime;

-- Reconcile existing profile/role ACLs before granting the exact API contract.
-- Table-level grants otherwise override the intended column-level boundary.
REVOKE ALL PRIVILEGES ON TABLE public.profiles, public.user_roles FROM smh_api_runtime;

DO $column_acl_reconcile$
DECLARE
  target record;
  column_list text;
BEGIN
  FOR target IN
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name IN ('profiles', 'user_roles')
      AND table_type = 'BASE TABLE'
  LOOP
    SELECT string_agg(format('%I', column_name), ', ' ORDER BY ordinal_position)
      INTO column_list
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = target.table_name;

    IF column_list IS NOT NULL THEN
      EXECUTE format(
        'REVOKE ALL (%s) ON TABLE public.%I FROM smh_api_runtime',
        column_list,
        target.table_name
      );
    END IF;
  END LOOP;
END;
$column_acl_reconcile$;

-- Profile GET bootstrap: INSERT/ON CONFLICT/RETURNING.
GRANT SELECT (user_id, display_name, phone)
  ON TABLE public.profiles TO smh_api_runtime;
GRANT INSERT (user_id, display_name)
  ON TABLE public.profiles TO smh_api_runtime;
GRANT UPDATE (display_name, phone, updated_at)
  ON TABLE public.profiles TO smh_api_runtime;

-- Profile GET returns only the caller's application role list.
GRANT SELECT (user_id, role)
  ON TABLE public.user_roles TO smh_api_runtime;

-- No role-request endpoint exists in the audited Function source.
REVOKE ALL PRIVILEGES ON TABLE public.role_requests FROM smh_api_runtime;

-- Operational data remains inaccessible to the profile-only API.
REVOKE ALL PRIVILEGES ON TABLE
  public.wards, public.shop_categories, public.shops, public.shop_menu_categories,
  public.menu_items, public.riders, public.app_settings, public.orders,
  public.order_items, public.order_status_events, public.order_rider_notes,
  public.customer_addresses, public.customer_favourite_shops, public.settlement_marks
FROM smh_api_runtime;

REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM smh_api_runtime;

-- Migration 0004 removes PUBLIC EXECUTE; grant the one required caller.
GRANT EXECUTE ON FUNCTION public.ensure_customer_role(uuid) TO smh_api_runtime;
