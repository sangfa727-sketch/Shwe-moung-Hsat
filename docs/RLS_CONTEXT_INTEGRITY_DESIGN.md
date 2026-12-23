# RLS Context Integrity Design — Signed Transaction Context

**Status:** Security design only; no database or runtime changes.  
**Applies to:** Future Neon Development RLS implementation.  
**Prerequisite:** Review together with `docs/RLS_IMPLEMENTATION_BLUEPRINT.md`.

## 1. Decision

Do not use a plain PostgreSQL custom setting such as `app.user_id` as the authorization identity. A role able to execute arbitrary SQL can set a custom GUC to another user's UUID. Instead, a future RLS implementation should validate a short-lived, signed context envelope and derive the effective subject only from its verified payload.

A custom GUC may carry the envelope, but its contents are untrusted until a database-side verifier validates its signature, expiry, audience, and format. RLS predicates must consume only the verifier's validated identity result, never a raw GUC value.

This is a proposed architecture, not an implementation authorization.

## 2. Trust flow

1. Function verifies the Neon Auth JWT (signature, issuer, expiry, UUID `sub`).
2. Function creates a compact context envelope containing at minimum:
   - version;
   - verified subject UUID;
   - issued-at and expiry;
   - audience identifying this application/database;
   - unique request identifier or nonce.
3. Function signs the canonical envelope using HMAC-SHA-256 with a dedicated context-signing key.
4. Function starts a DB transaction and places the signed envelope into a transaction-local setting.
5. RLS helper validates the signature and claims using a secret unavailable to `smh_api_runtime`.
6. Only the validated subject and request metadata are exposed to policy predicates.
7. Transaction commits/rolls back; transaction-local context disappears.

Never accept a client-provided envelope, subject, signature, or signing key. Never derive the envelope subject from request body, URL, localStorage, or unverified JWT claims.

## 3. Key custody and verifier constraints

- Use a dedicated high-entropy key, separate from Neon Auth secrets, `DATABASE_URL`, and other API credentials.
- The Function receives the signing key only through a server-side secret store/environment variable. It must never be bundled into frontend assets, logs, error responses, or Git.
- The database verifier reads the matching verification key from a protected secret store/table that `smh_api_runtime` cannot SELECT, INSERT, UPDATE, DELETE, or otherwise inspect.
- The verifier must be a narrowly scoped `SECURITY DEFINER` function owned by a dedicated non-login owner, not by the runtime role.
- Fix `search_path`, schema-qualify referenced objects, revoke PUBLIC EXECUTE, grant only the minimum required execution, and avoid dynamic SQL.
- The verifier returns only a validated subject UUID and minimal claims; it must not return the secret or raw key material.
- Use constant-time MAC comparison where the selected implementation permits it. Do not implement custom cryptography in application SQL.
- Pin the accepted algorithm and envelope version. Reject unknown versions, malformed encoding, duplicate/ambiguous JSON keys, oversized envelopes, wrong audience, expired tokens, future-issued tokens outside a small clock-skew allowance, and invalid UUIDs.
- Rotate keys with a documented overlap window: verifier accepts active and previous key IDs during a short transition; signer emits only the active key; remove previous key after rollout verification.
- Do not log signed envelopes or signatures. Treat them as bearer credentials.

## 4. Replay and lifetime

- Keep envelope lifetime very short (target 30–60 seconds) and bind it to the expected database/application audience.
- Generate a unique request identifier; if strict one-time replay prevention is required, store/consume a nonce in a protected table within the same transaction. This adds write and contention cost and requires separate design.
- A signed context copied from an active transaction can at most assert the same verified subject until expiry; it cannot be modified to another subject without the signing key.
- The verifier must check expiry on every use, not merely when the GUC is first set.
- Ensure server clocks are synchronized and define a small explicit clock-skew tolerance.

## 5. SQL injection and privilege boundary

Signed context integrity reduces the ability of arbitrary SQL to forge another subject, but does not make SQL injection acceptable:
- Parameterize every query and prohibit generic SQL execution endpoints.
- Prevent an attacker from extracting a valid signed envelope from the current request context through injection or logging.
- Keep runtime grants narrow and avoid granting access to secrets, verifier internals, migration objects, or unrelated operational tables.
- Test SQL injection against every query-building path.
- Audit all SECURITY DEFINER functions, including indirect function calls and default PUBLIC privileges.
- A compromised Function process or leaked signing key can mint arbitrary contexts; protect Function secrets and deployment access accordingly.

