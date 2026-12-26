import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const { Pool } = pg;
const databaseUrl = process.env.SMH_TEST_DATABASE_URL;
const RIDER_ID = "33333333-3333-4333-8333-333333333333";
const TABLE = "public.smh_rider_lock_test";

// CI supplies a disposable PostgreSQL service. Local runs without the explicit
// test URL skip these destructive, isolated integration tests.
describe.skipIf(!databaseUrl)("Rider PostgreSQL concurrency integration", () => {
  let pool;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl, max: 5 });
    await pool.query(`
      CREATE TABLE IF NOT EXISTS ${TABLE} (
        id uuid PRIMARY KEY,
        is_active boolean NOT NULL,
        is_online boolean NOT NULL
      )
    `);
    await pool.query(`TRUNCATE ${TABLE}`);
    await pool.query(
      `INSERT INTO ${TABLE} (id, is_active, is_online) VALUES ($1::uuid, true, true)`,
      [RIDER_ID],
    );
  });

  afterAll(async () => {
    if (pool) {
      await pool.query(`DROP TABLE IF EXISTS ${TABLE}`);
      await pool.end();
    }
  });

  it("holds the Rider availability row lock until assignment transaction commits", async () => {
    const assignment = await pool.connect();
    const deactivation = await pool.connect();
    try {
      await assignment.query("BEGIN");
      const selected = await assignment.query(
        `SELECT id, is_active, is_online FROM ${TABLE} WHERE id = $1::uuid FOR SHARE`,
        [RIDER_ID],
      );
      expect(selected.rows[0]).toMatchObject({ is_active: true, is_online: true });

      const { rows: [{ pid }] } = await deactivation.query("SELECT pg_backend_pid() AS pid");
      const pendingUpdate = deactivation.query(
        `UPDATE ${TABLE} SET is_active = false, is_online = false WHERE id = $1::uuid`,
        [RIDER_ID],
      );

      let waitingForRowLock = false;
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        const activity = await pool.query(
          "SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1",
          [pid],
        );
        if (activity.rows[0]?.wait_event_type === "Lock") {
          waitingForRowLock = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(waitingForRowLock).toBe(true);

      await assignment.query("COMMIT");
      await pendingUpdate;
      const final = await pool.query(`SELECT is_active, is_online FROM ${TABLE} WHERE id = $1::uuid`, [RIDER_ID]);
      expect(final.rows[0]).toEqual({ is_active: false, is_online: false });
    } catch (error) {
      await assignment.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      assignment.release();
      deactivation.release();
    }
  });

  it("does not allow inactive riders to transition online, but permits forced offline", async () => {
    await pool.query(
      `UPDATE ${TABLE} SET is_active = false, is_online = false WHERE id = $1::uuid`,
      [RIDER_ID],
    );
    const online = await pool.query(
      `UPDATE ${TABLE} SET is_online = $2
       WHERE id = $1::uuid AND (is_active = true OR $2 = false)
       RETURNING id`,
      [RIDER_ID, true],
    );
    expect(online.rowCount).toBe(0);

    const offline = await pool.query(
      `UPDATE ${TABLE} SET is_online = $2
       WHERE id = $1::uuid AND (is_active = true OR $2 = false)
       RETURNING id`,
      [RIDER_ID, false],
    );
    expect(offline.rowCount).toBe(1);
  });
});
