import { createRemoteJWKSet } from "jose";
import { createAuthenticator } from "./auth-utils.mjs";
import pg from "pg";
import { inTransaction, readJsonLimited } from "./http-utils.mjs";
import { isValidMyanmarPhone, normalizePhone } from "./phone-utils.mjs";
import { assertRuntimeIdentity } from "./runtime-utils.mjs";
import { getRoleRequestEligibility } from "./role-request-utils.mjs";
import { createRateLimiter, RATE_LIMIT_POLICIES } from "./rate-limit.mjs";

const { Pool } = pg;
const allowedOrigins = new Set([
  "https://sangfa727-sketch.github.io",
  "http://localhost:3000",
  "http://localhost:5173",
]);
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5, idleTimeoutMillis: 10000 });
let runtimeIdentityCheck;
async function ensureRuntimeIdentity() {
  if (!runtimeIdentityCheck) {
    runtimeIdentityCheck = assertRuntimeIdentity(pool).catch((error) => {
      runtimeIdentityCheck = null;
      throw error;
    });
  }
  await runtimeIdentityCheck;
}
const authBase = process.env.NEON_AUTH_BASE_URL;
const jwksUrl = process.env.NEON_AUTH_JWKS_URL;
if (!process.env.DATABASE_URL || !authBase || !jwksUrl) {
  throw new Error("Missing required Neon runtime configuration");
}
const jwks = createRemoteJWKSet(new URL(jwksUrl));
// Managed Better Auth sets both JWT iss and aud to the Auth URL origin.
const authOrigin = new URL(authBase).origin;

function requestId() {
  return crypto.randomUUID();
}