RLS is defense in depth, not a substitute for safe query construction, least privilege, or application action authorization.

## 6. Alternatives considered

| Approach | Assessment |
|---|---|
| Plain `app.user_id` GUC | Rejected as sole identity proof; forgeable by SQL role |
| Trust JWT role/user claims copied directly into GUC | Rejected; client/SQL can forge the setting and claims may be stale |
| Separate database login per end user | Strong role separation but operationally expensive and incompatible with simple shared connection pooling at current scale |
| Signed short-lived context + protected DB verifier | Preferred candidate; requires careful key custody, verifier audit, rotation, and integration tests |
| Bypass RLS and enforce only in API | Rejected for multi-tenant operational data; loses database defense-in-depth |

## 7. Required tests before implementation

- Valid signature and matching audience returns the expected UUID.
- Altered subject, payload, signature, audience, key ID, or version is rejected.
- Expired and future-issued envelope is rejected.
- Malformed UUID, oversized token, invalid encoding, and ambiguous payload are rejected.
- Missing context returns no protected rows and rejects protected writes.
- Runtime role cannot read key material or call privileged verifier internals.
- Runtime role cannot change verifier function, secret storage, or key permissions.
- A user cannot set a raw `app.user_id` GUC and gain access.
- Pool reuse between two users does not retain the previous signed context.
- A copied envelope cannot be modified to another identity; replay behavior matches the chosen nonce policy.
- Function JWT verification and context signing are tested end-to-end using a real Development Auth test account.
- Key rotation works without accepting an unbounded set of old keys.
- SQL injection tests confirm user-controlled input cannot read or replace the signed context.

## 8. Approval boundary

This document does not authorize creation of secret tables, verifier functions, extensions, keys, environment variables, grants, RLS policies, migrations, or runtime changes. Those require a separate implementation plan and explicit approval for Development changes. Production remains untouched.


## 9. Implementation preflight — source review (2026-12-22)

The current repository source and Neon provisioning runbook were reviewed before implementation. The following details must be treated as explicit design constraints:

1. **Existing cryptographic dependency:** `db/migrations/0001_core_schema.sql` already declares `CREATE EXTENSION IF NOT EXISTS pgcrypto`. This makes PostgreSQL's HMAC primitive a plausible verifier implementation, but it does not prove that the extension is installed in every target branch or establish the extension function's schema/ACL. A clean-branch rehearsal must verify the actual extension namespace, owner, and execute privileges. Do not add another extension or mutate a live branch as part of this design review.
2. **Canonical envelope format:** Prefer a strictly parsed, versioned, bounded binary-safe format with a fixed field order over signing arbitrary JSON. If JSON is retained, the exact UTF-8 bytes must be signed before parsing, duplicate keys must be rejected, and the verifier must not reserialize JSON and assume it is equivalent. The key identifier must be part of the authenticated bytes.
3. **Verifier contract:** The database verifier should accept only the envelope and return a subject only on complete verification. It must validate the exact algorithm, version, key ID, audience, UUID syntax, issued-at/expiry window, maximum envelope size, and MAC. It must not expose a general-purpose "verify arbitrary payload" interface or return key material.
4. **Secret storage boundary:** The runtime role must not be able to read or mutate the verification-key store. The verifier's owner, key-store owner, schema, function ACL, extension function ACL, and indirect execution paths must be inspected together. A SECURITY DEFINER wrapper is not sufficient if the runtime can call an exposed helper that returns the key or MAC oracle.
5. **Transaction propagation:** Introduce one shared authenticated-transaction helper. It must verify the JWT first, sign the context server-side, begin a transaction, set the envelope with transaction-local semantics on that exact checked-out client, and run every protected statement on that same client. Rollback and release must occur on all error paths. Never set the context through `pool.query()` or a separate connection.
6. **Current route coverage:** `PATCH /v1/me`, `GET /v1/me`, and `POST /v1/role-requests` are the only authenticated database routes in the current Function source. All three must be migrated to the shared helper in one coherent change before any RLS policy depends on the context. The profile routes already use `inTransaction`; that is necessary but not yet sufficient.
7. **Customer-role helper:** `public.ensure_customer_role(uuid)` remains caller-argument based in current source. It must not be treated as safe merely because the API passes the verified JWT subject. Its future replacement must consume only the database-verified transaction subject and must not accept a caller-selected UUID.
8. **Key rotation and replay:** Define active/previous key IDs and a bounded overlap before writing code. The signer emits only the active key; verifier accepts only the explicitly configured active and previous keys. A nonce is correlation metadata unless a protected atomic nonce-consumption design is separately approved; do not claim replay prevention without implementing it.
9. **Failure behavior:** Missing or invalid context, unknown key ID, verifier error, expired context, and malformed envelope must fail closed. There must be no fallback to raw GUC values, JWT role claims, or request-provided identity.
10. **Approval boundary:** This review is source/documentation-only. It does not authorize creating key storage, changing extension state, adding verifier functions, changing grants, setting Function secrets, applying migrations, enabling RLS, deploying a Function, or touching Production. Each Development database/secret/runtime mutation still requires separate explicit approval.

