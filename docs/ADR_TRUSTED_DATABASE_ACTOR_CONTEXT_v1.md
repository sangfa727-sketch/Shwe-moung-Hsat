# ADR — Trusted Database Actor Context and Operational Write Boundary v1

**Status:** Security decision record; design only. No implementation is approved.
**Date:** 2026-12-24
**Repository:** `sangfa727-sketch/Shwe-moung-Hsat`
**Audited branch HEAD before this ADR:** `8e6e7b3f49f8912a87dab4bc17125ad5927f9569`
**Target:** Neon Development first; Production is explicitly out of scope.
**Related:** `SIGNED_CONTEXT_SQL_VERIFIER_CONTRACT.md`, `RLS_CONTEXT_INTEGRITY_DESIGN.md`, `RLS_IMPLEMENTATION_BLUEPRINT.md`, `ORDER_LIFECYCLE_API_READINESS_AUDIT_v1.md`, `ORDER_LIFECYCLE_STATE_MACHINE_v1.md`.

## 1. Decision summary

**Decision: do not activate an operational database identity mechanism yet.** Keep the current profile-only runtime boundary and keep operational tables denied. The existing signed-context signer is a useful cryptographic envelope prototype, not a trusted database identity system.

The target architecture is a **hybrid**:
1. Neon Managed Auth JWT is verified by the Function (signature, issuer, audience, expiry, algorithm, subject).
2. The Function signs a short-lived, audience-bound actor envelope using a dedicated key.
3. PostgreSQL independently verifies the envelope before any protected row access or operational write.
4. Database-owned, narrowly scoped transition/write functions enforce the state machine, relationship checks, and atomic audit/command receipt writes.
5. RLS uses the independently verified actor identity, not raw request parameters or a caller-set GUC.

This hybrid is a target direction only. It is **not approved for implementation** until the cryptographic comparison, replay handling, key custody, and Neon runtime integration gates in this ADR are proven. If those gates cannot be met with a vetted primitive, do not weaken the design: keep operational APIs disabled and evaluate a different trusted database boundary.

## 2. Threat model and security properties

Assume an attacker may:
- control a Customer, Shop Owner, or Rider account;
- alter every request body, path ID, header, and client-side state;
- replay captured requests or signed envelopes;
- exploit an application SQL injection and execute arbitrary SQL as `smh_api_runtime`;
- call every function the runtime role can execute and set any custom GUC;
- race concurrent API requests and exploit pooled-connection reuse;
- attempt cross-customer, cross-shop, cross-rider, and revoked-membership access.

Do not assume the attacker can:
- read Neon platform secrets or protected database key material;
- assume migration/admin credentials or change database owners;
- break HMAC-SHA-256 or the selected signature primitive.

Required properties:
- Actor identity is cryptographically bound to the verified JWT subject and environment audience.
- Runtime SQL cannot mint or alter a valid actor identity.
- Missing, malformed, expired, wrong-audience, unknown-key, replayed, or unverifiable context fails closed.
- Runtime cannot read signing/verifying keys, replace verifier functions, alter RLS, grant privileges, or bypass the approved write boundary.
- Resource ownership, role, active membership, current rider assignment, and state are checked from persisted records, inside the transaction that mutates them.
- A→B pooled connection reuse cannot retain A's identity or privileges.
- Every operational mutation and its audit event/command receipt commit atomically.

## 3. Option comparison

| Option | Strength | Critical weakness / requirement | Decision |
|---|---|---|---|
| A. Raw custom GUC (`app.user_id`, raw JWT claims) | Simple transaction-local transport | Any SQL-capable runtime can set it to any UUID; not an identity proof | **Reject as trust boundary** |
| B. Signed HMAC envelope + DB verifier + RLS | Runtime cannot forge an envelope without the key; can bind subject, audience, time, nonce | No DB verifier/key store exists; PostgreSQL `bytea = bytea` has no documented constant-time guarantee; replay and key rotation need design | **Preferred candidate, blocked pending proof** |
| C. DB-owned SECURITY DEFINER write functions alone | Can centralize transitions, validate relationships, and reduce direct table privileges | If caller passes `actor_user_id`, runtime can forge it; functions do not create trusted identity by themselves | **Necessary write boundary, insufficient identity source** |
| D. Database verifies original Neon JWT directly | Avoids a second actor token if supported safely | Actual Neon Managed Auth JWT compatibility, supported verification primitive, key/JWKS refresh, and Neon pool startup integration are not proven | **Evaluate; not assumed compatible** |
| E. Separate DB credential/role per end-user | Database connection identity can represent the actor | Not practical for current shared serverless Function and pooled connections; credential lifecycle/scale risk | **Reject for current architecture** |

