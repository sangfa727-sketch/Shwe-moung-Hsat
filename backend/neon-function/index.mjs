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
const issuer = new URL(authBase).origin;

function requestId() {
  return crypto.randomUUID();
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
    if (url.pathname === "/v1/me" && request.method === "GET") {
      const user = await authenticate(request);
      if (!user) return json(request, { error: "Unauthorized", requestId: id }, 401, id);
      try {
        const result = await pool.query(
          `INSERT INTO public.profiles(user_id, display_name)
           VALUES ($1::uuid, $2)
           ON CONFLICT (user_id) DO UPDATE SET updated_at = now()
           RETURNING user_id, display_name, phone`,
          [user.id, user.name],
        );
        const roles = await pool.query(
          "SELECT role FROM public.user_roles WHERE user_id = $1::uuid ORDER BY role",
          [user.id],
        );
        return json(request, { user: result.rows[0], roles: roles.rows.map((row) => row.role), requestId: id });
      } catch {
        return json(request, { error: "Internal server error", requestId: id }, 500, id);
      }
    }
    return json(request, { error: "Not found", requestId: id }, 404, id);
  },
};
