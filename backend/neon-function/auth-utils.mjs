import { jwtVerify } from "jose";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createAuthenticator({ jwks, issuer, audience }) {
  if (!jwks || typeof issuer !== "string" || !issuer
    || typeof audience !== "string" || !audience) {
    throw new Error("JWT verification configuration is required");
  }
  return async function authenticate(request) {
    const value = request.headers.get("authorization");
    if (!value || !/^Bearer\s+/i.test(value)) return null;
    try {
      const { payload } = await jwtVerify(
        value.replace(/^Bearer\s+/i, ""),
        jwks,
        { issuer, audience, algorithms: ["EdDSA"] },
      );
      // jose validates exp when present, but JWT verification does not require the claim by default.
      // Require a bounded representation of NumericDate so a correctly signed non-expiring JWT cannot pass.
      if (!Number.isSafeInteger(payload.exp) || payload.exp <= 0) return null;
      if (typeof payload.sub !== "string" || !UUID_PATTERN.test(payload.sub)) return null;
      return {
        id: payload.sub,
        name: typeof payload.name === "string" ? payload.name : "",
        // Preserve only claims needed by the database context helper.
        jwtClaims: { sub: payload.sub, iss: payload.iss, aud: payload.aud, exp: payload.exp },
      };
    } catch {
      return null;
    }
  };
}
