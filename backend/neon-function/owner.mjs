// Owner-only authority management. App Owner remains an admin app role;
// owner authority is a separate, database-backed capability.
import { inAuthenticatedTransaction } from "./authenticated-context.mjs";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const err = (status, error) => ({ status, body: { error } });

export async function handleOwner({ pool, user, method, url, body }) {
  const path = url.pathname;
  const isAdmins = path === "/v1/owner/admins";
  const adminItem = path.match(/^\/v1\/owner\/admins\/([^/]+)$/);
  if (!isAdmins && !adminItem) return null;
  if (!user) return err(401, "Unauthorized");

  try {
    return await inAuthenticatedTransaction(pool, user, async (client) => {
      const owner = await client.query(
        "SELECT user_id FROM public.app_owner_authorities WHERE user_id = $1::uuid",
        [user.id],
      );
      if (!owner.rowCount) return err(403, "App Owner authority required");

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

      if (isAdmins && method === "POST") {
        const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
        if (!EMAIL_RE.test(email) || email.length > 254) return err(400, "Valid email required");
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          [`smh:admin-appoint-email:v1:${email}`],
        );
        const target = await client.query(
          `SELECT id, name, email FROM neon_auth."user"
           WHERE lower(email) = $1`, [email],
        );
        if (!target.rowCount) return err(404, "Neon Auth identity not found");
        const account = target.rows[0];
        if (account.id === user.id) return err(409, "App Owner is already an administrator");
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          [`smh:user-role:v1:${account.id}`],
        );
        const existing = await client.query(
          "SELECT role FROM public.user_roles WHERE user_id = $1::uuid",
          [account.id],
        );
        if (existing.rowCount) {
          return existing.rows[0].role === "admin"
            ? err(409, "Account is already an administrator")
            : err(409, "Account already has another application role");
        }
        await client.query(
          `INSERT INTO public.profiles(user_id, display_name)
           VALUES ($1::uuid, $2)
           ON CONFLICT (user_id) DO NOTHING`,
          [account.id, typeof account.name === "string" && account.name.trim() ? account.name.trim() : email],
        );
        await client.query(
          "INSERT INTO public.user_roles(user_id, role, granted_by) VALUES ($1::uuid, 'admin', $2::uuid)",
          [account.id, user.id],
        );
        await client.query(
          `INSERT INTO public.admin_authority_audit(actor_user_id, target_user_id, action, details)
           VALUES ($1::uuid, $2::uuid, 'admin_appointed', jsonb_build_object('email', $3::text))`,
          [user.id, account.id, email],
        );
        return { status: 201, body: { admin: { id: account.id, name: account.name, email: account.email, isOwner: false } } };
      }

      if (adminItem && method === "DELETE") {
        const targetId = adminItem[1];
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetId)) {
          return err(400, "Invalid admin id");
        }
        if (targetId === user.id) return err(409, "App Owner cannot revoke their own admin role");
        const targetOwner = await client.query(
          "SELECT user_id FROM public.app_owner_authorities WHERE user_id = $1::uuid",
          [targetId],
        );
        if (targetOwner.rowCount) return err(403, "Owner authority is protected");
        const removed = await client.query(
          "DELETE FROM public.user_roles WHERE user_id = $1::uuid AND role = 'admin' RETURNING user_id",
          [targetId],
        );
        if (!removed.rowCount) return err(404, "Admin not found");
        await client.query(
          `INSERT INTO public.admin_authority_audit(actor_user_id, target_user_id, action)
           VALUES ($1::uuid, $2::uuid, 'admin_revoked')`,
          [user.id, targetId],
        );
        return { status: 200, body: { revoked: true, adminId: targetId } };
      }
      return err(405, "Method not allowed");
    });
  } catch (error) {
    if (error?.code === "23505") return err(409, "Authority conflict");
    if (error?.code === "23503") return err(409, "Account is still referenced");
    return err(500, "Internal server error");
  }
}
