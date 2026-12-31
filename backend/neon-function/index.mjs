import { createRemoteJWKSet } from "jose";
import { createAuthenticator } from "./auth-utils.mjs";
import { createCustomerBootstrapSignerFromEnv } from "./customer-bootstrap-signer.mjs";
import pg from "pg";
import { readBytesLimited, readJsonLimited } from "./http-utils.mjs";
import { CATEGORY_IMAGE_MAX_BYTES } from "./category-image-storage.mjs";
import { inAuthenticatedTransaction } from "./authenticated-context.mjs";
import { isValidMyanmarPhone, normalizePhone } from "./phone-utils.mjs";
import { assertRuntimeIdentity } from "./runtime-utils.mjs";
import { createRateLimiter, RATE_LIMIT_POLICIES } from "./rate-limit.mjs";
import { handleCatalogue } from "./catalogue.mjs";
import { handleCustomerAccount } from "./customer-account.mjs";
import { handleOrders } from "./orders.mjs";
import { handleRider } from "./rider.mjs";
import { handleAdmin } from "./admin.mjs";
import { handleOwner } from "./owner.mjs";

const { Pool } = pg;
const allowedOrigins = new Set([
  "https://sangfa727-sketch.github.io",
]);

// Local browser origins are opt-in for Development only. An unset or unknown
// APP_ENV therefore keeps localhost blocked, including Production deployments.
if (process.env.APP_ENV === "development") {
  allowedOrigins.add("http://localhost:3000");
  allowedOrigins.add("http://localhost:5173");
  // Android WebView uses this secure origin; keep it Development-only.
  allowedOrigins.add("https://localhost");
}
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5, idleTimeoutMillis: 10000 });
const ownerCommandPool = process.env.OWNER_COMMAND_DATABASE_URL
  ? new Pool({ connectionString: process.env.OWNER_COMMAND_DATABASE_URL, max: 2, idleTimeoutMillis: 10000 })
  : null;