### Required implementation order

- Finalize the byte-level envelope specification and verifier SQL contract.
- Prepare signer/verifier code and SQL migration artifacts without applying them to a database.
- Add unit tests for canonical encoding, tampering, expiry, audience, key rotation, malformed input, and size limits.
- Add transaction integration tests proving same-client context propagation, rollback cleanup, and A-to-B pool reuse isolation.
- Prepare a disposable Development-branch execution plan and catalog assertions.
- Request explicit approval for the exact Development DDL, secret provisioning, grants, and runtime configuration before applying anything.
- Only after those gates pass, implement the customer-role helper replacement and RLS policies, followed by adversarial multi-user/multi-shop tests.


## 10. Source-only signer prototype (2026-12-22)

Added `backend/neon-function/signed-context.mjs` and `backend/neon-function/signed-context.test.mjs` on the PR branch.

The prototype currently:
- Uses Node's built-in HMAC-SHA-256 implementation; no new runtime dependency.
- Requires a base64url signing key of at least 256 bits, a constrained key ID, an explicit audience, and a lifetime no greater than 60 seconds.
- Encodes a fixed-order versioned payload containing subject UUID, issued-at, expiry, audience, and request nonce; the exact version/key-ID/payload bytes are MACed.
- Provides a transaction wrapper that places the envelope in `app.signed_context` using parameterized `set_config(..., true)` on the same checked-out client used by the callback.
- Tests deterministic signature bytes, invalid configuration/subject/clock/nonce, same-client propagation, rollback on setup failure, and envelope-size rejection.

**Not integrated into API routes and not authorization-ready.** No signing-key environment variables have been configured; no database verifier/key store/RLS policy exists; no route currently consumes the envelope. The custom GUC remains forgeable and must not be used as identity proof. The prototype is a source-level building block only. Before integration, the SQL verifier must be implemented and independently reviewed, key provisioning must be approved, and the complete JWT-to-transaction-to-RLS integration suite must pass.

Known test boundary: the current tests validate the Function-side envelope bytes and transaction plumbing only. They do not prove PostgreSQL can parse and verify the exact envelope, key isolation, key rotation, replay handling, or RLS enforcement.


## 11. Follow-up signer hardening and verifier feasibility gate (2026-12-22)

The source-only signer was tightened to:
- Restrict audience values to the same ASCII alphabet and 1–160 character bound as the verifier contract.
- Normalize both subject and nonce UUIDs to lowercase before encoding.
- Reject an expiry value that overflows JavaScript's safe-integer range.
- Add regression cases for noncanonical audience values, uppercase nonce normalization, and expiry overflow.

A database verifier has deliberately **not** been implemented yet. Two issues remain design gates:

1. PostgreSQL `pgcrypto.hmac` supplies the required HMAC primitive, but the ordinary SQL byte comparison has no documented constant-time guarantee. The team must either select and independently audit a vetted constant-time verification primitive available in the target Neon PostgreSQL environment, or explicitly accept the residual timing risk with a threat-model decision. Do not invent a SQL cryptographic comparison routine.
2. The proposed strict JSON payload must be parsed without accepting duplicate keys, alternate numeric spellings, invalid UTF-8, or noncanonical base64url. A viable implementation must compare the original decoded payload bytes against a canonical reconstruction from strictly validated typed fields. PostgreSQL `jsonb` alone is insufficient as a duplicate-key detector because normalization can discard duplicate-key distinctions; do not rely on a permissive cast alone.

The next safe deliverable is a source-only verifier feasibility spike with known-answer vectors and parser edge-case tests, not a live migration. Any verifier SQL must be reviewed for timing behavior, key custody, function ACLs, extension namespace/privileges, and fail-closed error handling before it can be proposed for Development.

