# Signed Transaction Context — PostgreSQL Verifier Contract

**Status:** Source/design contract only. This document is not executable SQL and does not authorize database changes.
**Target:** Neon Development only, after separate approval.
**Related:** `RLS_CONTEXT_INTEGRITY_DESIGN.md`, `RLS_IMPLEMENTATION_BLUEPRINT.md`.

## 1. Canonical envelope

The only accepted wire format is:

`v1.<key-id>.<payload-base64url>.<mac-base64url>`

- Exactly four dot-separated segments; no whitespace, padding, alternate encodings, or trailing data.
- `key-id`: 1–32 ASCII characters matching `[A-Za-z0-9_-]`; it is authenticated because it is part of the MAC input.
- Payload: canonical, unpadded base64url of UTF-8 bytes containing exactly one JSON array:
  `[1,"<subject-uuid>",<issued-at>,<expires-at>,"<audience>","<nonce-uuid>"]`
- MAC: canonical, unpadded base64url of exactly 32 bytes.
- MAC algorithm: HMAC-SHA-256.
- Exact MAC input bytes (UTF-8): `v1.<key-id>.<payload-base64url>`.
- Maximum envelope length: 2,048 ASCII characters.

The JSON array has exactly six elements and fixed types/order. No objects, duplicate keys, extra fields, nulls, or alternate numeric forms are accepted. The verifier must validate the decoded UTF-8 and canonical payload representation, not merely parse permissive JSON.

## 2. Canonical field rules

- Version element must be integer `1`.
- Subject and nonce must be canonical lowercase UUID strings. The UUID parser must reject non-canonical spellings and normalize nothing.
- `issued-at` and `expires-at` must be non-negative integral Unix seconds within PostgreSQL's safely representable integer range; reject decimals, exponent notation, strings, and overflow.
- Audience must match `[A-Za-z0-9._:-]{1,160}`. This intentionally excludes JSON-escaping characters so the canonical JSON byte sequence can be reconstructed unambiguously. The Function signer must enforce the same restriction before verifier integration.
- Lifetime must satisfy `1 <= expires-at - issued-at <= 60` seconds.
- Reject future-issued tokens beyond a documented clock-skew allowance (initial proposal: 5 seconds); reject expired tokens using the database clock on every verification.
- Audience must exactly equal the one configured for this database/function environment. Development and Production audiences must differ.

## 3. Verification algorithm and fail-closed behavior

The future verifier accepts one envelope and returns either one verified subject UUID (plus only explicitly approved minimal metadata) or NULL/denial. It must:

1. Reject NULL, empty, non-ASCII, oversized, malformed, or non-canonical envelope input before expensive work.
2. Split into exactly four segments and validate version/key-id/base64url alphabets and lengths.
3. Decode payload and MAC with strict canonical base64url round-trip checks.
4. Parse the payload with strict type/cardinality checks, then reconstruct the exact canonical JSON bytes and require byte-for-byte equality with the decoded payload.
5. Resolve the key ID only from the protected key store; unknown IDs fail closed.
6. Compute `pgcrypto.hmac(convert_to('v1.' || key_id || '.' || payload_segment, 'UTF8'), key_bytes, 'sha256')` and compare against the decoded MAC.
7. Validate subject, nonce, audience, issue/expiry timestamps, and maximum lifetime. Do not trust claims until every check succeeds.
8. Return no detailed error distinction to the runtime caller. Malformed, unknown-key, bad-MAC, wrong-audience, expired, and verifier-internal failures all deny.

No fallback to `app.user_id`, raw JWT claims, request parameters, or unverified GUC values is permitted.

## 4. Key custody and SQL privilege model

- Use a dedicated schema not writable by the runtime role.
- Store only the active and one explicitly approved previous key during a bounded rotation overlap.
- Key bytes must be high entropy (at least 256 bits); never store a base64url text key where an accidental SELECT could expose it.
- Key-store owner and verifier owner must be dedicated NOLOGIN roles, separate from `smh_api_runtime` and migration/admin roles.
- Runtime role receives EXECUTE only on the narrow verifier entry point. It receives no schema/table access to the key store and no EXECUTE on key-returning, generic HMAC, or diagnostic helpers.
- Verifier is SECURITY DEFINER only if required for protected key lookup; fix `search_path` to `pg_catalog` (and schema-qualify all non-catalog references), revoke PUBLIC EXECUTE, and grant only the exact runtime role.
- Audit ownership, function ACLs, default privileges, extension namespace/ACLs, and indirect call paths together. A SECURITY DEFINER wrapper alone is not sufficient.
- Never expose a general-purpose HMAC oracle or raw key bytes. The verifier accepts only the fixed envelope contract.

