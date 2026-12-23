import { inTransaction } from "./http-utils.mjs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Propagate claims only from createAuthenticator's verified result.
 *
 * The transaction-local GUC is not a cryptographic proof to PostgreSQL:
 * any SQL-capable database role can set custom GUCs. It is suitable only as
 * a backend-verified context carrier when all SQL is parameterized and the
 * database credential is server-side. Do not treat it as protection against
 * arbitrary SQL execution or SQL injection. RLS policies using auth.uid()
 * require pg_session_jwt to be installed and this limitation to be accepted.
 */
export async function inAuthenticatedTransaction(pool, user, callback, {
  now = () => Math.floor(Date.now() / 1000),
} = {}) {
  const claims = user?.jwtClaims;
  if (!claims || typeof callback !== "function") {
    throw new Error("Verified JWT claims and transaction callback are required");
  }
  if (typeof claims.sub !== "string" || !UUID_PATTERN.test(claims.sub)
    || typeof user.id !== "string" || user.id.toLowerCase() !== claims.sub.toLowerCase()
    || typeof claims.iss !== "string" || !claims.iss
    || !(typeof claims.aud === "string"
      || (Array.isArray(claims.aud) && claims.aud.length > 0
        && claims.aud.every((item) => typeof item === "string" && item.length > 0)))
    || !Number.isSafeInteger(claims.exp) || claims.exp <= now()) {
    throw new Error("Invalid verified JWT claims");
  }

  // Forward only the claims required for identity and expiry checks.
  const context = JSON.stringify({
    sub: claims.sub.toLowerCase(),
    iss: claims.iss,
    aud: claims.aud,
    exp: claims.exp,
  });

  return inTransaction(pool, async (client) => {
    await client.query(
      "SELECT pg_catalog.set_config('request.jwt.claims', $1, true)",
      [context],
    );
    return callback(client);
  });
}