### Selected architectural direction

Use B + C together only after all gates pass. A DB-owned transition function must not accept an arbitrary actor UUID as authority. It obtains actor identity from the verifier and independently checks persisted authorization. RLS is defense in depth, not a substitute for server-side command authorization.

## 4. Current source evidence and gaps

### 4.1 Function signer prototype

The current `backend/neon-function/signed-context.mjs`:
- uses Node `crypto.createHmac("sha256")`;
- requires a canonical base64url secret decoding to at least 32 bytes;
- constrains key ID and audience;
- limits token lifetime to 1–60 seconds (default 45);
- binds version, subject UUID, issued/expiry timestamps, audience, and nonce;
- signs the exact `v1.<key-id>.<payload>` bytes;
- limits envelope size to 2,048 characters;
- writes `app.signed_context` transaction-locally on the same checked-out client.

Its source comment explicitly prohibits using the helper for authorization until a DB verifier and RLS are installed and independently tested. It is not wired into current route authorization.

### 4.2 Tests currently present

Existing unit tests establish Node-side envelope construction, malformed configuration rejection, same-client transaction-local GUC setup, rollback/release behavior, and oversized-token rejection.

They do **not** establish:
- PostgreSQL signature verification;
- constant-time MAC comparison;
- replay prevention;
- key custody/rotation in Neon;
- RLS isolation;
- real Neon Auth integration;
- pool reuse under two real identities;
- resistance to arbitrary SQL executed as runtime.

### 4.3 Database state

Prior read-only source/catalog audits recorded:
- no signed-context verifier or protected key store in committed migrations;
- no operational RLS policies enabled/proven;
- runtime role is intended to remain profile-only;
- runtime provisioning artifact explicitly revokes access to operational tables;
- `pgcrypto` existed in the previously inspected Development database, but extension presence alone does not solve constant-time comparison or key custody;
- `pg_session_jwt` was not installed in the previously inspected Development catalog. No extension or Neon setting is changed by this ADR.

These are prior audit facts, not a fresh live catalog check in this ADR.

## 5. Envelope and verification contract

Retain the existing versioned envelope format as the candidate wire format:

`v1.<key-id>.<payload-base64url>.<mac-base64url>`

Candidate payload is the exact canonical six-element array:
`[1, subject_uuid, issued_at, expires_at, audience, nonce_uuid]`.

Required validation:
- exactly four token segments and exactly six payload elements;
- canonical unpadded base64url, strict UTF-8, exact reconstructed JSON bytes;
- canonical lowercase UUIDs;
- integer Unix timestamps only; no exponent/decimal/string coercion;
- maximum lifetime 60 seconds and documented clock-skew allowance;
- exact environment-specific audience; Development and Production must differ;
- key ID authenticated by the MAC;
- unknown key, malformed token, expired/future token, wrong audience, or verifier error denies without a detailed externally visible reason.

The database must independently verify every protected transaction context. Do not cache verified identity in a session-level setting or trust a raw JWT/GUC fallback.

## 6. Critical cryptographic gate — no hand-waving

The existing verifier contract correctly identifies that PostgreSQL `bytea = bytea` has no documented constant-time guarantee. This ADR does not silently accept that gap.

Before implementation, select and prove one of these:
1. A vetted, maintained, Neon-supported constant-time MAC/signature verification primitive callable inside PostgreSQL without exposing key bytes; or
2. A vetted asymmetric signature verifier in PostgreSQL, with private signing key outside the database and public verification key protected from runtime mutation.

Do not implement custom cryptography in PL/pgSQL. Do not claim a hand-written byte loop is constant-time without independent cryptographic review and evidence. Do not expose a generic HMAC/signing oracle to runtime. Do not store signing private keys in the database.

If no suitable primitive is available in the supported Neon environment, **the hybrid design remains blocked**. A documented residual timing risk requires a separate security decision backed by threat analysis and explicit user approval; it is not accepted implicitly here.

## 7. Key custody, rotation, and privilege boundary

