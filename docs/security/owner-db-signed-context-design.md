# App Owner database authorization: signed-context implementation design

Status: design and threat-model record only. This document does not change runtime behavior, database state, credentials, or deployment configuration.

## 1. Current verified state

- The Neon Function verifies the Managed Auth JWT with the configured JWKS, issuer, and audience before constructing the application user.
- `inAuthenticatedTransaction()` forwards a reduced identity payload through the transaction-local `request.jwt.claims` GUC.
- PostgreSQL custom GUCs are mutable by a role that can execute SQL. The GUC is therefore a context carrier, not cryptographic proof.
- Migration `0012_app_owner_authority.sql` uses that GUC as the actor identity inside `private.appoint_admin()` and `private.revoke_admin()`.
- `backend/neon-function/signed-context.mjs` already creates a short-lived versioned HMAC-SHA256 envelope and transports it through `app.signed_context`. It explicitly warns that it is not authorization until a database verifier and policies exist.
- The Owner API currently does not call the signed-context helper. No database-side verifier or signed-context RLS policy is installed.

This is a defense-in-depth gap under the arbitrary-SQL / SQL-injection threat model. It is not evidence that the HTTP API currently accepts unauthenticated Owner requests.

## 2. Security invariants (must all hold)

1. **JWT provenance:** only a JWT already verified by the Function may become a signed subject.
2. **Key isolation:** signing keys are generated and provisioned out-of-band per environment. No key bytes, passwords, or usable defaults may be committed to Git, migration SQL, CI logs, or artifacts.
3. **Least privilege:** the API runtime can submit an envelope and invoke narrowly scoped verifier/protected functions, but cannot read signing keys, mutate key metadata, insert/delete replay records, or assume a verifier-owner role.
4. **Cryptographic binding:** the database verifies HMAC-SHA256 over a canonical, versioned payload containing subject, issued-at, expiry, environment-specific audience, key ID, and a cryptographically random nonce.
5. **Strict validation:** reject malformed/non-canonical encodings, unknown/disabled keys, wrong audience, invalid subject, not-yet-valid or expired tokens, excessive TTL, and clock-skew outside a small documented allowance. Fail closed.
6. **Transaction binding:** successful verification binds the nonce to the current database backend PID and transaction ID. A nonce accepted in another transaction or backend must fail. Repeated verification in the same transaction may return the same subject only when the stored PID, transaction ID, and subject all match.
7. **Replay safety:** nonce registration must be atomic under concurrent requests. A unique constraint and transaction-scoped locking must prevent two concurrent transactions from accepting the same nonce.
8. **Rollback semantics:** nonce registration and protected mutations must share one transaction. A rollback must undo both.
9. **Key rotation:** support active and retiring key IDs with explicit validity windows. Rotation must not require runtime access to key storage.
10. **No false constant-time claim:** ordinary PostgreSQL bytea equality is not documented as constant-time. Any comparison routine must be independently reviewed and tested; do not label a PL/pgSQL loop or a generic equality operator constant-time without evidence.

## 3. Proposed database components

Names below are design candidates, not migration instructions.

- A private key registry containing key ID, secret bytes, environment/audience, enabled state, and validity window. Owned by a dedicated NOLOGIN verifier role. Runtime receives no table privileges.
- A private nonce/replay registry with unique nonce, subject, issued/expiry timestamps, backend PID, and transaction ID. Runtime receives no direct table privileges.
- A narrowly scoped SECURITY DEFINER verifier with a fixed safe search_path and an owner role that has only the required key/replay access.
- A single identity accessor (for example, `private.current_verified_subject()`) that returns a subject only after validating the envelope and transaction binding. Protected functions must use this accessor, not `request.jwt.claims`.
- A bounded cleanup strategy for expired replay rows. Cleanup must never remove a nonce while its transaction is active; define retention and operational limits before implementation.

Do not assume `pgcrypto` is installed or available with the required semantics merely because the Customer Bootstrap migration calls `public.hmac()`. Confirm extension ownership, function schema, version, and privileges in the disposable PostgreSQL integration environment and on the target Neon branch before selecting the implementation.

## 4. Development crypto capability audit (read-only, 2026-12-31)

The Development Neon branch was inspected with catalog-only SELECT queries; no schema, data, extension, role, or credential changes were made.

