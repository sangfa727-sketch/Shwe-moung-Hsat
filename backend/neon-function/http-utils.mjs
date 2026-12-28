export async function readJsonLimited(request, maxBytes) {
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return { error: "Request too large", status: 413 };
  }
  if (!request.body) return { error: "Invalid JSON", status: 400 };
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        // Cancellation is best-effort: a broken stream source must not turn a
        // bounded 413 response into an unhandled rejection.
        try {
          await reader.cancel();
        } catch {
          // Preserve the deterministic request-size response.
        }
        return { error: "Request too large", status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    return { error: "Unable to read request", status: 400 };
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    // JSON exchanged over HTTP must be valid UTF-8; do not silently replace
    // malformed byte sequences before parsing.
    return { value: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) };
  } catch {
    return { error: "Invalid JSON", status: 400 };
  }
}

export async function inTransaction(pool, callback) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Preserve the original transaction error.
    }
    throw error;
  } finally {
    client.release();
  }
}


/** Read a binary request body with a strict streaming byte ceiling. */
export async function readBytesLimited(request, maxBytes) {
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return { error: "Request too large", status: 413 };
  }
  if (!request.body) return { error: "Empty request body", status: 400 };
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* Keep deterministic 413. */ }
        return { error: "Request too large", status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    return { error: "Unable to read request", status: 400 };
  }
  if (total === 0) return { error: "Empty request body", status: 400 };
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { value: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) };
}