let ownerCommandIdentityCheck;
async function ensureOwnerCommandIdentity() {
  if (!ownerCommandPool) throw new Error("Owner command database is not configured");
  if (!ownerCommandIdentityCheck) {
    ownerCommandIdentityCheck = ownerCommandPool.query(
      "SELECT current_user AS current_user, session_user AS session_user, " +
      "has_function_privilege(current_user, 'private.appoint_admin(uuid,text)', 'EXECUTE') AS can_appoint, " +
      "has_function_privilege(current_user, 'private.revoke_admin(uuid,uuid)', 'EXECUTE') AS can_revoke, " +
      "has_function_privilege(current_user, 'private.bootstrap_primary_owner(uuid,text,text)', 'EXECUTE') AS can_bootstrap, " +
      "NOT EXISTS (SELECT 1 FROM (VALUES " +
        "('public.app_owner_authorities'), ('public.user_roles'), ('public.admin_authority_audit')) AS t(table_name) " +
        "CROSS JOIN (VALUES ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) AS p(privilege_name) " +
        "WHERE has_table_privilege(current_user, t.table_name, p.privilege_name)) AS no_protected_table_writes, " +
      "NOT has_schema_privilege(current_user, 'public', 'CREATE') AS no_public_schema_create, " +
      "NOT has_schema_privilege(current_user, 'private', 'CREATE') AS no_private_schema_create, " +
      "pg_has_role(current_user, 'smh_api_runtime', 'MEMBER') AS is_runtime_member, " +
      "pg_has_role(current_user, 'smh_admin_authority_owner', 'MEMBER') AS is_definer_member, " +
      "pg_has_role(current_user, 'smh_customer_bootstrap_owner', 'MEMBER') AS is_bootstrap_owner_member, " +
      "pg_has_role(current_user, 'shwe_mong_hsat_app', 'MEMBER') AS is_migration_owner_member"
    ).then(({ rows }) => {
      const row = rows?.[0];
      if (!row || row.current_user !== "smh_owner_command" || row.session_user !== "smh_owner_command"
        || row.can_appoint !== true || row.can_revoke !== true || row.can_bootstrap !== true
        || row.no_protected_table_writes !== true
        || row.no_public_schema_create !== true || row.no_private_schema_create !== true
        || row.is_runtime_member !== false || row.is_definer_member !== false
        || row.is_bootstrap_owner_member !== false || row.is_migration_owner_member !== false) {
        throw new Error("Owner command database privilege boundary mismatch");
      }
    }).catch((error) => {
      ownerCommandIdentityCheck = null;
      throw error;
    });
  }
  await ownerCommandIdentityCheck;
}
let runtimeIdentityCheck;
async function ensureRuntimeIdentity() {
  if (!runtimeIdentityCheck) {
    runtimeIdentityCheck = assertRuntimeIdentity(pool, "smh_api_runtime", {
      connectionString: process.env.DATABASE_URL,
    }).then((diagnostic) => {
      // Emit only the allowlisted identity/privilege snapshot; never log the URL.
      console.info("[runtime-identity]", JSON.stringify(diagnostic));
    }).catch((error) => {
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
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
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
    if (url.pathname === "/v1/owner/bootstrap" && request.method === "POST") {
      const user = await authenticate(request);
      if (!user) return json(request, { error: "Unauthorized", requestId: id }, 401, id);
      const limited = await rateLimitResponse(request, user, RATE_LIMIT_POLICIES.ownerBootstrap, id);
      if (limited) return limited;
      const parsed = await readJsonLimited(request, 4000);
      if (parsed.error) return json(request, { error: parsed.error, requestId: id }, parsed.status, id);
      const name = typeof parsed.value?.name === "string" ? parsed.value.name.trim() : "";
      const phone = typeof parsed.value?.phone === "string" ? normalizePhone(parsed.value.phone) : "";
      if (!name || name.length > 120 || (phone && !isValidMyanmarPhone(phone))) {
        return json(request, { error: "Invalid App Owner profile details", requestId: id }, 400, id);
      }
      if (!ownerCommandPool) return json(request, { error: "Service unavailable", requestId: id }, 503, id);
      try {
        await ensureOwnerCommandIdentity();
      } catch {
        return json(request, { error: "Service unavailable", requestId: id }, 503, id);
      }
      try {
        const result = await inAuthenticatedTransaction(ownerCommandPool, user, async (client) => {
          const outcome = await client.query(
            "SELECT private.bootstrap_primary_owner($1::uuid, $2::text, $3::text) AS result",
            [user.id, name, phone || null],
          );
          return outcome.rows?.[0]?.result;
        });
        if (result?.status === "created" || result?.status === "already_owner") {
          return json(request, { owner: true, created: result.status === "created", requestId: id },
            result.status === "created" ? 201 : 200, id);
        }
        if (result?.status === "email_not_verified") {
          return json(request, { error: "Email verification is required before App Owner activation", requestId: id }, 403, id);
        }
        if (result?.status === "wrong_identity") {
          return json(request, { error: "This identity is not eligible for App Owner registration", requestId: id }, 403, id);
        }
        if (result?.status === "owner_already_claimed") {
          return json(request, { error: "The primary App Owner has already been registered", requestId: id }, 409, id);
        }
        if (result?.status === "role_conflict") {
          return json(request, { error: "This account already has an application role", requestId: id }, 409, id);
        }
        return json(request, { error: "App Owner registration could not be completed", requestId: id }, 409, id);
      } catch {
        return json(request, { error: "App Owner registration failed", requestId: id }, 500, id);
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
        const result = await inAuthenticatedTransaction(pool, user, (client) => client.query(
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
      const appContext = url.searchParams.get("context") || "customer";
      if (!["customer", "shop_owner", "rider", "admin"].includes(appContext)) {
        return json(request, { error: "Invalid app context", requestId: id }, 400, id);
      }
      let signCustomerBootstrap;
      if (appContext === "customer") {
        try {
          signCustomerBootstrap = createCustomerBootstrapSignerFromEnv({
            issuer: authOrigin,
            audience: authOrigin,
          });
        } catch {
          return json(request, { error: "Service unavailable", requestId: id }, 503, id);
        }
      }
      try {
        const profileData = await inAuthenticatedTransaction(pool, user, async (client) => {
          let profile;
          let bootstrapStatus = null;
          if (appContext === "customer") {
            // The designated Owner identity must use the explicit, verified Owner
            // bootstrap path; it must never be silently assigned the Customer role.
            const ownerIdentity = await client.query(
              `SELECT lower(email) = lower('sangfa727@gmail.com') AS designated_owner
               FROM neon_auth."user" WHERE id = $1::uuid`,
              [user.id],
            );
            if (ownerIdentity.rows?.[0]?.designated_owner === true) {
              return { authorized: false, profile: null, roles: [], bootstrapStatus: "owner_registration_required", resources: {} };
            }
            // Public self-registration is restricted to Customer. Never run this
            // bootstrap from Shop/Rider/Admin shells, where OAuth may create an Auth identity.
            const profileResult = await client.query(
              `INSERT INTO public.profiles(user_id, display_name)
               VALUES ($1::uuid, $2)
               ON CONFLICT (user_id) DO UPDATE SET
                 display_name = CASE WHEN public.profiles.display_name = '' THEN EXCLUDED.display_name ELSE public.profiles.display_name END,
                 updated_at = now()
               RETURNING user_id, display_name, phone`,
              [user.id, user.name],
            );
            profile = profileResult.rows[0];
            const bootstrapToken = signCustomerBootstrap({
              subject: user.id,
              jwtExpiresAt: user.jwtClaims.exp,
            });
            const bootstrapResult = await client.query(
              "SELECT private.bootstrap_customer_from_signed_token($1) AS status",
              [bootstrapToken],
            );
            bootstrapStatus = bootstrapResult.rows?.[0]?.status;
            if (!["created", "already_customer", "role_conflict", "invalid_or_replayed"].includes(bootstrapStatus)) {
              throw new Error("Unexpected customer bootstrap result");
            }
            if (bootstrapStatus === "invalid_or_replayed") {
              const error = new Error("Customer bootstrap rejected");
              error.code = "CUSTOMER_BOOTSTRAP_REJECTED";
              throw error;
            }
          } else {
            // Privileged app shells are read-only identity checks until Admin provisioning
            // has created both the profile and the exact single active role.
            const profileResult = await client.query(
              `SELECT user_id, display_name, phone
               FROM public.profiles WHERE user_id = $1::uuid`,
              [user.id],
            );
            profile = profileResult.rows[0];
          }

          const rolesResult = bootstrapStatus === "role_conflict"
            ? { rows: [] }
            : await client.query(
              "SELECT role FROM public.user_roles WHERE user_id = $1::uuid ORDER BY role FOR SHARE",
              [user.id],
            );
          const roles = rolesResult.rows.map((row) => row.role);
          const expectedRole = appContext;
          const ownerAuthority = appContext === "admin" && profile
            ? await client.query(
                "SELECT user_id FROM public.app_owner_authorities WHERE user_id = $1::uuid",
                [user.id],
              )
            : { rowCount: 0 };
          if (!profile || roles.length !== 1 || roles[0] !== expectedRole) {
            return { authorized: false, profile, roles, bootstrapStatus, resources: {} };
          }

          // Resolve app resources in the same transaction as the locked role
          // check. Never accept caller-supplied IDs as identity/ownership inputs.
          const resources = {};
          if (appContext === "shop_owner") {
            const shops = await client.query(
              `SELECT id, name, approval_status, is_suspended
               FROM public.shops WHERE owner_user_id = $1::uuid ORDER BY name FOR SHARE`,
              [user.id],
            );
            resources.shops = shops.rows;
          } else if (appContext === "rider") {
            const rider = await client.query(
              `SELECT id, name, phone, is_active, is_online
               FROM public.riders WHERE user_id = $1::uuid FOR SHARE`,
              [user.id],
            );
            if (!rider.rowCount) {
              return { authorized: false, profile, roles, bootstrapStatus, resources };
            }
            resources.rider = rider.rows[0];
          }

          return { authorized: true, profile, roles, bootstrapStatus, resources,
            authorities: { appOwner: ownerAuthority.rowCount === 1 } };
        });
        if (!profileData.authorized) {
          return json(request, { error: "Account is not provisioned for this app", requestId: id }, 403, id);
        }
        return json(request, {
          user: profileData.profile,
          roles: profileData.roles,
          resources: profileData.resources,
          authorities: profileData.authorities ?? { appOwner: false },
          requestId: id,
        });
      } catch (error) {
        if (error?.code === "CUSTOMER_BOOTSTRAP_REJECTED") {
          return json(request, { error: "Account is not provisioned for this app", requestId: id }, 403, id);
        }
        return json(request, { error: "Internal server error", requestId: id }, 500, id);
      }
    }
    if (url.pathname.startsWith("/v1/me/addresses") || url.pathname.startsWith("/v1/me/favourites")) {
      const user = await authenticate(request);
      if (!user) return json(request, { error: "Unauthorized", requestId: id }, 401, id);
      const policy = request.method === "GET" ? RATE_LIMIT_POLICIES.profileRead : RATE_LIMIT_POLICIES.profileWrite;
      const limited = await rateLimitResponse(request, user, policy, id);
      if (limited) return limited;
      let body;
      if (request.method === "POST" || request.method === "PATCH") {
        const parsed = await readJsonLimited(request, 4000);
        if (parsed.error) return json(request, { error: parsed.error, requestId: id }, parsed.status, id);
        body = parsed.value;
      }
      const account = await handleCustomerAccount({ pool, user, method: request.method, url, body });
      if (account) return json(request, { ...account.body, requestId: id }, account.status, id);
    }
    if (url.pathname.startsWith("/v1/orders") || url.pathname.startsWith("/v1/shop/orders")) {
      const user = await authenticate(request);
      if (!user) return json(request, { error: "Unauthorized", requestId: id }, 401, id);
      const policy = request.method === "GET" ? RATE_LIMIT_POLICIES.profileRead : RATE_LIMIT_POLICIES.profileWrite;
      const limited = await rateLimitResponse(request, user, policy, id);
      if (limited) return limited;
      let body;
      if (request.method === "POST") {
        const parsed = await readJsonLimited(request, 16000);
        if (parsed.error) return json(request, { error: parsed.error, requestId: id }, parsed.status, id);
        body = parsed.value;
      }
      const orders = await handleOrders({ pool, user, method: request.method, url, body });
      if (orders) return json(request, { ...orders.body, requestId: id }, orders.status, id);
    }
    if (url.pathname.startsWith("/v1/admin/") || url.pathname.startsWith("/v1/rider/") || url.pathname.startsWith("/v1/owner/")) {
      const user = await authenticate(request);
      if (!user) return json(request, { error: "Unauthorized", requestId: id }, 401, id);
      const policy = request.method === "GET" ? RATE_LIMIT_POLICIES.profileRead : RATE_LIMIT_POLICIES.profileWrite;
      const limited = await rateLimitResponse(request, user, policy, id);
      if (limited) return limited;
      let body;
      let imageBytes;
      let imageContentType;
      if (url.pathname === "/v1/admin/categories/images" && request.method === "PUT") {
        const parsed = await readBytesLimited(request, CATEGORY_IMAGE_MAX_BYTES);
        if (parsed.error) return json(request, { error: parsed.error === "Request too large" ? "Image is too large" : "Invalid image body", requestId: id }, parsed.status, id);
        imageBytes = parsed.value;
        imageContentType = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      } else if (request.method === "POST" || request.method === "PATCH") {
        const parsed = await readJsonLimited(request, 4000);
        if (parsed.error) return json(request, { error: parsed.error, requestId: id }, parsed.status, id);
        body = parsed.value;
      }
      const isOwnerCommand = (request.method === "POST" && url.pathname === "/v1/owner/admins")
        || (request.method === "DELETE" && url.pathname.startsWith("/v1/owner/admins/"));
      if (isOwnerCommand) {
        try {
          await ensureOwnerCommandIdentity();
        } catch {
          return json(request, { error: "Service unavailable", requestId: id }, 503, id);
        }
      }
      const owner = await handleOwner({ pool, ownerCommandPool, user, method: request.method, url, body });
      if (owner) return json(request, { ...owner.body, requestId: id }, owner.status, id);
      const rider = await handleRider({ pool, user, method: request.method, url, body });
      if (rider) return json(request, { ...rider.body, requestId: id }, rider.status, id);
      const admin = await handleAdmin({ pool, user, method: request.method, url, body, imageBytes, imageContentType });
      if (admin) return json(request, { ...admin.body, requestId: id }, admin.status, id);
    }
    if (request.method === "GET" && url.pathname.startsWith("/v1/catalogue/")) {
      const catalogue = await handleCatalogue({ pool, url });
      if (catalogue) return json(request, { ...catalogue.body, requestId: id }, catalogue.status, id);
    }
    return json(request, { error: "Not found", requestId: id }, 404, id);
  },
};