No database, secret, grant, RLS, Function configuration, deployment, or Production changes were performed.


## 12. Development catalog feasibility check (read-only, 2026-12-22)

A read-only catalog inspection was performed on Neon Development branch `br-cool-grass-bid0kcxw`, database `shwe_mong_hsat` (PostgreSQL 17). No SQL writes or privilege changes were performed.

Observed facts:

1. `pgcrypto` is installed in the `public` schema. The extension owner is `shwe_mong_hsat_app`; the extension member functions are owned by `cloud_admin`.
2. The `public` schema grants `USAGE` to `smh_api_runtime`, but not `CREATE`.
3. The two `pgcrypto.hmac` overloads are executable by `smh_api_runtime`. Their catalog ACL is NULL, which means PostgreSQL default function privileges apply; this is not evidence that the runtime can read any separately protected key store.
4. The targeted catalog search found no public function with a name indicating a constant-time/secure/timing comparison primitive. This limited name-based search is not proof that no such primitive exists in every installed extension or in the server binary.
5. The installed HMAC primitive is therefore available, but the target branch has not demonstrated an independently vetted constant-time MAC comparison function. Ordinary `bytea = bytea` remains an unverified timing boundary.

### Feasibility decision

**Do not implement or apply the PostgreSQL verifier yet.** The current catalog evidence does not identify an approved constant-time comparison primitive. Do not substitute a hand-written PL/pgSQL byte loop, digest trick, or other custom SQL cryptography. A source-side Node `timingSafeEqual` check would not solve the database trust boundary because RLS must independently validate the context inside PostgreSQL.

Before proposing verifier SQL, perform a deeper read-only review of Neon-supported extensions/server capabilities and obtain an explicit threat-model decision on any residual timing exposure. If no vetted in-database primitive is available, the architecture must be redesigned so the database authorization boundary does not depend on a timing-sensitive MAC comparison; do not silently accept that risk.

This feasibility check is read-only evidence only. No verifier, key store, secret, grant, RLS policy, Function configuration, migration, deployment, or Production change was made.


## 13. Native Neon `pg_session_jwt` alternative — source review (2026-12-22)

A promising alternative to the custom HMAC envelope was found during the read-only Development catalog review: Neon publishes `pg_session_jwt`, an extension that validates JWT signatures in PostgreSQL using a configured Ed25519 JWK. The Development branch reports `pg_session_jwt` default version `0.5.0` as available, but `installed_version` is NULL. **The extension has not been installed or configured.**

Source review of upstream `neondatabase/pg_session_jwt` main (Cargo package version 0.5.0) found:

1. Signature validation uses Rust `ed25519_dalek::VerifyingKey::verify_strict`, rather than SQL `bytea` equality. This is a materially better cryptographic verification candidate than the proposed pgcrypto HMAC comparison, subject to independent review of the pinned release and its dependency/build provenance.
2. The JWK GUC is registered with PostgreSQL `GucContext::Backend`; it is intended to be supplied at connection startup, not changed through ordinary SQL `SET`. The JWT GUC is `Userset`, and the extension validates the supplied JWT against the configured public key.
3. The fallback `request.jwt.claims` mode is explicitly unsafe for an untrusted SQL client because it is a regular user-settable GUC. It must never be used as the authorization source for this Function/runtime architecture.
4. The inspected source requires `jti` to be a signed 64-bit integer and strictly greater than the previous JTI held in backend-local state. This is a significant compatibility gate: current Better Auth OAuth token source emits a random string JTI, but the exact token format issued by this project's Managed Better Auth configuration has not been captured or verified. Do not assume compatibility.
5. The inspected validation path checks the Ed25519 signature and time claims (`nbf`/`exp`), and applies the integer/monotonic JTI rule. It does not visibly enforce the exact expected `iss` or `aud`; policies or a trusted wrapper must enforce exact issuer and audience checks independently before identity is trusted.
6. The JWK is cached per backend process/thread. Key rotation therefore needs a tested connection-pool lifecycle and overlap plan; updating a remote JWKS alone will not refresh an already initialized backend's cached key.
7. Upstream labels the extension actively developed and its API subject to change. Pin the exact release/source commit and audit tests, dependencies, configuration semantics, failure behavior, and Neon PG17 build before any adoption.

### Decision and next feasibility gate

Treat `pg_session_jwt` as the leading candidate for a controlled prototype, **not as approved for production authorization**. Before any extension installation or database change, complete a source-only compatibility report and test plan covering:

