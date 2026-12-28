const DIAGNOSTIC_SQL = `
  SELECT
    current_user AS current_user,
    session_user AS session_user,
    current_database() AS database_name,
    has_function_privilege(
      current_user,
      'private.bootstrap_primary_owner(uuid,text,text)',
      'EXECUTE'
    ) AS can_bootstrap_owner,
    has_column_privilege(current_user, 'public.user_roles', 'role', 'UPDATE')
      AS can_update_user_role,
    has_column_privilege(current_user, 'public.orders', 'total_mmk', 'UPDATE')
      AS can_update_order_total,
    has_column_privilege(current_user, 'public.orders', 'customer_user_id', 'UPDATE')
      AS can_update_order_customer,
    has_column_privilege(current_user, 'public.riders', 'is_active', 'UPDATE')
      AS can_update_rider_status
`;

function classifyConnection(connectionString) {
  if (typeof connectionString !== "string" || !connectionString) return "unknown";
  try {
    const hostname = new URL(connectionString).hostname.toLowerCase();
    return hostname.includes("-pooler") ? "pooled" : "direct";
  } catch {
    return "unknown";
  }
}

/**
 * Return an allowlisted, secret-free snapshot of the database runtime boundary.
 * Never expose this object through a public HTTP endpoint or log credentials.
 */
export async function inspectRuntimeIdentity(pool, { connectionString } = {}) {
  const result = await pool.query(DIAGNOSTIC_SQL);
  const row = result.rows?.[0];
  if (!row) throw new Error("Database runtime diagnostic returned no identity");

  return {
    currentUser: row.current_user,
    sessionUser: row.session_user,
    databaseName: row.database_name,
    connectionMode: classifyConnection(connectionString),
    privileges: {
      canBootstrapOwner: row.can_bootstrap_owner === true,
      canUpdateUserRole: row.can_update_user_role === true,
      canUpdateOrderTotal: row.can_update_order_total === true,
      canUpdateOrderCustomer: row.can_update_order_customer === true,
      canUpdateRiderStatus: row.can_update_rider_status === true,
    },
  };
}

export async function assertRuntimeIdentity(
  pool,
  expectedRole = "smh_api_runtime",
  options = {},
) {
  const diagnostic = await inspectRuntimeIdentity(pool, options);
  if (
    diagnostic.currentUser !== expectedRole
    || diagnostic.sessionUser !== expectedRole
  ) {
    throw new Error("Database runtime role mismatch");
  }
  if (
    !diagnostic.privileges.canBootstrapOwner
    || diagnostic.privileges.canUpdateUserRole
    || diagnostic.privileges.canUpdateOrderTotal
    || diagnostic.privileges.canUpdateOrderCustomer
    || diagnostic.privileges.canUpdateRiderStatus
  ) {
    throw new Error("Database runtime privilege boundary mismatch");
  }
  return diagnostic;
}
