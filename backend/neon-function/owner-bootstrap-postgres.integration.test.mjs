import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import pg from "pg";

const { Pool } = pg;
const sourceDatabaseUrl = process.env.SMH_TEST_DATABASE_URL;
const TEST_DATABASE = "smh_owner_bootstrap_test";
const enabled = Boolean(sourceDatabaseUrl) && process.env.CI === "true";

// This test drops and recreates a dedicated database. Fail closed before any
// connection or destructive SQL unless the source is the CI-local PostgreSQL
// service database. The test database itself is created separately below.
if (enabled) {
  let target;
  try {
    target = new URL(sourceDatabaseUrl);
  } catch {
    throw new Error("Refusing destructive owner-bootstrap test: invalid SMH_TEST_DATABASE_URL");
  }
  const allowedHosts = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
  if (
    !allowedHosts.has(target.hostname) ||
    target.pathname !== "/shwe_mong_hsat_test" ||
    (target.port !== "" && target.port !== "5432")
  ) {
    throw new Error(
      "Refusing destructive owner-bootstrap test: expected localhost PostgreSQL database /shwe_mong_hsat_test on port 5432",
    );
  }
}
const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "22222222-2222-4222-8222-222222222222";
const NULL_EMAIL_ID = "33333333-3333-4333-8333-333333333333";

