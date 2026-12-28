import { describe, expect, it, vi } from "vitest";
import { inTransaction, readBytesLimited, readJsonLimited } from "./http-utils.mjs";

describe("readJsonLimited", () => {
  it("parses valid JSON and measures UTF-8 bytes", async () => {
    const request = new Request("https://example.test", {
      method: "POST",
      body: JSON.stringify({ name: "မင်္ဂလာပါ" }),
    });
    await expect(readJsonLimited(request, 128)).resolves.toEqual({
      value: { name: "မင်္ဂလာပါ" },
    });
  });

  it("rejects an oversized declared content length before reading", async () => {
    const request = new Request("https://example.test", {
      method: "POST",
      headers: { "content-length": "5000" },
      body: "{}",
    });
    await expect(readJsonLimited(request, 64)).resolves.toEqual({
      error: "Request too large",
      status: 413,
    });
  });

  it("rejects streamed bodies that exceed the limit without content length", async () => {
    const request = new Request("https://example.test", {
      method: "POST",
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"payload":"too long"}'));
          controller.close();
        },
      }),
      duplex: "half",
      // Explicitly omit content-length to exercise streaming enforcement.
    });
    await expect(readJsonLimited(request, 8)).resolves.toEqual({
      error: "Request too large",
      status: 413,
    });
  });

  it("returns 413 even when an oversized stream cannot be cancelled cleanly", async () => {
    const request = new Request("https://example.test", {
      method: "POST",
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"payload":"too long"}'));
        },
        cancel() {
          throw new Error("stream cancellation failed");
        },
      }),
      duplex: "half",
    });
    await expect(readJsonLimited(request, 8)).resolves.toEqual({
      error: "Request too large",
      status: 413,
    });
  });

  it("rejects malformed UTF-8 instead of silently replacing invalid bytes", async () => {
    const request = new Request("https://example.test", {
      method: "POST",
      body: new Uint8Array([0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]),
    });
    await expect(readJsonLimited(request, 64)).resolves.toEqual({
      error: "Invalid JSON",
      status: 400,
    });
  });

  it("returns a controlled error for malformed JSON", async () => {
    const request = new Request("https://example.test", {
      method: "POST",
      body: "{invalid",
    });
    await expect(readJsonLimited(request, 64)).resolves.toEqual({
      error: "Invalid JSON",
      status: 400,
    });
  });
});

describe("inTransaction", () => {
  it("commits successful work and always releases the client", async () => {
    const client = { query: vi.fn().mockResolvedValue({ rows: [] }), release: vi.fn() };
    const pool = { connect: vi.fn().mockResolvedValue(client) };
    await expect(inTransaction(pool, async (tx) => {
      await tx.query("UPDATE example");
      return "ok";
    })).resolves.toBe("ok");
    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual([
      "BEGIN",
      "UPDATE example",
      "COMMIT",
    ]);
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("rolls back failed work, preserves the original error, and releases", async () => {
    const failure = new Error("write failed");
    const client = {
      query: vi.fn().mockImplementation(async (sql) => {
        if (sql === "ROLLBACK") throw new Error("rollback failed");
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = { connect: vi.fn().mockResolvedValue(client) };
    await expect(inTransaction(pool, async () => {
      throw failure;
    })).rejects.toBe(failure);
    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual(["BEGIN", "ROLLBACK"]);
    expect(client.release).toHaveBeenCalledOnce();
  });
});


describe("readBytesLimited", () => {
  it("reads a bounded binary body without altering bytes", async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0x00]);
    const request = new Request("https://example.test", { method: "PUT", body: bytes });
    const result = await readBytesLimited(request, 4);
    expect(result.error).toBeUndefined();
    expect([...result.value]).toEqual([...bytes]);
  });

  it("rejects an oversized declared body before reading", async () => {
    const request = new Request("https://example.test", {
      method: "PUT", headers: { "content-length": "99" }, body: new Uint8Array([1]),
    });
    await expect(readBytesLimited(request, 8)).resolves.toEqual({
      error: "Request too large", status: 413,
    });
  });

  it("rejects chunked/unknown-length bodies as soon as the stream exceeds the ceiling", async () => {
    const request = new Request("https://example.test", {
      method: "PUT",
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(6));
          controller.enqueue(new Uint8Array(6));
          controller.close();
        },
      }),
      duplex: "half",
    });
    await expect(readBytesLimited(request, 8)).resolves.toEqual({
      error: "Request too large", status: 413,
    });
  });

  it("rejects empty bodies", async () => {
    const request = new Request("https://example.test", { method: "PUT", body: new Uint8Array() });
    await expect(readBytesLimited(request, 8)).resolves.toEqual({
      error: "Empty request body", status: 400,
    });
  });
});