function corsHeaders(request) {
  const origin = request.headers.get("origin");
  const headers = new Headers({
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Authorization,Content-Type,Idempotency-Key",
    "Access-Control-Expose-Headers": "Retry-After,X-RateLimit-Limit,X-RateLimit-Remaining,X-Request-Id",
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
const authenticate = createAuthenticator({ jwks, issuer: authOrigin, audience: authOrigin });
const enforceRateLimit = createRateLimiter();

async function rateLimitResponse(request, user, policy, id) {
  const result = await enforceRateLimit({
    userId: user.id,
    scope: policy.scope,
    maxRequests: policy.limit,
    windowMs: policy.windowMs,
  });
  if (result.status !== "ok") {
    return json(request, { error: "Service unavailable", requestId: id }, 503, id);
  }
  if (result.allowed) return null;
  const response = json(request, {
    error: "Too many requests",
    retryAfterSeconds: result.retryAfterSeconds,
    requestId: id,
  }, 429, id);
  response.headers.set("Retry-After", String(result.retryAfterSeconds));
  response.headers.set("X-RateLimit-Limit", String(result.limit));
  response.headers.set("X-RateLimit-Remaining", "0");
  return response;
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
    // Fail closed if the Function is ever configured with an elevated DB identity.
    try {
      await ensureRuntimeIdentity();
    } catch {
      return json(request, { error: "Service unavailable", requestId: id }, 503, id);
    }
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
      const limited = await rateLimitResponse(request, user, RATE_LIMIT_POLICIES.profileWrite, id);
      if (limited) return limited;
      const parsed = await readJsonLimited(request, 4000);
      if (parsed.error) return json(request, { error: parsed.error, requestId: id }, parsed.status, id);
      const body = parsed.value;
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      const phone = typeof body?.phone === "string" ? normalizePhone(body.phone) : "";
      if (!name || name.length > 120 || !isValidMyanmarPhone(phone)) {
        return json(request, { error: "Invalid profile details", requestId: id }, 400, id);
      }
      try {
        const result = await inTransaction(pool, (client) => client.query(
          `UPDATE public.profiles
           SET display_name = $2, phone = $3, updated_at = now()
           WHERE user_id = $1::uuid
           RETURNING user_id, display_name, phone`,
          [user.id, name, phone],
        ));
        if (!result.rowCount) return json(request, { error: "Profile not found", requestId: id }, 404, id);
        return json(request, { user: result.rows[0], requestId: id });
      } catch {
        return json(request, { error: "Unable to update profile", requestId: id }, 500, id);
      }
    }
    if (url.pathname === "/v1/me" && request.method === "GET") {
      const user = await authenticate(request);
      if (!user) return json(request, { error: "Unauthorized", requestId: id }, 401, id);
      const limited = await rateLimitResponse(request, user, RATE_LIMIT_POLICIES.profileRead, id);
      if (limited) return limited;
      try {
        const profileData = await inTransaction(pool, async (client) => {
          const profileResult = await client.query(
            `INSERT INTO public.profiles(user_id, display_name)
             VALUES ($1::uuid, $2)
             ON CONFLICT (user_id) DO UPDATE SET
               display_name = CASE WHEN public.profiles.display_name = '' THEN EXCLUDED.display_name ELSE public.profiles.display_name END,
               updated_at = now()
             RETURNING user_id, display_name, phone`,
            [user.id, user.name],
          );
          await client.query("SELECT public.ensure_customer_role($1::uuid)", [user.id]);
          const rolesResult = await client.query(
            "SELECT role FROM public.user_roles WHERE user_id = $1::uuid ORDER BY role",
            [user.id],
          );
          const roleRequestResult = await client.query(
            `SELECT requested_role, status, requested_at
             FROM public.role_requests WHERE user_id = $1::uuid
             ORDER BY requested_at DESC LIMIT 1`,
            [user.id],
          );
          return {
            profile: profileResult.rows[0],
            roles: rolesResult.rows.map((row) => row.role),
            roleRequest: roleRequestResult.rows[0] ?? null,
          };
        });
        return json(request, {
          user: profileData.profile,
          roles: profileData.roles,
          roleRequest: profileData.roleRequest,
          requestId: id,
        });
      } catch {
        return json(request, { error: "Internal server error", requestId: id }, 500, id);
      }
    }
    if (url.pathname === "/v1/role-requests" && request.method === "POST") {
      const user = await authenticate(request);
      if (!user) return json(request, { error: "Unauthorized", requestId: id }, 401, id);
      const limited = await rateLimitResponse(request, user, RATE_LIMIT_POLICIES.roleRequest, id);
      if (limited) return limited;
      const parsed = await readJsonLimited(request, 16000);
      if (parsed.error) return json(request, { error: parsed.error, requestId: id }, parsed.status, id);
      const body = parsed.value;
      const role = body?.role;
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      const phone = typeof body?.phone === "string" ? normalizePhone(body.phone) : "";
      const shopName = typeof body?.shopName === "string" ? body.shopName.trim() : "";
      const vehicleNote = typeof body?.vehicleNote === "string" ? body.vehicleNote.trim() : "";
      if (!["shop_owner", "rider"].includes(role)) {
        return json(request, { error: "Unsupported role request", requestId: id }, 400, id);
      }
      if (!name || name.length > 120 || !isValidMyanmarPhone(phone)
        || (role === "shop_owner" && (!shopName || shopName.length > 160))
        || (role === "rider" && vehicleNote.length > 160)) {
        return json(request, { error: "Invalid registration details", requestId: id }, 400, id);
      }
      try {
        const result = await inTransaction(pool, async (client) => {
          // Serialize submissions for this user so concurrent requests cannot
          // bypass the one-pending-request invariant or overwrite intent.
          await client.query(
            "SELECT pg_advisory_xact_lock(hashtext($1), hashtext('role-request'))",
            [user.id],
          );
          const eligibility = await getRoleRequestEligibility(client, user.id, role);
          if (!eligibility.allowed) return { denied: eligibility.reason };
          await client.query(
            `INSERT INTO public.profiles(user_id, display_name, phone)
             VALUES ($1::uuid, $2, $3)
             ON CONFLICT (user_id) DO UPDATE SET
               display_name = EXCLUDED.display_name,
               phone = EXCLUDED.phone,
               updated_at = now()`,
            [user.id, name, phone],
          );
          await client.query("SELECT public.ensure_customer_role($1::uuid)", [user.id]);
          return client.query(
            `INSERT INTO public.role_requests
               (user_id, requested_role, applicant_name, phone, shop_name, vehicle_note)
             VALUES ($1::uuid, $2, $3, $4, $5, $6)
             RETURNING id, requested_role, status, requested_at`,
            [user.id, role, name, phone, role === "shop_owner" ? shopName : null, role === "rider" ? vehicleNote : null],
          );
        });
        if (result.denied) {
          const status = result.denied === "customer_role_required" ? 403 : 409;
          const messages = {
            customer_role_required: "A Customer base role is required to request an elevated role",
            role_already_assigned: "This role is already assigned to the account",
            request_already_pending: "A request for this role is already pending",
            different_request_pending: "Another role request is already pending",
          };
          return json(request, { error: messages[result.denied] ?? "Role request is not eligible", code: result.denied, requestId: id }, status, id);
        }
        return json(request, { roleRequest: result.rows[0], message: "Registration request submitted", requestId: id }, 201, id);
      } catch {
        return json(request, { error: "Unable to submit registration request", requestId: id }, 500, id);
      }
    }
    return json(request, { error: "Not found", requestId: id }, 404, id);
  },
};
