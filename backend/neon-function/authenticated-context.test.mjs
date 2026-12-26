import { describe, expect, it, vi } from "vitest";
import { inAuthenticatedTransaction } from "./authenticated-context.mjs";

const user = {
  id: "123e4567-e89b-42d3-a456-426614174000",
  jwtClaims: {
    sub: "123e4567-e89b-42d3-a456-426614174000",
    iss: "https://auth.example.test",
    aud: "https://auth.example.test",
    exp: 1_900_000_000,
    email: "must-not-be-forwarded@example.test",
  },
};

function fixture() {
  const client = { query: vi.fn().mockResolvedValue({ rows: [] }), release: vi.fn() };
  const pool = { connect: vi.fn().mockResolvedValue(client) };
  return { client, pool };
}

describe("inAuthenticatedTransaction", () => {
  it("sets a minimal verified JWT context transaction-locally on the same client", async () => {
    const { client, pool } = fixture();
    const callback = vi.fn(async (tx) => {
      await tx.query("SELECT auth.uid()");
      return "ok";
    });
    await expect(inAuthenticatedTransaction(pool, user, callback, {
      now: () => 1_800_000_000,
    })).resolves.toBe("ok");

    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual([
      "BEGIN",
      "SELECT pg_catalog.set_config('request.jwt.claims', $1, true)",
      "SELECT auth.uid()",
      "COMMIT",
    ]);
    const context = JSON.parse(client.query.mock.calls[1][1][0]);
    expect(context).toEqual({
      sub: user.jwtClaims.sub,
      iss: user.jwtClaims.iss,
      aud: user.jwtClaims.aud,
      exp: user.jwtClaims.exp,
    });
    expect(JSON.stringify(context)).not.toContain("email");
    expect(callback).toHaveBeenCalledWith(client);
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("rolls back and releases when setting the context fails", async () => {
    const failure = new Error("context setup failed");
    const { client, pool } = fixture();
    client.query.mockImplementation(async (sql) => {
      if (sql.includes("set_config")) throw failure;
      return { rows: [] };
    });
    await expect(inAuthenticatedTransaction(pool, user, async () => "no", {
      now: () => 1_800_000_000,
    })).rejects.toBe(failure);
    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual([
      "BEGIN",
      "SELECT pg_catalog.set_config('request.jwt.claims', $1, true)",
      "ROLLBACK",
    ]);
    expect(client.release).toHaveBeenCalledOnce();
  });

  it.each([
    [null, "missing claims"],
    [{ ...user, jwtClaims: { ...user.jwtClaims, sub: "not-a-uuid" } }, "invalid subject"],
    [{ ...user, id: "22222222-2222-4222-8222-222222222222" }, "actor does not match verified subject"],
    [{ ...user, jwtClaims: { ...user.jwtClaims, iss: "" } }, "invalid issuer"],
    [{ ...user, jwtClaims: { ...user.jwtClaims, aud: [] } }, "invalid audience"],
    [{ ...user, jwtClaims: { ...user.jwtClaims, exp: 1_800_000_000 } }, "expired claims"],
    [{ ...user, jwtClaims: { ...user.jwtClaims, exp: Number.MAX_SAFE_INTEGER + 1 } }, "unsafe expiry"],
  ])("rejects %s before checking out a connection", async (invalidUser) => {
    const { pool } = fixture();
    await expect(inAuthenticatedTransaction(pool, invalidUser, async () => null, {
      now: () => 1_800_000_000,
    })).rejects.toThrow();
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects a missing callback before checking out a connection", async () => {
    const { pool } = fixture();
    await expect(inAuthenticatedTransaction(pool, user, null)).rejects.toThrow();
    expect(pool.connect).not.toHaveBeenCalled();
  });
});