- `pgcrypto` is installed at version `1.3` in schema `public`.
- The extension owner is `shwe_mong_hsat_app`; the `hmac(bytea, bytea, text)` and `hmac(text, text, text)` functions are owned by `cloud_admin`.
- `smh_api_runtime` currently has EXECUTE on both HMAC overloads. This is not a grant to read the proposed key registry.
- `pgsodium` was not present in `pg_available_extensions` on this Development branch. This audit does not establish whether Neon can enable it through another supported mechanism.
- Migration `0001_core_schema.sql` declares `CREATE EXTENSION IF NOT EXISTS pgcrypto`, and migration `0006_signed_customer_bootstrap.sql` uses `public.hmac()`. Existing use proves availability of the HMAC primitive, not constant-time signature comparison.

**Implementation consequence:** pgcrypto HMAC is available on Development, but no constant-time comparison primitive has been established. Do not implement a verifier that silently treats `bytea` equality or an unreviewed PL/pgSQL loop as constant-time. Before selecting the comparison strategy, prove the required behavior in isolated CI and determine whether a supported constant-time verifier is available on the target Neon branch. Production was not inspected.

## 4. Backend integration boundary

- Create a dedicated signer from environment configuration at Function startup; validate required key ID, secret strength/encoding, audience, and TTL. Missing or invalid configuration must fail closed for the protected Owner operations.
- Sign only the verified `user.id`; never accept a subject, audience, key ID, or envelope from request JSON or headers.
- Use one checked-out PostgreSQL client and one transaction for envelope setup and every protected query.
- Move Owner admin appointment/revocation and Owner authority checks to the verified-subject accessor. Do not mix signed context and legacy GUC fallback in the same authorization path.
- Keep unrelated Customer, Shop Owner, Rider, catalogue, and bootstrap flows unchanged until their separate policy matrix and migration plan are reviewed.

## 5. Required adversarial PostgreSQL tests

Use only the disposable local database guarded by the existing test-target checks.

- Correct signature, subject, audience, key ID, TTL, and nonce are accepted.
- Wrong signature, mutated payload, non-canonical Base64URL, malformed UUID, unknown/disabled key, wrong environment audience, expired token, future issued-at, and overlong TTL are rejected.
- A Runtime session that forges `request.jwt.claims` cannot appoint or revoke an administrator.
- A Runtime session that forges `app.signed_context` cannot impersonate a subject without a valid HMAC.
- A valid envelope cannot be replayed from a second transaction, a second backend, or a concurrent transaction.
- Re-verification in the same transaction is allowed only for the exact same subject/PID/transaction ID.
- Rollback removes the nonce reservation and protected mutation; a later fresh transaction can proceed with a newly signed nonce.
- Runtime cannot SELECT key material or mutate replay/key tables; it cannot SET ROLE to verifier owner.
- SECURITY DEFINER functions have fixed search_path, intended owner, no PUBLIC EXECUTE, and only explicit Runtime EXECUTE.
- Test malformed values and boundary conditions without leaking signature/key material in errors or logs.

## 6. RLS policy work is a separate gate

Do not enable RLS or FORCE RLS as part of the first signed-context change. First inventory each table and every API query path, then produce a role/tenant policy matrix for Customer, Shop Owner, Rider, Admin, and App Owner. Explicitly handle public catalogue reads, authority-table recursion, SECURITY DEFINER ownership, and owner bypass semantics. Add cross-tenant PostgreSQL tests before enabling any policy.

## 7. Delivery sequence and approval gates

1. Confirm PostgreSQL crypto primitives and role/transaction behavior in isolated CI only.
2. Implement verifier + isolated migration source + disposable PostgreSQL integration tests. Do not apply it to Development or Production as part of PR CI.
3. Wire only the Owner admin-management path to signed context; retain no insecure GUC fallback.
4. Run exact-head CI, migration source validation, PostgreSQL adversarial tests, existing Admin CRUD and tenant-isolation tests, TypeScript, unit tests, production build, and Android build.
5. Review migration preflight and Development-only apply plan separately. Applying any DB migration requires explicit approval. Production changes require separate explicit approval.
6. Only after evidence is reviewed should a later, separate change design RLS policies.

## 8. Explicit non-goals

- No Production or Development database writes/migrations.
- No Function deployment or secret provisioning.
- No Storage changes.
- No RLS enablement.
- No changes to current UI/UX or existing customer/shop/rider behavior.
- No claim that the issue is fixed until database-side verification and adversarial PostgreSQL tests pass.
