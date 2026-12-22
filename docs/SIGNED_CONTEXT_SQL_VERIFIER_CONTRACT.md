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

## 5.3 Alternative worth testing — Neon Data API as a server-side RLS gateway (2026-12-23)

A separate possibility is to retain the existing Neon Function as the public application API, but have it call the Neon Data API over HTTPS for user-scoped database operations, forwarding the user's already-verified Managed Better Auth bearer JWT. This is **not** the same as exposing direct browser-to-database access, and it does not require changing the Function's existing pooled PostgreSQL connection for unrelated internal operations. The Data API would independently validate the JWT using the configured Neon Auth/JWKS integration and apply PostgreSQL role privileges and RLS.

Relevant documented behavior:

- Neon Data API supports Managed Better Auth and is available on all Neon plans without a separate Data API charge; its database queries still consume compute and network transfer.
- Managed Better Auth issues the `role: authenticated` claim; Data API uses that claim to select the PostgreSQL role, and `sub` supplies the identity used by `auth.user_id()` / `auth.uid()`.
- Data API requests are authorized only by PostgreSQL GRANTs and RLS. With RLS disabled, an authenticated role with table grants can read all rows. The API itself is not an additional permission layer.
- Data API supports CRUD and RPC. A single database function invoked through RPC is a candidate for preserving atomic multi-step business operations.
- Data API's JWT/JWKS validation does not check the provider's live session state. A token issued before sign-out or revocation can remain usable until expiry; sensitive actions needing immediate revocation require a separate server-side session check.
- The Data API can be provisioned with `add_default_grants: false`; this avoids automatically granting broad read/write access to all public tables. Its exposed schema list can also be restricted.

Read-only Development findings on 2026-12-23:

- Data API is currently **disabled** for `shwe_mong_hsat`.
- Roles `authenticated`, `anonymous`, and `authenticator` are not currently present in the queried Development database catalog.
- The current runtime role has only the existing narrow SELECT table grants on `profiles`, `role_requests`, and `user_roles`; no authenticated Data API grants were found.
- All 18 public application tables currently have RLS disabled and FORCE RLS disabled. Therefore the database is **not safe to expose through Data API now**.

Proposed isolated proof-of-concept gates (no action authorized yet):

1. Use only a disposable Development child branch and explicit approval before enabling Data API there. Configure Managed Better Auth and `add_default_grants: false`; do not enable broad default grants.
2. Prefer exposing a dedicated `api` schema containing only reviewed RPC entry points, rather than exposing every table in `public`. Confirm schema exposure, function EXECUTE privileges, underlying table/column privileges, and RLS semantics before writing any SQL.
3. Keep the browser talking to the existing Function API. The Function forwards the end-user JWT to the Data API; never place a database owner/runtime connection string or privileged service token in the browser.
4. Implement only a minimal profile/role-request proof first. Use invoker-safe RPC functions where possible, subject-bound RLS policies, and narrowly scoped grants. Any SECURITY DEFINER function must have a fixed search_path, a non-login owner, explicit subject checks, and an audited ACL.
5. Prove that invalid signatures, wrong issuer/audience, wrong subject, missing role claim, expired tokens, cross-user reads/writes, and unauthorized RPC calls all fail closed. Test two distinct users and transaction atomicity.
6. Confirm logout/revocation semantics; keep the Function's own session checks for operations requiring immediate revocation.
7. Run Data API security advisors and inspect actual GRANT/RLS catalogs before considering any production design.

**Current decision:** Data API is the strongest alternative to prototype before changing the existing pooled Function connection or implementing custom SQL HMAC verification. It is not approved for enablement yet. Do not enable it on Development or Production, create roles/schema/functions, add grants or RLS, change Function code/configuration, deploy, or merge without separate explicit approval. The current application remains on its existing API/DB path and all operational routes remain disabled.
