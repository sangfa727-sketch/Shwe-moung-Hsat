import { createRemoteJWKSet, jwtVerify } from "jose";
import pg from "pg";

const { Pool } = pg;
const allowedOrigins = new Set([
  "https://sangfa727-sketch.github.io",
  "http://localhost:3000",
  "http://localhost:5173",
]);
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5, idleTimeoutMillis: 10000 });
const authBase = process.env.NEON_AUTH_BASE_URL;
const jwksUrl = process.env.NEON_AUTH_JWKS_URL;
if (!process.env.DATABASE_URL || !authBase || !jwksUrl) {
  throw new Error("Missing required Neon runtime configuration");
}
const jwks = createRemoteJWKSet(new URL(jwksUrl));
// Neon Managed Auth issuer is the full branch Auth URL, including its path.
const issuer = authBase;

function requestId() {
  return crypto.randomUUID();
}

async function readJsonLimited(request, maxBytes) {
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
        await reader.cancel();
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
    return { value: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { error: "Invalid JSON", status: 400 };
  }
}

async function inTransaction(callback) {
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
function corsHeaders(request) {
  const origin = request.headers.get("origin");
  const headers = new Headers({
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Authorization,Content-Type,Idempotency-Key",
    "Access-Control-Max-Age": "600",
  });
  if (origin && allowedOrigins.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return headers;
}
function json(request, data, status = 200, id = requestId()) {
  const headers = corsHeaders(request);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Request-Id", id);
  return new Response(JSON.stringify(data), { status, headers });
}
async function authenticate(request) {
  const value = request.headers.get("authorization");
  if (!value || !/^Bearer\s+/i.test(value)) return null;
  try {
    const { payload } = await jwtVerify(value.replace(/^Bearer\s+/i, ""), jwks, { issuer });
    if (typeof payload.sub !== "string" || !payload.sub) return null;
    return { id: payload.sub, name: typeof payload.name === "string" ? payload.name : "" };
  } catch {
    return null;
  }
}
export default {
  async fetch(request) {
    const id = requestId();
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      const headers = corsHeaders(request);
      if (!headers.has("Access-Control-Allow-Origin")) return new Response(null, { status: 403, headers });
      return new Response(null, { status: 204, headers });
    }
    const origin = request.headers.get("origin");
    if (origin && !allowedOrigins.has(origin)) return json(request, { error: "Origin not allowed", requestId: id }, 403, id);
    if (url.pathname === "/health" && request.method === "GET") {
      try {
        await pool.query("SELECT 1");
        return json(request, { ok: true, service: "shwe-mong-hsat-api", version: "0.1.0", database: "connected", requestId: id }, 200, id);
      } catch {
        return json(request, { error: "Service unavailable", requestId: id }, 503, id);
      }
    }
    if (url.pathname === "/v1/me" && request.method === "PATCH") {
      const user = await authenticate(request);
      if (!user) return json(request, { error: "Unauthorized", requestId: id }, 401, id);
      const parsed = await readJsonLimited(request, 4000);
      if (parsed.error) return json(request, { error: parsed.error, requestId: id }, parsed.status, id);
      const body = parsed.value;
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
      if (!name || name.length > 120 || phone.length < 5 || phone.length > 32) {
        return json(request, { error: "Invalid profile details", requestId: id }, 400, id);
      }
      try {
        const result = await pool.query(
          `UPDATE public.profiles
           SET display_name = $2, phone = $3, updated_at = now()
           WHERE user_id = $1::uuid
           RETURNING user_id, display_name, phone`,
          [user.id, name, phone],
        );
        if (!result.rowCount) return json(request, { error: "Profile not found", requestId: id }, 404, id);
        return json(request, { user: result.rows[0], requestId: id });
      } catch {
        return json(request, { error: "Unable to update profile", requestId: id }, 500, id);
      }
    }
    if (url.pathname === "/v1/me" && request.method === "GET") {
      const user = await authenticate(request);
      if (!user) return json(request, { error: "Unauthorized", requestId: id }, 401, id);
      try {
        const result = await pool.query(
          `INSERT INTO public.profiles(user_id, display_name)
           VALUES ($1::uuid, $2)
           ON CONFLICT (user_id) DO UPDATE SET
             display_name = CASE WHEN public.profiles.display_name = '' THEN EXCLUDED.display_name ELSE public.profiles.display_name END,
             updated_at = now()
           RETURNING user_id, display_name, phone`,
          [user.id, user.name],
        );
        // Every newly authenticated account receives only the least-privileged role.
        await pool.query(
          `INSERT INTO public.user_roles(user_id, role)
           VALUES ($1::uuid, 'customer')
           ON CONFLICT (user_id, role) DO NOTHING`,
          [user.id],
        );
        const [roles, requestResult] = await Promise.all([
          pool.query(
            "SELECT role FROM public.user_roles WHERE user_id = $1::uuid ORDER BY role",
            [user.id],
          ),
          pool.query(
            `SELECT requested_role, status, requested_at
             FROM public.role_requests WHERE user_id = $1::uuid
             ORDER BY requested_at DESC LIMIT 1`,
            [user.id],
          ),
        ]);
        return json(request, {
          user: result.rows[0],
          roles: roles.rows.map((row) => row.role),
          roleRequest: requestResult.rows[0] ?? null,
          requestId: id,
        });
      } catch {
        return json(request, { error: "Internal server error", requestId: id }, 500, id);
      }
    }
    if (url.pathname === "/v1/role-requests" && request.method === "POST") {
      const user = await authenticate(request);
      if (!user) return json(request, { error: "Unauthorized", requestId: id }, 401, id);
      const parsed = await readJsonLimited(request, 16000);
      if (parsed.error) return json(request, { error: parsed.error, requestId: id }, parsed.status, id);
      const body = parsed.value;
      const role = body?.role;
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
      const shopName = typeof body?.shopName === "string" ? body.shopName.trim() : "";
      const vehicleNote = typeof body?.vehicleNote === "string" ? body.vehicleNote.trim() : "";
      if (!["shop_owner", "rider"].includes(role)) {
        return json(request, { error: "Unsupported role request", requestId: id }, 400, id);
      }
      if (!name || name.length > 120 || phone.length < 5 || phone.length > 32
        || (role === "shop_owner" && (!shopName || shopName.length > 160))
        || (role === "rider" && vehicleNote.length > 160)) {
        return json(request, { error: "Invalid registration details", requestId: id }, 400, id);
      }
      try {
        const result = await inTransaction(async (client) => {
          await client.query(
            `INSERT INTO public.profiles(user_id, display_name, phone)
             VALUES ($1::uuid, $2, $3)
             ON CONFLICT (user_id) DO UPDATE SET
               display_name = EXCLUDED.display_name,
               phone = EXCLUDED.phone,
               updated_at = now()`,
            [user.id, name, phone],
          );
          await client.query(
            `INSERT INTO public.user_roles(user_id, role)
             VALUES ($1::uuid, 'customer')
             ON CONFLICT (user_id, role) DO NOTHING`,
            [user.id],
          );
          return client.query(
            `INSERT INTO public.role_requests
               (user_id, requested_role, applicant_name, phone, shop_name, vehicle_note)
             VALUES ($1::uuid, $2, $3, $4, $5, $6)
             ON CONFLICT (user_id) WHERE status = 'pending'
             DO UPDATE SET requested_role = EXCLUDED.requested_role,
                           applicant_name = EXCLUDED.applicant_name,
                           phone = EXCLUDED.phone,
                           shop_name = EXCLUDED.shop_name,
                           vehicle_note = EXCLUDED.vehicle_note,
                           requested_at = now()
             RETURNING id, requested_role, status, requested_at`,
            [user.id, role, name, phone, role === "shop_owner" ? shopName : null, role === "rider" ? vehicleNote : null],
          );
        });
        return json(request, { roleRequest: result.rows[0], message: "Registration request submitted", requestId: id }, 201, id);
      } catch {
        return json(request, { error: "Unable to submit registration request", requestId: id }, 500, id);
      }
    }
    return json(request, { error: "Not found", requestId: id }, 404, id);
  },
};
