import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import pg from "pg";

const { Pool } = pg;

// Loads the repository migration verbatim into a guarded disposable PostgreSQL database.
const sourceDatabaseUrl = process.env.SMH_TEST_DATABASE_URL;
const TEST_DATABASE = "smh_owner_authority_test";
const enabled = Boolean(sourceDatabaseUrl) && process.env.CI === "true";

if (enabled) {
  let target;
  try {
    target = new URL(sourceDatabaseUrl);
  } catch {
    throw new Error("Refusing destructive owner-authority test: invalid SMH_TEST_DATABASE_URL");
  }
  const allowedHosts = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
  if (
    !allowedHosts.has(target.hostname) ||
    target.pathname !== "/shwe_mong_hsat_test" ||
    (target.port !== "" && target.port !== "5432")
  ) {
    throw new Error(
      "Refusing destructive owner-authority test: expected localhost PostgreSQL database /shwe_mong_hsat_test on port 5432",
    );
  }
}

const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const APPOINT_TARGET_ID = "22222222-2222-4222-8222-222222222222";
const REVOKE_TARGET_ID = "33333333-3333-4333-8333-333333333333";

describe.skipIf(!enabled)("App Owner authority PostgreSQL security reproduction", () => {
  let adminPool;
  let adminLockClient;
  let testPool;
  let runtimePool;

  async function callAsRuntime(sql, args) {
    const client = await runtimePool.connect();
    try {
      await client.query("BEGIN");
      // The caller chooses this GUC itself; no Function-verified JWT is involved.
      await client.query(
        "SELECT set_config('request.jwt.claims', $1::text, true)",
        [JSON.stringify({ sub: OWNER_ID })],
      );
      const result = await client.query(sql, args);
      await client.query("COMMIT");
      return result.rows[0];
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: sourceDatabaseUrl, max: 2 });
    adminLockClient = await adminPool.connect();
    await adminLockClient.query("SELECT pg_advisory_lock(824731905173::bigint)");
    await adminPool.query(`DROP DATABASE IF EXISTS ${TEST_DATABASE} WITH (FORCE)`);
    await adminPool.query(`CREATE DATABASE ${TEST_DATABASE}`);

    const testUrl = new URL(sourceDatabaseUrl);
    testUrl.pathname = `/${TEST_DATABASE}`;
    testPool = new Pool({ connectionString: testUrl.toString(), max: 4 });

    await testPool.query(`
      DO $roles$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'shwe_mong_hsat_app') THEN
          CREATE ROLE shwe_mong_hsat_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smh_admin_authority_owner') THEN
          CREATE ROLE smh_admin_authority_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smh_api_runtime') THEN
          CREATE ROLE smh_api_runtime LOGIN PASSWORD 'test-only-runtime' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
        END IF;
      END;
      $roles$;

      CREATE SCHEMA neon_auth;
      CREATE SCHEMA private;
      CREATE TABLE public.schema_migrations (version integer PRIMARY KEY, name text NOT NULL);
      CREATE TABLE neon_auth."user" (
        id uuid PRIMARY KEY,
        name text,
        email text UNIQUE,
        "emailVerified" boolean NOT NULL DEFAULT false
      );
      CREATE TABLE public.profiles (
        user_id uuid PRIMARY KEY REFERENCES neon_auth."user"(id) ON DELETE RESTRICT,
        display_name text NOT NULL DEFAULT '',
        phone text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE public.user_roles (
        user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE RESTRICT,
        role text NOT NULL,
        granted_by uuid REFERENCES public.profiles(user_id) ON DELETE RESTRICT,
        granted_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT user_roles_one_role_per_user UNIQUE (user_id)
      );

      GRANT CONNECT ON DATABASE ${TEST_DATABASE} TO smh_api_runtime;
      GRANT USAGE ON SCHEMA public, neon_auth, private TO smh_api_runtime, shwe_mong_hsat_app;
    `);
    await testPool.query(
      `INSERT INTO neon_auth."user"(id, name, email, "emailVerified")
       VALUES ($1::uuid, 'Designated Owner', 'sangfa727@gmail.com', true)`,
      [OWNER_ID],
    );

    const migration = await readFile(
      new URL("../../db/migrations/0012_app_owner_authority.sql", import.meta.url),
      "utf8",
    );
    await testPool.query(migration);

    // Migration 0013 adds the least-privilege SELECT(user_id) grant required
    // by the 0012 SECURITY DEFINER routines' INSERT ... ON CONFLICT paths.
    const followupMigration = await readFile(
      new URL("../../db/migrations/0013_primary_owner_self_registration.sql", import.meta.url),
      "utf8",
    );
    await testPool.query(followupMigration);

    const runtimeUrl = new URL(testUrl);
    runtimeUrl.username = "smh_api_runtime";
    runtimeUrl.password = "test-only-runtime";
    runtimePool = new Pool({ connectionString: runtimeUrl.toString(), max: 4 });
  }, 20_000);

  afterAll(async () => {
    await runtimePool?.end();
    await testPool?.end();
    await adminPool?.query(`DROP DATABASE IF EXISTS ${TEST_DATABASE} WITH (FORCE)`).catch(() => {});
    if (adminLockClient) {
      await adminLockClient.query("SELECT pg_advisory_unlock(824731905173::bigint)").catch(() => {});
      adminLockClient.release();
    }
    await adminPool?.end();
  }, 20_000);

  it("proves a forged Runtime GUC can appoint an admin through the exact migration function", async () => {
    const grants = await testPool.query(`
      SELECT
        has_function_privilege('smh_api_runtime', 'private.appoint_admin(uuid,text)', 'EXECUTE') AS can_appoint,
        has_table_privilege('smh_api_runtime', 'public.user_roles', 'INSERT') AS can_insert_roles,
        has_table_privilege('smh_api_runtime', 'public.app_owner_authorities', 'INSERT') AS can_insert_authority
    `);
    expect(grants.rows[0]).toEqual({
      can_appoint: true,
      can_insert_roles: false,
      can_insert_authority: false,
    });

    await testPool.query(
      `INSERT INTO neon_auth."user"(id, name, email, "emailVerified")
       VALUES ($1::uuid, 'Target Admin', 'appoint-target@example.com', true)`,
      [APPOINT_TARGET_ID],
    );

    const result = await callAsRuntime(
      "SELECT private.appoint_admin($1::uuid, $2::text) AS result",
      [OWNER_ID, "appoint-target@example.com"],
    );
    expect(result.result.status).toBe("created");

    const state = await testPool.query(`
      SELECT
        (SELECT count(*)::integer FROM public.user_roles WHERE user_id = $1::uuid AND role = 'admin' AND granted_by = $2::uuid) AS admin_roles,
        (SELECT count(*)::integer FROM public.admin_authority_audit WHERE actor_user_id = $2::uuid AND target_user_id = $1::uuid AND action = 'admin_appointed') AS forged_actor_audits
    `, [APPOINT_TARGET_ID, OWNER_ID]);
    expect(state.rows[0]).toEqual({ admin_roles: 1, forged_actor_audits: 1 });
  });

  it("proves a forged Runtime GUC can revoke an admin through the exact migration function", async () => {
    await testPool.query(
      `INSERT INTO neon_auth."user"(id, name, email, "emailVerified")
       VALUES ($1::uuid, 'Target Admin', 'revoke-target@example.com', true)`,
      [REVOKE_TARGET_ID],
    );
    await testPool.query(
      `INSERT INTO public.profiles(user_id, display_name) VALUES ($1::uuid, 'Target Admin')`,
      [REVOKE_TARGET_ID],
    );
    await testPool.query(
      `INSERT INTO public.user_roles(user_id, role, granted_by)
       VALUES ($1::uuid, 'admin', $2::uuid)`,
      [REVOKE_TARGET_ID, OWNER_ID],
    );

    const result = await callAsRuntime(
      "SELECT private.revoke_admin($1::uuid, $2::uuid) AS result",
      [OWNER_ID, REVOKE_TARGET_ID],
    );
    expect(result.result).toBe("revoked");

    const state = await testPool.query(`
      SELECT
        (SELECT count(*)::integer FROM public.user_roles WHERE user_id = $1::uuid) AS remaining_roles,
        (SELECT count(*)::integer FROM public.admin_authority_audit WHERE actor_user_id = $2::uuid AND target_user_id = $1::uuid AND action = 'admin_revoked') AS forged_actor_audits
    `, [REVOKE_TARGET_ID, OWNER_ID]);
    expect(state.rows[0]).toEqual({ remaining_roles: 0, forged_actor_audits: 1 });
  });
});
