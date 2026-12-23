export async function getRoleRequestEligibility(client, userId, requestedRole) {
  const rolesResult = await client.query(
    "SELECT role FROM public.user_roles WHERE user_id = $1::uuid ORDER BY role",
    [userId],
  );
  const roles = rolesResult.rows.map((row) => row.role);
  // Role requests are restricted to Customer-only accounts. Existing elevated or
  // multi-role accounts must use the controlled Admin provisioning/review path.
  if (roles.length !== 1 || roles[0] !== "customer") {
    return { allowed: false, reason: "customer_role_required" };
  }
  if (roles.includes(requestedRole)) return { allowed: false, reason: "role_already_assigned" };

  const pendingResult = await client.query(
    `SELECT requested_role FROM public.role_requests
     WHERE user_id = $1::uuid AND status = 'pending'
     LIMIT 1`,
    [userId],
  );
  if (pendingResult.rows.length > 0) {
    return {
      allowed: false,
      reason: pendingResult.rows[0].requested_role === requestedRole
        ? "request_already_pending"
        : "different_request_pending",
    };
  }
  return { allowed: true, reason: null };
}