- A real, non-production Neon Managed Better Auth access token's claim shape, with secrets/token bytes excluded from logs and artifacts; verify `jti` type, `iss`, `aud`, `exp`, `nbf`, `sub`, and signing algorithm.
- Exact pinned extension source/version and whether its monotonic integer JTI rule is compatible with the real token issuer and pooled connection reuse.
- Whether Neon Function's actual PostgreSQL driver can set the Backend-context JWK at connection startup safely and consistently, without allowing untrusted clients to choose the trust key.
- Exact issuer/audience enforcement, token-type separation, expiry behavior, key rotation, connection reuse, invalid-token fail-closed behavior, and two-user tenant-isolation adversarial tests.
- Least-privilege execution grants for extension functions and protection against falling back to user-settable claims.

If the actual Managed Better Auth token does not satisfy the extension's JTI contract, do not patch around it by trusting unsigned claims or weakening validation. Evaluate an upstream-supported compatibility change or a separate vetted verifier architecture. No extension installation, GUC configuration, DDL, grants, RLS, Function configuration, deployment, or Production change is authorized or performed by this design note.


### Upstream test-suite compatibility note

A read-only review of upstream `tests/pg_session_jwt.rs` confirms that its JTI fixtures are integer sequences (`1`, `2`, `3`) and that the negative test rejects a lower JTI after a higher one. The test harness deliberately runs tests single-threaded to avoid concurrent update failures. This reinforces that a normal Better Auth random-string `jti` is not accepted by the inspected implementation as-is. It also means backend/thread affinity and pool reuse must be tested explicitly; the extension's JTI state is backend-local, not a durable global replay ledger. These upstream tests do not establish issuer/audience enforcement, JWKS rotation behavior, or safe startup-key custody for this application's driver.


### Managed Better Auth token contract clarification (source-only, 2026-12-22)

A follow-up review of the current Neon Managed Better Auth documentation identified an important token-type distinction that must be preserved in this investigation:

1. The application uses the Managed Better Auth session JWT obtained through the Managed SDK token flow / `set-auth-jwt` response header. Neon documents these signed-in-user JWTs as EdDSA-signed and approximately 15 minutes in lifetime. The token must contain a `sub` for Neon RLS identity mapping.
2. Better Auth's OAuth Provider access-token issuance is a separate flow. Its upstream source currently emits a random string `jti` for OAuth access tokens. That source does **not** prove the `jti` type or other exact claims in this project's Managed session JWT.
3. The API currently pins the expected issuer and audience to `new URL(NEON_AUTH_BASE_URL).origin`. Better Auth's JWT plugin documentation describes the Auth server base URL as the default issuer and audience. This is consistent with the source configuration, but the actual Managed token payload has not yet been captured in a safe non-production test.
4. Public documentation reviewed so far establishes EdDSA, short lifetime, and `sub`; it does not provide a complete guaranteed claim contract for this project's exact Managed token, including `jti`, `nbf`, `typ`, or all optional claims. These remain empirical verification items, not assumptions.
5. The `pg_session_jwt` compatibility question therefore remains **unresolved**. Its inspected implementation requires a monotonically increasing integer `jti` per backend/thread. Do not infer incompatibility from the OAuth Provider's random-string `jti`; equally, do not infer compatibility without examining the actual Managed session JWT claim types and connection-pool behavior.
6. Keep token types distinct during verification. A valid signature, issuer, audience, and `sub` alone may not distinguish a session JWT from an OAuth access token in Better Auth configurations that support both. This project currently uses the Managed session JWT for its Function API; any future token-type restriction must match the actual Managed contract and must not be invented.

### Next evidence gate

Use a controlled, non-production test account only after the user authorizes the E2E test. Obtain the JWT in process memory, decode only the header and claim **names/types** needed for the compatibility matrix, and never print, persist, upload, or log the token or sensitive claim values. Record only sanitized outcomes: algorithm, presence/type of `jti`, presence and expected-match result for `iss`/`aud`, `sub` format, and time-claim types. Then test the pinned extension against that exact issuer contract on a disposable Development child branch only after separate approval.

This clarification supersedes any inference that the OAuth Provider's random-string JTI proves the Managed session JWT has the same JTI format. No token was obtained, no Auth setting was changed, and no database, extension, Function, grant, RLS, deployment, or Production change was performed.


### JWT verifier source-audit finding — mandatory expiration claim (2026-12-22)