describe.skipIf(!enabled)("Primary App Owner bootstrap PostgreSQL integration", () => {
  let adminPool;
  let adminLockClient;
  let testPool;
  let runtimePool;

  async function callBootstrap(actorId, jwtSubject = actorId, name = "Verified Owner") {
    const client = await runtimePool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT set_config('request.jwt.claims', $1::text, true)",
        [JSON.stringify({ sub: jwtSubject })],
      );
      const result = await client.query(
        "SELECT private.bootstrap_primary_owner($1::uuid, $2::text, $3::text) AS result",
        [actorId, name, "09123456789"],
      );
      await client.query("COMMIT");
      return result.rows[0].result.status;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: sourceDatabaseUrl, max: 3 });
    adminLockClient = await adminPool.connect();
    await adminLockClient.query("SELECT pg_advisory_lock(824731905173::bigint)");
    await adminPool.query(`DROP DATABASE IF EXISTS ${TEST_DATABASE} WITH (FORCE)`);
    await adminPool.query(`
      DROP ROLE IF EXISTS shwe_mong_hsat_app;
      DROP ROLE IF EXISTS smh_admin_authority_owner;
      DROP ROLE IF EXISTS smh_api_runtime;
    `);
    await adminPool.query(`CREATE DATABASE ${TEST_DATABASE}`);

    const testUrl = new URL(sourceDatabaseUrl);
    testUrl.pathname = `/${TEST_DATABASE}`;
    testPool = new Pool({ connectionString: testUrl.toString(), max: 5 });

    await testPool.query(`
      CREATE ROLE shwe_mong_hsat_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
      CREATE ROLE smh_admin_authority_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
      CREATE ROLE smh_api_runtime LOGIN PASSWORD 'test-only-runtime' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
      GRANT smh_admin_authority_owner TO shwe_mong_hsat_app;

      CREATE SCHEMA neon_auth;
      CREATE SCHEMA private;

      CREATE TABLE public.schema_migrations (
        version integer PRIMARY KEY,
        name text NOT NULL
      );
      INSERT INTO public.schema_migrations(version, name)
      VALUES (12, 'app_owner_authority');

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

      CREATE TABLE public.app_owner_authorities (
        user_id uuid PRIMARY KEY REFERENCES public.profiles(user_id) ON DELETE RESTRICT,
        granted_at timestamptz NOT NULL DEFAULT now(),
        authority_key text NOT NULL DEFAULT 'primary_owner'
          CHECK (authority_key = 'primary_owner')
      );
      CREATE UNIQUE INDEX app_owner_singleton_idx
        ON public.app_owner_authorities(authority_key);

      CREATE TABLE public.admin_authority_audit (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        actor_user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE RESTRICT,
        target_user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE RESTRICT,
        action text NOT NULL CHECK (action IN ('admin_appointed', 'admin_revoked')),
        occurred_at timestamptz NOT NULL DEFAULT now(),
        details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object')
      );

      GRANT CONNECT ON DATABASE ${TEST_DATABASE} TO smh_api_runtime;
      GRANT USAGE ON SCHEMA public, neon_auth, private TO smh_api_runtime, smh_admin_authority_owner;
      GRANT SELECT (id, name, email) ON neon_auth."user" TO smh_api_runtime, smh_admin_authority_owner;
      GRANT SELECT (user_id, role) ON public.user_roles TO smh_admin_authority_owner;
      GRANT SELECT (user_id, display_name) ON public.profiles TO smh_api_runtime;
      GRANT SELECT (user_id) ON public.profiles TO smh_admin_authority_owner;
      GRANT SELECT (user_id, granted_at, authority_key)
        ON public.app_owner_authorities TO smh_api_runtime, smh_admin_authority_owner;
      GRANT SELECT (id, actor_user_id, target_user_id, action, occurred_at, details)
        ON public.admin_authority_audit TO smh_api_runtime;
      GRANT INSERT (user_id, display_name) ON public.profiles TO smh_admin_authority_owner;
      GRANT INSERT (user_id, role, granted_by), DELETE
        ON public.user_roles TO smh_admin_authority_owner;
      GRANT INSERT (actor_user_id, target_user_id, action, details)
        ON public.admin_authority_audit TO smh_admin_authority_owner;
      GRANT USAGE, SELECT ON SEQUENCE public.admin_authority_audit_id_seq
        TO smh_admin_authority_owner;
    `);

    const migration = await readFile(
      new URL("../../db/migrations/0013_primary_owner_self_registration.sql", import.meta.url),
      "utf8",
    );
    await testPool.query(migration);

    const runtimeUrl = new URL(testUrl);
    runtimeUrl.username = "smh_api_runtime";
    runtimeUrl.password = "test-only-runtime";
    runtimePool = new Pool({ connectionString: runtimeUrl.toString(), max: 5 });
  }, 20_000);

  afterAll(async () => {
    // GitHub Actions destroys this isolated PostgreSQL service container after the job.
    // Close pools cleanly; do not FORCE-drop a database while pg clients are shutting down.
    await runtimePool?.end();
    await testPool?.end();
    if (adminLockClient) {
      await adminLockClient.query("SELECT pg_advisory_unlock(824731905173::bigint)").catch(() => {});
      adminLockClient.release();
    }
    await adminPool?.end();
  }, 20_000);

  it("applies the migration, rejects unverified/wrong actors, and atomically claims one Owner under concurrency", async () => {
    const permissions = await testPool.query(`
      SELECT
        has_function_privilege('smh_api_runtime', 'private.bootstrap_primary_owner(uuid,text,text)', 'EXECUTE') AS can_call_bootstrap,
        has_table_privilege('smh_api_runtime', 'public.user_roles', 'INSERT') AS can_insert_roles,
        has_table_privilege('smh_api_runtime', 'public.app_owner_authorities', 'INSERT') AS can_insert_owner_authority
    `);
    expect(permissions.rows[0]).toEqual({
      can_call_bootstrap: true,
      can_insert_roles: false,
      can_insert_owner_authority: false,
    });

    await testPool.query(
      `INSERT INTO neon_auth."user"(id, name, email, "emailVerified")
       VALUES ($1::uuid, 'Owner', 'sangfa727@gmail.com', false),
              ($2::uuid, 'Other', 'other@example.com', true)`,
      [OWNER_ID, OTHER_ID],
    );

    await expect(callBootstrap(OWNER_ID, OTHER_ID)).rejects.toMatchObject({ code: "42501" });
    await expect(callBootstrap(OTHER_ID)).resolves.toBe("wrong_identity");
    await testPool.query(
      `INSERT INTO neon_auth."user"(id, name, email, "emailVerified")
       VALUES ($1::uuid, 'Missing Email', NULL, true)`,
      [NULL_EMAIL_ID],
    );
    await expect(callBootstrap(NULL_EMAIL_ID)).resolves.toBe("wrong_identity");
    await expect(callBootstrap(OWNER_ID)).resolves.toBe("email_not_verified");

    await testPool.query(
      `UPDATE neon_auth."user" SET "emailVerified" = true WHERE id = $1::uuid`,
      [OWNER_ID],
    );
    const concurrentResults = await Promise.all([
      callBootstrap(OWNER_ID),
      callBootstrap(OWNER_ID),
    ]);
    expect(concurrentResults.sort()).toEqual(["already_owner", "created"]);

    const provisioned = await testPool.query(`
      SELECT
        (SELECT count(*)::integer FROM public.profiles WHERE user_id = $1::uuid) AS profiles,
        (SELECT count(*)::integer FROM public.user_roles WHERE user_id = $1::uuid AND role = 'admin') AS admin_roles,
        (SELECT count(*)::integer FROM public.app_owner_authorities WHERE user_id = $1::uuid AND authority_key = 'primary_owner') AS owner_authorities,
        (SELECT count(*)::integer FROM public.admin_authority_audit WHERE actor_user_id = $1::uuid AND action = 'owner_bootstrapped') AS audit_events
    `, [OWNER_ID]);
    expect(provisioned.rows[0]).toEqual({
      profiles: 1,
      admin_roles: 1,
      owner_authorities: 1,
      audit_events: 1,
    });
    await expect(callBootstrap(OWNER_ID)).resolves.toBe("already_owner");
    await expect(callBootstrap(OTHER_ID)).resolves.toBe("owner_already_claimed");

    await expect(runtimePool.query(
      "INSERT INTO public.app_owner_authorities(user_id) VALUES ($1::uuid)",
      [OWNER_ID],
    )).rejects.toMatchObject({ code: "42501" });
    await expect(runtimePool.query(
      "INSERT INTO public.user_roles(user_id, role) VALUES ($1::uuid, 'admin')",
      [OWNER_ID],
    )).rejects.toMatchObject({ code: "42501" });
  });

  it("reproduces the known forged-GUC Owner bootstrap boundary (security finding)", async () => {
    // This is an explicit vulnerability-reproduction test, not an accepted
    // authorization behavior. It runs only in the guarded disposable database.
    await testPool.query(`
      DELETE FROM public.admin_authority_audit;
      DELETE FROM public.app_owner_authorities;
      DELETE FROM public.user_roles;
      DELETE FROM public.profiles;
      DELETE FROM neon_auth."user";
    `);
    await testPool.query(
      `INSERT INTO neon_auth."user"(id, name, email, "emailVerified")
       VALUES ($1::uuid, 'Designated Owner', 'sangfa727@gmail.com', true)`,
      [OWNER_ID],
    );

    // Simulate an arbitrary-SQL caller already executing as smh_api_runtime:
    // it chooses the Owner subject itself rather than receiving a verified JWT.
    await expect(callBootstrap(OWNER_ID, OWNER_ID, "Forged Runtime Caller")).resolves.toBe("created");

    const state = await testPool.query(`
      SELECT
        (SELECT count(*)::integer FROM public.app_owner_authorities WHERE user_id = $1::uuid) AS owner_authorities,
        (SELECT count(*)::integer FROM public.user_roles WHERE user_id = $1::uuid AND role = 'admin') AS admin_roles,
        (SELECT count(*)::integer FROM public.admin_authority_audit WHERE actor_user_id = $1::uuid AND action = 'owner_bootstrapped') AS forged_actor_audits
    `, [OWNER_ID]);
    expect(state.rows[0]).toEqual({
      owner_authorities: 1,
      admin_roles: 1,
      forged_actor_audits: 1,
    });
  });

  it("refuses to promote an account that already has a different app role", async () => {
    await testPool.query(`
      DELETE FROM public.admin_authority_audit;
      DELETE FROM public.app_owner_authorities;
      DELETE FROM public.user_roles;
      DELETE FROM public.profiles;
      DELETE FROM neon_auth."user";
    `);
    await testPool.query(
      `INSERT INTO neon_auth."user"(id, name, email, "emailVerified")
       VALUES ($1::uuid, 'Owner', 'sangfa727@gmail.com', true)`,
      [OWNER_ID],
    );
    await testPool.query(
      `INSERT INTO public.profiles(user_id, display_name) VALUES ($1::uuid, 'Owner')`,
      [OWNER_ID],
    );
    await testPool.query(
      `INSERT INTO public.user_roles(user_id, role) VALUES ($1::uuid, 'customer')`,
      [OWNER_ID],
    );

    await expect(callBootstrap(OWNER_ID)).resolves.toBe("role_conflict");
    const state = await testPool.query(
      `SELECT role FROM public.user_roles WHERE user_id = $1::uuid`,
      [OWNER_ID],
    );
    expect(state.rows[0].role).toBe("customer");
    const authority = await testPool.query("SELECT count(*)::integer AS count FROM public.app_owner_authorities");
    expect(authority.rows[0].count).toBe(0);
  });
});
