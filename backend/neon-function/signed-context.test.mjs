import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createContextSigner, inSignedContextTransaction } from "./signed-context.mjs";

const subject = "123e4567-e89b-42d3-a456-426614174000";
const nonce = "123e4567-e89b-42d3-a456-426614174001";
const secret = Buffer.alloc(32, 7).toString("base64url");

describe("createContextSigner", () => {
  it("creates a short-lived, versioned HMAC envelope with a fixed-order payload", () => {
    const sign = createContextSigner({
      keyId: "active_1", secret, audience: "shwe-mong-hsat:development",
      now: () => 1_800_000_000, nonce: () => nonce, ttlSeconds: 45,
    });
    const token = sign(subject);
    const [version, keyId, payload, signature] = token.split(".");
    expect(version).toBe("v1");
    expect(keyId).toBe("active_1");
    expect(JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))).toEqual([
      1, subject, 1_800_000_000, 1_800_000_045, "shwe-mong-hsat:development", nonce,
    ]);
    const expected = createHmac("sha256", Buffer.from(secret, "base64url"))
      .update(`v1.${keyId}.${payload}`, "utf8").digest("base64url");
    expect(signature).toBe(expected);
  });

  it("rejects weak or malformed signing configuration", () => {
    expect(() => createContextSigner({ keyId: "bad.key", secret, audience: "db" })).toThrow();
    expect(() => createContextSigner({ keyId: "k1", secret: "weak", audience: "db" })).toThrow();
    expect(() => createContextSigner({ keyId: "k1", secret, audience: "db", ttlSeconds: 61 })).toThrow();
    expect(() => createContextSigner({ keyId: "k1", secret, audience: "" })).toThrow();
    expect(() => createContextSigner({ keyId: "k1", secret, audience: "db/production" })).toThrow();
    expect(() => createContextSigner({ keyId: "k1", secret, audience: "မြန်မာ" })).toThrow();
    expect(() => createContextSigner({ keyId: "k1", secret, audience: "a".repeat(161) })).toThrow();
  });

  it("rejects invalid subjects, clocks, and nonces", () => {
    const sign = createContextSigner({ keyId: "k1", secret, audience: "db", now: () => 1, nonce: () => nonce });
    expect(() => sign("not-a-uuid")).toThrow();
    const badClock = createContextSigner({ keyId: "k1", secret, audience: "db", now: () => -1, nonce: () => nonce });
    expect(() => badClock(subject)).toThrow();
    const badNonce = createContextSigner({ keyId: "k1", secret, audience: "db", now: () => 1, nonce: () => "bad" });
    expect(() => badNonce(subject)).toThrow();
    const uppercaseNonce = createContextSigner({
      keyId: "k1", secret, audience: "db", now: () => 1, nonce: () => nonce.toUpperCase(),
    });
    const encoded = uppercaseNonce(subject).split(".")[2];
    expect(JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"))[5]).toBe(nonce);
    const overflowingClock = createContextSigner({
      keyId: "k1", secret, audience: "db", now: () => Number.MAX_SAFE_INTEGER - 1,
      nonce: () => nonce, ttlSeconds: 60,
    });
    expect(() => overflowingClock(subject)).toThrow("Invalid RLS context expiry");
  });
});

describe("inSignedContextTransaction", () => {
  it("sets context transaction-locally on the same checked-out client before work", async () => {
    const client = { query: vi.fn().mockResolvedValue({ rows: [] }), release: vi.fn() };
    const pool = { connect: vi.fn().mockResolvedValue(client) };
    const callback = vi.fn(async (tx) => {
      await tx.query("SELECT protected_data");
      return "ok";
    });
    const signContext = vi.fn(() => "v1.k1.payload.signature");

    await expect(inSignedContextTransaction(pool, { subject, signContext }, callback)).resolves.toBe("ok");
    expect(signContext).toHaveBeenCalledWith(subject);
    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual([
      "BEGIN",
      "SELECT pg_catalog.set_config('app.signed_context', $1, true)",
      "SELECT protected_data",
      "COMMIT",
    ]);
    expect(client.query.mock.calls[1][1]).toEqual(["v1.k1.payload.signature"]);
    expect(callback).toHaveBeenCalledWith(client);
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("rolls back and releases when context setup fails", async () => {
    const failure = new Error("context setup failed");
    const client = {
      query: vi.fn().mockImplementation(async (sql) => {
        if (sql.includes("set_config")) throw failure;
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = { connect: vi.fn().mockResolvedValue(client) };
    await expect(inSignedContextTransaction(pool, {
      subject, signContext: () => "v1.k1.payload.signature",
    }, async () => "never")).rejects.toBe(failure);
    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual([
      "BEGIN",
      "SELECT pg_catalog.set_config('app.signed_context', $1, true)",
      "ROLLBACK",
    ]);
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("rejects an oversized or missing envelope before checking out a connection", async () => {
    const pool = { connect: vi.fn() };
    await expect(inSignedContextTransaction(pool, {
      subject, signContext: () => "x".repeat(2049),
    }, async () => null)).rejects.toThrow("Invalid signed context envelope");
    expect(pool.connect).not.toHaveBeenCalled();
  });
});