A focused review of `backend/neon-function/auth-utils.mjs` found that `jose.jwtVerify` validates the `exp` claim when present, but does not require a token to contain `exp` by default. The API documentation and security contract describe expiry validation, so accepting a correctly signed token with no expiration would weaken that contract.

The verifier now explicitly requires `payload.exp` to be a positive safe integer after signature, issuer, audience, and EdDSA verification. A regression test constructs a correctly signed token with matching issuer/audience and UUID subject but no `exp`, and asserts rejection. This is a fail-closed source change; it does not impose an unverified token-type or `jti` requirement.

Remaining token-contract evidence gaps are unchanged: no real Managed Better Auth test JWT has been inspected, and the exact presence/types of `jti`, `nbf`, `iat`, and any token-type discriminator remain unverified. Do not add speculative claim requirements. The API continues to pin issuer and audience to the configured Auth origin and EdDSA only.

No live Auth, Function, database, extension, grant, RLS, deployment, or Production changes were made.


## 5.4 Backend-verified JWT claims via transaction-local context — implementation spike (2026-12-23)

**Decision status:** Source-only spike; not yet approved as the final database trust boundary. No extension, Data API, DDL, RLS, grant, secret, or database configuration was changed.

Current Neon documentation describes a backend self-verification pattern: verify the provider JWT in the API, then set the verified claims with `set_config('request.jwt.claims', ..., true)` inside the same transaction as protected SQL. The Neon serverless-driver documentation demonstrates this transaction-local approach and requires a role without `BYPASSRLS`. The `pg_session_jwt` documentation states that its no-JWK compatibility mode reads `request.jwt.claims`, but explicitly warns that this is a regular PostgreSQL parameter any database user can modify.

Sources:
- https://neon.com/docs/serverless/serverless-driver-configuration
- https://neon.com/docs/extensions/pg_session_jwt
- https://neon.com/docs/connect/connection-pooling

This repository now contains a source-only helper, `backend/neon-function/authenticated-context.mjs`, which:
1. Accepts only the minimal claims returned by the existing EdDSA/JWKS JWT verifier.
2. Revalidates UUID subject, issuer, audience shape, and unexpired NumericDate before checking out a DB connection.
3. Forwards only `sub`, `iss`, `aud`, and `exp`; it excludes email/name and all authorization/role claims.
4. Sets `request.jwt.claims` transaction-locally on the exact checked-out client and runs protected statements on that client.
5. Uses the existing transaction wrapper to rollback and release on failure.

The profile GET/PATCH routes use this helper. Unit tests cover valid propagation, minimal claims, malformed/expired claims, transaction-local scope, rollback, and client release. This is a preparatory carrier only: the disposable rehearsal branch currently has `pg_session_jwt` available but not installed, so `auth.uid()` / `auth.user_id()` are not currently available there.

**Security limitation — do not overstate this pattern:** the database does not independently verify the JWT signature in this mode. A role capable of arbitrary SQL can set or replace `request.jwt.claims`. Therefore:
- This may provide RLS defense-in-depth against missing tenant predicates and ordinary application query mistakes only when the Function remains the sole DB caller, all SQL remains parameterized, and there is no user-controlled SQL execution.
- It does not defend against SQL injection that achieves arbitrary SQL execution, a compromised Function, or leaked DB credentials.
- Do not use claims from request bodies, URL parameters, localStorage, or unverified JWT decoding.
- Do not use this GUC as the sole authorization boundary. Route-level authorization, least-privilege grants, parameterized SQL, and adversarial SQL-injection tests remain mandatory.
- Do not enable operational RLS policies based on this context until the project explicitly accepts this threat model and the required extension availability, function ACLs, pool behavior, and cross-tenant tests are verified on a disposable branch.

The previous HMAC verifier proposal remains rejected for now because PostgreSQL bytea equality does not document a constant-time comparison guarantee. The `pg_session_jwt` JWK mode remains a separate candidate, but it requires a direct connection startup JWK and an integer monotonically increasing `jti` per backend session; actual Managed Better Auth token compatibility and connection lifecycle have not yet been demonstrated. Do not silently switch the Function to an unpooled connection or enable Neon Data API to work around these constraints.

**Next validation gates:** run exact-branch CI; test with the restricted runtime role on the disposable branch; verify extension availability and documented setup without changing any DB configuration; then decide whether this RLS context threat model is acceptable before writing RLS migrations. Production remains unchanged.
