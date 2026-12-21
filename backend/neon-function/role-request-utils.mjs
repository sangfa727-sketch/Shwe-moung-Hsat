export async function isCustomerOnlyRoleRequest(client, userId) {
  const result = await client.query(
    "SELECT role FROM public.user_roles WHERE user_id = $1::uuid ORDER BY role",
    [userId],
  );
  const roles = result.rows.map((row) => row.role);
  return roles.length === 1 && roles[0] === "customer";
}