## 5. Cryptographic comparison limitation

PostgreSQL/pgcrypto provides HMAC generation, but ordinary SQL `bytea = bytea` comparison does not provide a documented constant-time guarantee. Do not claim constant-time verification if using that comparison. Before implementation, explicitly accept and document this residual timing risk or select a vetted constant-time verification primitive that can be installed and audited without exposing key material. Do not write custom cryptography in SQL.

Regardless of comparison strategy: keep the endpoint authenticated, rate-limited, non-public at the database layer, return generic denial behavior, and never expose timing-sensitive detailed diagnostics.

## 6. Rotation, replay, and transaction semantics

- Signer emits only the active key ID.
- Verifier accepts only active plus one previous key ID during a fixed, short overlap; previous key is removed after all Functions are confirmed on the active key.
- Nonce is correlation metadata only. This contract does not prevent replay. One-time replay prevention requires a separate protected nonce-consumption table and atomic consume operation, with explicit write/contention analysis and approval.
- Verify on every policy/helper use; never cache a verified subject in a session-level setting.
- The envelope is placed in a transaction-local GUC using `set_config(..., true)`; all protected SQL must run on that same transaction client.
- Missing/invalid context denies protected reads and writes. Pool reuse A→B must not retain prior identity.

## 7. Required test gates before Development application

- Valid known-answer HMAC vector agrees between Node signer and PostgreSQL verifier.
- Mutated version, key ID, payload, subject, audience, timestamps, nonce, and MAC all deny.
- Non-canonical base64url, malformed UTF-8/JSON, extra array elements, wrong JSON types, oversized envelope, and numeric overflow deny.
- Expired, future-issued, too-long lifetime, wrong environment audience, unknown key ID, and missing context deny.
- Runtime role cannot read/modify key storage, replace verifier, call helper internals, or perform DDL/role changes.
- Raw `app.user_id` and caller-selected UUID cannot grant identity.
- Active/previous rotation overlap and previous-key retirement behave exactly as specified.
- Two-user real Auth integration and same-physical-connection A→B reuse tests pass.
- Verifier errors fail closed without leaking key IDs, key bytes, signatures, or detailed cryptographic failure reasons.

## 8. Explicit non-actions and approval gate

No verifier SQL, secret table, key provisioning, extension change, grant, RLS policy, backfill, Function environment variable, migration application, deployment, or Production operation is authorized by this design. Prepare and review source artifacts first. Obtain explicit approval for the exact Development DDL, secret provisioning, grants, and runtime configuration before applying any of them.

## 5.1 Evaluated alternative — Neon `pg_session_jwt` (2026-12-22)

The Neon-native `pg_session_jwt` extension is a candidate worth evaluating, but it is **not approved as a drop-in replacement** for the signed-context verifier in this project.

Documented constraints from the Neon extension guide and upstream README:

- In JWK-validation mode, the JWK is supplied at PostgreSQL connection startup; the JWT is then initialized with `auth.jwt_session_init(jwt)`.
- The extension validates the JWT signature and `exp`, and requires an integer `jti`.
- The current Neon Managed Better Auth JWT guide's example payload documents `iat`, user metadata, `id`, `sub`, integer `exp`, `iss`, and `aud`, but does not show `jti`. This is evidence of a potential incompatibility, **not proof** that every issued token omits `jti`; the actual Development token's sanitized claim set remains unverified. The same guide specifies `iss` and `aud` as the Auth URL origin.
- Within one database backend session, each initialized token must have a strictly higher `jti` than the previous token. A normal pooled/serverless connection lifecycle must therefore be tested for monotonicity, reconnects, and backend reuse.
- The no-JWK `request.jwt.claims` fallback is a forgeable PostgreSQL setting and is explicitly unsuitable as an identity trust boundary for this Function architecture.
- Neon documentation says the extension is automatically installed when Neon Data API is enabled; it must not be manually installed. Enabling Data API is a separate platform/configuration change and is not authorized by this document.

Project-specific gate:

1. Capture only sanitized claim names and JSON types from a real Development Neon Managed Auth session; never log, commit, or display token bytes or secret values.
2. Verify whether the actual Managed Auth access token contains an integer `jti` and whether its values satisfy the extension's strictly increasing per-backend requirement. Do not infer this from another Neon Auth product or a third-party OAuth token.
3. Verify the supported way to supply the JWK at connection startup through the actual Neon Function database driver/pool. Do not assume a session-level SQL setting can safely substitute for startup configuration.
4. Test two distinct users, repeated token initialization, pool reuse, reconnects, expiry, wrong issuer/audience, and fail-closed behavior using a disposable Development child branch and non-production test identities.
5. Confirm extension version/provenance and Neon-supported setup before any enablement or configuration change.

