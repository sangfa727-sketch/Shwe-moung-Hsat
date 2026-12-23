export async function assertRuntimeIdentity(pool, expectedRole = "smh_api_runtime") {
  const result = await pool.query("SELECT current_user AS role");
  if (result.rows?.[0]?.role !== expectedRole) {
    throw new Error("Database runtime role mismatch");
  }
}