Candidate controls:
- Signing secret/private key lives only in the Function's secret manager/environment, never in Git, logs, client bundles, or database-readable runtime tables.
- Database verifier key material is the minimum required to verify only; for HMAC this means a protected symmetric secret, while asymmetric verification stores only the public key.
- Prefer asymmetric signatures if a vetted DB verifier is available: compromise of DB read access must not reveal the Function's signing capability.
- If HMAC is retained, key bytes reside in a dedicated schema/table owned by a dedicated NOLOGIN role. Runtime has no schema/table SELECT/INSERT/UPDATE/DELETE, no ownership, no membership, and no key-returning helper.
- Verifier function ownership is a dedicated NOLOGIN role. SECURITY DEFINER, if required, must use fixed `search_path = pg_catalog`, fully qualify objects, revoke PUBLIC EXECUTE, and grant only the exact verifier entry point.
- Runtime cannot create objects in protected schemas, alter functions, change owners, grant roles, or use inherited privileged memberships.
- Keep active and at most one previous key during a bounded overlap. Sign only with active key. Remove previous key after all Function instances are confirmed rotated.
- Rotation procedure must include rollback, key ID uniqueness, overlap duration, deployment confirmation, and incident revocation. No indefinite fallback keys.
- Do not pass secrets through SQL logs, exception text, query telemetry, or audit payloads.

## 8. Replay prevention and transaction binding

The current nonce is random metadata only; it does not prevent replay.

Before any operational write:
- define whether the envelope is one-use per transaction or reusable for multiple SQL statements inside that same transaction;
- atomically bind nonce to the current database transaction identity so the same envelope cannot authorize a second transaction;
- ensure repeated RLS policy evaluations within the original transaction remain valid without consuming the nonce repeatedly;
- reject concurrent duplicate nonce consumption and stale/replayed envelopes;
- set strict expiry and clock-skew rules using the database clock;
- test rollback behavior, transaction-ID reuse assumptions, and connection-pool reuse.

A nonce table or replay registry is a stateful security control and needs a separately reviewed schema/locking/retention design. Do not treat UUID randomness or a short TTL as replay prevention.

## 9. Database write boundary and RLS contract

After trusted context is proven:
- RLS policies obtain the actor only from a protected verifier interface, never from caller-provided UUIDs.
- Runtime receives no direct DML on operational tables unless a separately justified policy requires it.
- Expose narrow database-owned command functions for explicit operations: customer cancel, shop accept/reject/start-preparing/ready, Admin assign/reassign/unassign, Rider pickup/delivery-failed/delivered, and separately approved payment evidence commands.
- Each function derives actor from verified context, checks exactly one persisted role, ownership/membership/current assignment, resource status, and all relevant payment gates.
- Lock the order row and relevant membership/assignment rows; re-check authorization and state under lock.
- Append immutable audit event(s) and command receipt in the same transaction as state changes.
- Functions accept business input only (reason, target rider ID, etc.); actor, role, tenant, and current status are never trusted from the caller.
- Fixed `search_path`, schema-qualified SQL, narrow EXECUTE grants, no dynamic SQL from caller input, and reviewed function owner/ACL/default privileges are mandatory.
- Protect against SECURITY DEFINER owner bypass: explicitly assess table ownership, FORCE ROW LEVEL SECURITY, owner role, BYPASSRLS, and policy execution context. Do not assume RLS applies to a table owner.
- No generic update function, arbitrary SQL endpoint, client-supplied role, or client-supplied status field.

## 10. Connection pool and transaction isolation

- Acquire one physical client, BEGIN, install signed envelope transaction-locally, and execute every protected query on that same client.
- Always COMMIT/ROLLBACK and release in `finally`; destroy connections on uncertain transaction state.
- No session-level actor state, prepared statement state carrying identity, or connection-level cache.
- A→B same physical connection reuse must show B has only B's authority.
- Missing context after rollback/commit and new transaction must deny protected access.
- Test simultaneous users, transaction cancellation, network interruption, nested helper calls, and connection checkout failures.
- Do not assume transaction-local GUC alone is tamper-proof; each policy/function must independently verify the signed envelope.

## 11. Required adversarial proof matrix

