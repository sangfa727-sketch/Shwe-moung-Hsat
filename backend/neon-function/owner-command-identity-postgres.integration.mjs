import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFile } from "node:fs/promises";
import pg from "pg";

const { Pool } = pg;
const sourceDatabaseUrl = process.env.SMH_TEST_DATABASE_URL;
const enabled = process.env.CI === "true" && Boolean(sourceDatabaseUrl);
const TEST_DATABASE = "smh_owner_command_test";
const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const ADMIN_ID = "22222222-2222-4222-8222-222222222222";
const OWNER_PASSWORD = "test-only-owner-command-password";

if (enabled) {
  let target;
  try { target = new URL(sourceDatabaseUrl); }
  catch { throw new Error("Refusing destructive owner-command test: invalid SMH_TEST_DATABASE_URL"); }
  if (!new Set(["localhost", "127.0.0.1", "::1", "[::1]"]).has(target.hostname)
    || target.pathname !== "/shwe_mong_hsat_test"
    || (target.port !== "" && target.port !== "5432")) {
    throw new Error("Refusing destructive owner-command test: expected CI-local /shwe_mong_hsat_test");
  }
}

let adminPool;
let lockClient;
let testPool;
let runtimePool;
let ownerCommandPool;

test("Owner command identity isolates privileged routines from general Runtime", { skip: !enabled, timeout: 30000 }, async (t) => {
  adminPool = new Pool({ connectionString: sourceDatabaseUrl, max: 2 });
  lockClient = await adminPool.connect();
  await lockClient.query("SELECT pg_advisory_lock(824731905173)");
  await lockClient.query("DROP DATABASE IF EXISTS smh_owner_command_test WITH (FORCE)");
  await lockClient.query("DROP ROLE IF EXISTS smh_owner_command");
  await lockClient.query("DROP ROLE IF EXISTS shwe_mong_hsat_app");
  await lockClient.query("DROP ROLE IF EXISTS smh_admin_authority_owner");
  await lockClient.query("DROP ROLE IF EXISTS smh_api_runtime");
  await lockClient.query("CREATE DATABASE smh_owner_command_test");

  const testUrl = new URL(sourceDatabaseUrl);
  testUrl.pathname = `/${TEST_DATABASE}`;
  testPool = new Pool({ connectionString: testUrl.toString(), max: 4 });

  await testPool.query("CREATE ROLE shwe_mong_hsat_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT");
  await testPool.query("CREATE ROLE smh_customer_bootstrap_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT");
  await testPool.query("CREATE ROLE smh_api_runtime LOGIN PASSWORD 'test-only-runtime' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT");
  await testPool.query("CREATE SCHEMA neon_auth");
  await testPool.query("CREATE SCHEMA private");
  await testPool.query("CREATE TABLE public.schema_migrations(version integer PRIMARY KEY, name text NOT NULL)");
  await testPool.query("INSERT INTO public.schema_migrations(version,name) VALUES (15,'migration_status_read_function')");
  await testPool.query('CREATE TABLE neon_auth."user"(id uuid PRIMARY KEY, name text, email text UNIQUE, "emailVerified" boolean NOT NULL DEFAULT false)');
  await testPool.query("CREATE TABLE public.profiles(user_id uuid PRIMARY KEY REFERENCES neon_auth.\"user\"(id) ON DELETE RESTRICT, display_name text NOT NULL DEFAULT '', phone text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())");
  await testPool.query("CREATE TABLE public.user_roles(user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE RESTRICT, role text NOT NULL, granted_by uuid REFERENCES public.profiles(user_id) ON DELETE RESTRICT, granted_at timestamptz NOT NULL DEFAULT now(), CONSTRAINT user_roles_one_role_per_user UNIQUE(user_id))");
  await testPool.query('INSERT INTO neon_auth."user"(id,name,email,"emailVerified") VALUES ($1,\'Primary Owner\',\'sangfa727@gmail.com\',true), ($2,\'New Admin\',\'new-admin@example.com\',true)', [OWNER_ID, ADMIN_ID]);

  const migration12 = await readFile(new URL("../../db/migrations/0012_app_owner_authority.sql", import.meta.url), "utf8");
  const migration13 = await readFile(new URL("../../db/migrations/0013_primary_owner_self_registration.sql", import.meta.url), "utf8");
  const migration16 = await readFile(new URL("../../db/migrations/0016_owner_command_identity.sql", import.meta.url), "utf8");
  await testPool.query(migration12);
  await testPool.query(migration13);
  await testPool.query(migration16);
  await testPool.query("ALTER ROLE smh_owner_command PASSWORD 'test-only-owner-command-password'");

  const runtimeUrl = new URL(testUrl);
  runtimeUrl.username = "smh_api_runtime";
  runtimeUrl.password = "test-only-runtime";
  runtimePool = new Pool({ connectionString: runtimeUrl.toString(), max: 2 });
  const commandUrl = new URL(testUrl);
  commandUrl.username = "smh_owner_command";
  commandUrl.password = OWNER_PASSWORD;
  ownerCommandPool = new Pool({ connectionString: commandUrl.toString(), max: 2 });

  await t.test("General Runtime cannot execute any Owner mutation/bootstrap routine, even with forged GUC", async () => {
    const privileges = await runtimePool.query(`
      SELECT
        (SELECT has_function_privilege(current_user,p.oid,'EXECUTE')
           FROM pg_catalog.pg_proc p
           JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
          WHERE n.nspname='private' AND p.proname='appoint_admin'
            AND pg_catalog.oidvectortypes(p.proargtypes)='uuid, text') AS appoint,
        (SELECT has_function_privilege(current_user,p.oid,'EXECUTE')
           FROM pg_catalog.pg_proc p
           JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
          WHERE n.nspname='private' AND p.proname='revoke_admin'
            AND pg_catalog.oidvectortypes(p.proargtypes)='uuid, uuid') AS revoke,
        (SELECT has_function_privilege(current_user,p.oid,'EXECUTE')
           FROM pg_catalog.pg_proc p
           JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
          WHERE n.nspname='private' AND p.proname='bootstrap_primary_owner'
            AND pg_catalog.oidvectortypes(p.proargtypes)='uuid, text, text') AS bootstrap
    `);
    assert.deepEqual(privileges.rows[0], { appoint: false, revoke: false, bootstrap: false });
    await runtimePool.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({sub:OWNER_ID})]);
    await assert.rejects(runtimePool.query("SELECT private.appoint_admin($1::uuid,$2::text)",[OWNER_ID,"new-admin@example.com"]), { code:"42501" });
    await assert.rejects(runtimePool.query("SELECT private.revoke_admin($1::uuid,$2::uuid)",[OWNER_ID,ADMIN_ID]), { code:"42501" });
    await assert.rejects(runtimePool.query("SELECT private.bootstrap_primary_owner($1::uuid,$2::text,NULL)",[OWNER_ID,"Owner"]), { code:"42501" });
  });

  await t.test("Owner command identity can invoke only allowlisted routines and cannot write protected tables", async () => {
    const who = await ownerCommandPool.query(`
      SELECT current_user,session_user,
        has_function_privilege(current_user,'private.appoint_admin(uuid,text)','EXECUTE') AS appoint,
        has_function_privilege(current_user,'private.revoke_admin(uuid,uuid)','EXECUTE') AS revoke,
        has_function_privilege(current_user,'private.bootstrap_primary_owner(uuid,text,text)','EXECUTE') AS bootstrap,
        NOT EXISTS (
          SELECT 1 FROM (VALUES
            ('public.app_owner_authorities'), ('public.user_roles'), ('public.admin_authority_audit')
          ) AS t(table_name)
          CROSS JOIN (VALUES
            ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')
          ) AS p(privilege_name)
          WHERE has_table_privilege(current_user,t.table_name,p.privilege_name)
        ) AS no_protected_table_writes,
        NOT has_schema_privilege(current_user,'public','CREATE') AS no_public_schema_create,
        NOT has_schema_privilege(current_user,'private','CREATE') AS no_private_schema_create,
        pg_has_role(current_user,'smh_api_runtime','MEMBER') AS runtime_member,
        pg_has_role(current_user,'smh_admin_authority_owner','MEMBER') AS definer_member,
        pg_has_role(current_user,'smh_customer_bootstrap_owner','MEMBER') AS bootstrap_owner_member,
        pg_has_role(current_user,'shwe_mong_hsat_app','MEMBER') AS migration_owner_member
    `);
    assert.equal(who.rows[0].current_user,"smh_owner_command");
    assert.equal(who.rows[0].session_user,"smh_owner_command");
    assert.equal(who.rows[0].appoint,true);
    assert.equal(who.rows[0].revoke,true);
    assert.equal(who.rows[0].bootstrap,true);
    assert.equal(who.rows[0].no_protected_table_writes,true);
    assert.equal(who.rows[0].no_public_schema_create,true);
    assert.equal(who.rows[0].no_private_schema_create,true);
    assert.equal(who.rows[0].runtime_member,false);
    assert.equal(who.rows[0].definer_member,false);
    assert.equal(who.rows[0].bootstrap_owner_member,false);
    assert.equal(who.rows[0].migration_owner_member,false);

    for (const role of ["smh_api_runtime","smh_admin_authority_owner","smh_customer_bootstrap_owner","shwe_mong_hsat_app"]) {
      await assert.rejects(ownerCommandPool.query("SET ROLE " + role), { code:"42501" });
    }
    await assert.rejects(ownerCommandPool.query("INSERT INTO public.app_owner_authorities(user_id) VALUES ($1::uuid)",[OWNER_ID]), { code:"42501" });
    await assert.rejects(ownerCommandPool.query("INSERT INTO public.user_roles(user_id,role) VALUES ($1::uuid,'admin')",[ADMIN_ID]), { code:"42501" });

    const client = await ownerCommandPool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:OWNER_ID})]);
      const appointed = await client.query("SELECT private.appoint_admin($1::uuid,$2::text) AS result",[OWNER_ID,"new-admin@example.com"]);
      assert.equal(appointed.rows[0].result.status,"created");
      const revoked = await client.query("SELECT private.revoke_admin($1::uuid,$2::uuid) AS result",[OWNER_ID,ADMIN_ID]);
      assert.equal(revoked.rows[0].result,"revoked");
      const bootstrapped = await client.query("SELECT private.bootstrap_primary_owner($1::uuid,$2::text,NULL) AS result",[OWNER_ID,"Owner"]);
      assert.equal(bootstrapped.rows[0].result.status,"already_owner");
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(()=>{});
      throw error;
    } finally {
      client.release();
    }
    const audit = await testPool.query("SELECT action,actor_user_id FROM public.admin_authority_audit WHERE target_user_id=$1::uuid ORDER BY id",[ADMIN_ID]);
    assert.deepEqual(audit.rows.map(row=>row.action),["admin_appointed","admin_revoked"]);
    assert.ok(audit.rows.every(row=>row.actor_user_id===OWNER_ID));
  });
});

after(async () => {
  await ownerCommandPool?.end();
  await runtimePool?.end();
  await testPool?.end();
  await lockClient?.query("DROP DATABASE IF EXISTS smh_owner_command_test WITH (FORCE)").catch(()=>{});
  await lockClient?.query("DROP ROLE IF EXISTS smh_owner_command").catch(()=>{});
  await lockClient?.query("DROP ROLE IF EXISTS shwe_mong_hsat_app").catch(()=>{});
  await lockClient?.query("DROP ROLE IF EXISTS smh_customer_bootstrap_owner").catch(()=>{});
  await lockClient?.query("DROP ROLE IF EXISTS smh_admin_authority_owner").catch(()=>{});
  await lockClient?.query("DROP ROLE IF EXISTS smh_api_runtime").catch(()=>{});
  await lockClient?.query("SELECT pg_advisory_unlock(824731905173)").catch(()=>{});
  lockClient?.release();
  await adminPool?.end();
});
