// Owner-only authority management. App Owner remains an admin app role;
// owner authority is a separate, database-backed capability.
import { inAuthenticatedTransaction } from "./authenticated-context.mjs";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const err = (status, error) => ({ status, body: { error } });

function isValidMigrationStatus(status) {
  if (!status || typeof status !== "object" || Array.isArray(status)
    || !Number.isSafeInteger(status.latestVersion) || status.latestVersion < 0
    || !Array.isArray(status.migrations)) return false;

  let previousVersion = 0;
  for (const row of status.migrations) {
    if (!row || typeof row !== "object" || Array.isArray(row)
      || !Number.isSafeInteger(row.version) || row.version <= previousVersion
      || typeof row.name !== "string" || !/^[a-z0-9_]{1,100}$/.test(row.name)
      || typeof row.appliedAt !== "string" || !Number.isFinite(Date.parse(row.appliedAt))
      || typeof row.checksumPresent !== "boolean") return false;
    previousVersion = row.version;
  }

  // Gaps are valid diagnostic data: the UI must be able to display and flag them.
  return status.latestVersion === previousVersion;
}

export async function handleOwner({ pool, ownerCommandPool, user, method, url, body }) {
  const path = url.pathname;
  const isAdmins = path === "/v1/owner/admins";
  const isAudit = path === "/v1/owner/audit";
  const isMigrationStatus = path === "/v1/owner/migrations";
  const adminItem = path.match(/^\/v1\/owner\/admins\/([^/]+)$/);
  if (!isAdmins && !isAudit && !isMigrationStatus && !adminItem) return null;
  if (!user) return err(401, "Unauthorized");

  const isPrivilegedMutation = (isAdmins && method === "POST") || (adminItem && method === "DELETE");
  const commandPool = isPrivilegedMutation ? ownerCommandPool : pool;
  if (isPrivilegedMutation && !commandPool) return err(503, "Owner command service is unavailable");

  try {
    return await inAuthenticatedTransaction(commandPool, user, async (client) => {
      const owner = await client.query(
        "SELECT user_id FROM public.app_owner_authorities WHERE user_id = $1::uuid",
        [user.id],
      );
      if (!owner.rowCount) return err(403, "App Owner authority required");

      if (isMigrationStatus && method === "GET") {
        const result = await client.query("SELECT private.get_migration_status() AS status");
        const status = result.rows[0]?.status;
        if (!isValidMigrationStatus(status)) return err(503, "Migration status is unavailable");
        const environment = process.env.APP_ENV === "development" || process.env.APP_ENV === "production"
          ? process.env.APP_ENV : "unknown";
        return { status: 200, body: { ...status, environment } };
      }

      if (isAdmins && method === "GET") {
        const rows = await client.query(
          `SELECT p.user_id AS id, p.display_name AS name, u.email, r.granted_at AS appointed_at
           FROM public.user_roles r
           JOIN public.profiles p ON p.user_id = r.user_id
           JOIN neon_auth."user" u ON u.id = r.user_id
           WHERE r.role = 'admin'
           ORDER BY lower(u.email), r.granted_at`,
        );
        return { status: 200, body: { admins: rows.rows.map((r) => ({
          id: r.id, name: r.name, email: r.email, appointedAt: r.appointed_at,
          isOwner: r.id === user.id,
        })) } };
      }

      if (isAudit && method === "GET") {
        const limit = url.searchParams.get("limit") === null ? 50 : Number(url.searchParams.get("limit"));
        const offset = url.searchParams.get("offset") === null ? 0 : Number(url.searchParams.get("offset"));
        if (!Number.isInteger(limit) || limit < 1 || limit > 100
          || !Number.isInteger(offset) || offset < 0 || offset > 10000) return err(400, "Invalid pagination");
        const rows = await client.query(
          `SELECT a.id, a.action, a.occurred_at, a.details,
                  actor.display_name AS actor_name, actor_auth.email AS actor_email,
                  target.display_name AS target_name, target_auth.email AS target_email
           FROM public.admin_authority_audit a
           JOIN public.profiles actor ON actor.user_id = a.actor_user_id
           JOIN neon_auth."user" actor_auth ON actor_auth.id = a.actor_user_id
           JOIN public.profiles target ON target.user_id = a.target_user_id
           JOIN neon_auth."user" target_auth ON target_auth.id = a.target_user_id
           ORDER BY a.occurred_at DESC, a.id DESC
           LIMIT $1 OFFSET $2`,
          [limit, offset],
        );
        return { status: 200, body: { events: rows.rows.map((r) => ({
          id: r.id, action: r.action, occurredAt: r.occurred_at, details: r.details,
          actorName: r.actor_name, actorEmail: r.actor_email,
          targetName: r.target_name, targetEmail: r.target_email,
        })), limit, offset } };
      }

      if (isAdmins && method === "POST") {
        const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
        if (!EMAIL_RE.test(email) || email.length > 254) return err(400, "Valid email required");
        const result = await client.query(
          "SELECT private.appoint_admin($1::uuid, $2::text) AS result",
          [user.id, email],
        );
        const outcome = result.rows[0]?.result;
        if (outcome?.status === "created") return { status: 201, body: { admin: outcome } };
        if (outcome?.status === "identity_not_found") return err(404, "Neon Auth identity not found");
        if (outcome?.status === "invalid_email") return err(400, "Valid email required");
        if (outcome?.status === "forbidden") return err(403, "App Owner authority required");
        if (outcome?.status === "identity_ambiguous") return err(409, "Email matches multiple identities");
        if (outcome?.status === "role_conflict") return err(409, "Account already has another application role");
        if (outcome?.status === "already_admin") return err(409, "Account is already an administrator");
        if (outcome?.status === "owner_already_admin") return err(409, "App Owner is already an administrator");
        return err(500, "Unable to appoint administrator");
      }

      if (adminItem && method === "DELETE") {
        const targetId = adminItem[1];
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetId)) {
          return err(400, "Invalid admin id");
        }
        const result = await client.query(
          "SELECT private.revoke_admin($1::uuid, $2::uuid) AS result",
          [user.id, targetId],
        );
        const outcome = result.rows[0]?.result;
        if (outcome === "revoked") return { status: 200, body: { revoked: true, adminId: targetId } };
        if (outcome === "self_revoke") return err(409, "App Owner cannot revoke their own admin role");
        if (outcome === "owner_protected") return err(403, "Owner authority is protected");
        if (outcome === "admin_not_found") return err(404, "Admin not found");
        if (outcome === "forbidden") return err(403, "App Owner authority required");
        return err(500, "Unable to revoke administrator");
      }
      return err(405, "Method not allowed");
    });
  } catch (error) {
    if (error?.code === "23505") return err(409, "Authority conflict");
    if (error?.code === "23503") return err(409, "Account is still referenced");
    return err(500, "Internal server error");
  }
}