| Test | Expected result |
|---|---|
| Set `app.signed_context` to arbitrary UUID or fake token | Denied |
| Change subject without recomputing MAC | Denied |
| Change audience, key ID, expiry, nonce, version, or payload bytes | Denied |
| Expired/future/overlong token | Denied |
| Non-canonical base64url/JSON/UUID or malformed UTF-8 | Denied |
| Unknown/retired key ID | Denied |
| Runtime reads or changes key material | Permission denied |
| Runtime replaces verifier, alters policies, grants itself privilege | Permission denied |
| Replay same envelope in another transaction | Denied |
| Repeated RLS evaluation in same authorized transaction | Allowed only under documented transaction binding |
| User A attempts User B profile/order/address | Denied / zero rows without existence leak |
| Shop A owner attempts Shop B order | Denied |
| Rider A attempts Rider B assignment or stale assignment | Denied |
| Revoked membership reuses old token | Denied on next authorization check |
| Concurrent state changes | One valid transition wins; audit and state remain consistent |
| Connection reused A→B | No A identity/privilege survives |
| Inject failure between update, audit, receipt, and commit | Entire transaction rolls back |
| Function EXECUTE path / PUBLIC grants / owner bypass | No unintended privilege path |

Testing must run on an isolated Neon Development child branch with separate test identities and sanitized evidence. Do not log or commit JWTs, envelopes, signatures, or secrets.

## 12. Neon-native JWT verification evaluation

`pg_session_jwt` remains an evaluation candidate, not an approved dependency:
- Prior source review identified a documented integer `jti` requirement and strictly increasing `jti` per backend session in JWK mode.
- The current Neon Managed Auth token's sanitized claim names/types and monotonic `jti` behavior have not been proven for this app.
- JWK-at-connection-startup support through the actual Function driver/pool has not been demonstrated.
- The no-JWK `request.jwt.claims` fallback is a forgeable GUC and is not acceptable as the trust boundary.
- Prior Development catalog audit found no `pg_session_jwt` extension row. This ADR does not authorize enabling Data API, installing extensions, or changing Neon configuration.

Evaluation must use real Development test identities, capture only sanitized claim names/types, verify Neon-supported setup, and test pool reuse/reconnect/expiry. If any compatibility gate fails, reject this option.

## 13. Implementation sequence and approval gates

### Phase A — Design/proof only
1. Identify Neon-supported constant-time/asymmetric verification primitives and their version/provenance.
2. Verify real Managed Auth JWT claim compatibility without recording token bytes.
3. Decide HMAC vs asymmetric signature and finalize key custody/rotation.
4. Design nonce transaction binding and replay registry.
5. Finalize verifier interface, RLS helper contract, and database-owned write-function contract.
6. Threat-model SECURITY DEFINER ownership and RLS bypass behavior.

### Phase B — Isolated Development implementation (fresh explicit approval required)
1. Read-only Development preflight: branch identity, schema/migration history, extensions, roles, memberships, ACLs, owners, RLS, and restorable snapshot.
2. Implement verifier/key metadata and replay controls as additive, separately reviewed changes.
3. Provision keys through a secure out-of-band procedure; never commit secret values.
4. Add verifier known-answer and tampering integration tests.
5. Add narrowly scoped write functions and RLS only after verifier tests pass.
6. Run the complete adversarial matrix and A→B pool reuse tests.
7. Keep operational capability flags false until all gates pass.

### Phase C — API and release
1. Implement lifecycle command receipts and immutable audit schema.
2. Implement one role-scoped endpoint group at a time.
3. Run real Neon API integration and browser E2E.
4. Reconcile frontend, persisted business records, totals, payment evidence, and event history.
5. Exact HEAD CI Green, full diff/security audit, then explicit user approval before merge.
6. Production preflight and any Production migration/configuration require separate explicit approval.

## 14. Explicit non-actions

This ADR performs and authorizes none of the following:
- No migration, DDL, key table, verifier function, replay table, RLS policy, grant/revoke, role change, or extension installation.
- No secret generation, upload, or environment-variable configuration.
- No Function source integration or operational route.
- No Neon branch creation, database write, deployment, Auth setting change, or Production access.
- No PR merge or deployment.

**Final decision:** Keep the current signed-context signer isolated. Reject raw GUC identity. Reject DB-owned write functions as a standalone identity mechanism. Proceed with the hybrid signed-actor verifier + narrow DB-owned write boundary only after a vetted constant-time/asymmetric verifier, replay control, key custody, and Neon pool behavior are demonstrated. Until then, operational APIs and RLS remain blocked.
