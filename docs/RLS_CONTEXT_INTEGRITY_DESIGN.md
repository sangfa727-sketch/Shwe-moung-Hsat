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