**Decision:** Until every gate above is demonstrated, do not adopt `pg_session_jwt` for RLS identity, do not enable Neon Data API merely as a way to install or manually use this extension, and do not relax the HMAC constant-time requirement. The existing signed-context envelope remains design-only and must not be treated as database-authenticated identity. No extension, Data API, Auth, DDL, grant, Function, or Production change was made by this assessment.

## 5.2 Additional blocker — Neon Functions pooled connection compatibility (2026-12-23)

A source inspection of this repository's `backend/neon-function/index.mjs` confirms that the Function creates its `pg.Pool` with `process.env.DATABASE_URL`. The active Development Function deployment #43 currently has only `DATABASE_URL`, `NEON_AUTH_BASE_URL`, and `NEON_AUTH_JWKS_URL` configured; no `DATABASE_URL_UNPOOLED` is configured.

The Neon Functions runtime contract identifies `DATABASE_URL` as pooled and `DATABASE_URL_UNPOOLED` as direct. The official `pg_session_jwt` extension guide requires the JWK at connection startup and specifically says the pooled connection string rejects `pg_session_jwt.jwk`. Therefore, the current Function pool configuration is **not compatible with the documented JWK setup as-is**.

This is an additional independent gate beyond the unresolved `jti` claim shape. Any future direct-connection design must test per-isolate connection counts, pool sizing, concurrent Function isolates, reconnect behavior, and transaction-local identity isolation before adoption. Do not silently switch the Function from pooled to direct connections, and do not assume setting the JWK as a later SQL/GUC command is equivalent to the required startup configuration.

Sources:
- Neon `pg_session_jwt` guide: https://neon.com/docs/extensions/pg_session_jwt
- Neon Functions environment variables: https://neon.com/docs/compute/functions/environment-variables

No Function connection setting, deployment, extension, Data API, database schema, grant, RLS, Auth, or Production change was made by this assessment.

## 5.3 Neon Data API — not selected for the current Function architecture (reviewed 2026-12-23)

The earlier proposal to use Neon Data API as an RLS gateway is **superseded and should not be pursued for the current application architecture**.

The current application is a custom Neon Function API using the Node.js `pg` driver and a server-side pooled PostgreSQL connection. It is not using PostgREST or a browser-side `supabase-js` database client that needs compatibility. The current Neon agent guidance positions Data API as a compatibility/migration path for existing PostgREST or Supabase database-client applications, not as the default authorization gateway for a new Function-backed application.

Consequently:
- Do not enable Data API merely to obtain `authenticated` roles, `auth.uid()`, or an alternate route to RLS.
- Do not add a Data API HTTP hop between the existing Function and PostgreSQL without a separately demonstrated requirement and architecture review.
- Do not expose the database directly to the browser. The browser continues to call the existing Function API.
- If a future product decision introduces a real PostgREST/Supabase database-client compatibility requirement, reassess Data API then as a separate, explicitly approved architecture change.

**Preferred current direction:** retain Neon Function as the sole public business API and retain its existing PostgreSQL access path. Implement route-level authorization in the Function using the verified Managed Better Auth JWT subject, current database role/membership/capability state, parameterized SQL, and bounded transactions. Keep the runtime role least-privileged and operational routes disabled until their complete authorization and adversarial test suites pass.

This direction does **not** solve the separate database-side identity-context problem. A custom GUC is forgeable by a SQL role that can issue arbitrary SQL, and the Function must not treat a caller-supplied UUID or unverified claim as database-authenticated identity. The HMAC verifier still has an unresolved constant-time comparison requirement; `pg_session_jwt` still has the documented pooled-connection/JWK startup incompatibility and unverified Managed Auth `jti` compatibility. Do not implement RLS policies that rely on either unresolved mechanism. Continue evaluating a Neon-supported, pool-compatible way to establish database-verifiable request identity, or explicitly document and approve a threat model in which Function authorization plus least-privilege database access is the primary boundary and RLS is not yet enabled.

No Data API, extension, Auth, Function, DDL, grant, RLS, or Production change was made by this review. The previous Data API proof-of-concept checklist is withdrawn for the current architecture; it must not be interpreted as an implementation task or authorization.
