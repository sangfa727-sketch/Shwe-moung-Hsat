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
4. **Cryptographic binding:** the database verifies an authenticated signature or MAC over a canonical, versioned payload containing subject, issued-at, expiry, environment-specific audience, key ID, and a cryptographically random nonce. The algorithm and comparison/verification guarantees must be supported by evidence, not assumed.
5. **Strict validation:** reject malformed/non-canonical encodings, unknown/disabled keys, wrong audience, invalid subject, not-yet-valid or expired tokens, excessive TTL, and clock-skew outside a small documented allowance. Fail closed.
6. **Transaction binding:** successful verification binds the nonce to the current database backend PID and transaction ID. A nonce accepted in another transaction or backend must fail. Repeated verification in the same transaction may return the same subject only when the stored PID, transaction ID, and subject all match.
7. **Replay safety:** nonce registration must be atomic under concurrent requests. A unique constraint and transaction-scoped locking must prevent two concurrent transactions from accepting the same nonce.
8. **Rollback semantics:** nonce registration and protected mutations must share one transaction. A rollback must undo both.
9. **Key rotation:** support active and retiring key IDs with explicit validity windows. Rotation must not require runtime access to key storage.
10. **No false constant-time claim:** ordinary PostgreSQL bytea equality is not documented as constant-time. Any comparison routine must be independently reviewed and tested; do not label a PL/pgSQL loop or a generic equality operator constant-time without evidence.

## 3. Proposed database components

Names below are design candidates, not migration instructions.

- A private verifier key registry containing only the minimum public verification material when asymmetric signatures are used; if a symmetric MAC design is selected, secret bytes must be owned by a dedicated NOLOGIN verifier role and inaccessible to Runtime.
- A private nonce/replay registry with unique nonce, subject, issued/expiry timestamps, backend PID, and transaction ID. Runtime receives no direct table privileges.
- A narrowly scoped SECURITY DEFINER verifier with a fixed safe search_path and an owner role that has only the required key/replay access.
- A single identity accessor (for example, `private.current_verified_subject()`) that returns a subject only after validating the envelope and transaction binding. Protected functions must use this accessor, not `request.jwt.claims`.
- A bounded cleanup strategy for expired replay rows. Cleanup must never remove a nonce while its transaction is active; define retention and operational limits before implementation.

Do not assume `pgcrypto` is installed or available with the required semantics merely because the Customer Bootstrap migration calls `public.hmac()`. Confirm extension ownership, function schema, version, and privileges in the disposable PostgreSQL integration environment and on the target Neon branch before selecting the implementation.

## 4. Development crypto capability audit (read-only, 2026-12-31)

The Development Neon branch was inspected with catalog-only SELECT queries; no schema, data, extension, role, or credential changes were made.

- PostgreSQL server version is `17.12`.
- `pgcrypto` is installed at version `1.3` in schema `public`.
- The extension owner is `shwe_mong_hsat_app`; the `hmac(bytea, bytea, text)` and `hmac(text, text, text)` functions are owned by `cloud_admin`.
- `smh_api_runtime` currently has EXECUTE on both HMAC overloads. This is not a grant to read the proposed key registry.
- `pgsodium` was not present in `pg_available_extensions` on this Development branch.
- `pg_session_jwt` is available at default version `0.5.0`, but is not installed.
- `pgjwt` is available at default version `0.2.0`, but is not installed.
- The Development Neon Auth configuration exposes a branch-specific JWKS URL. The URL is configuration metadata, not a credential; the public key set itself was not successfully retrieved in this audit.
- Migration `0001_core_schema.sql` declares `CREATE EXTENSION IF NOT EXISTS pgcrypto`, and migration `0006_signed_customer_bootstrap.sql` uses `public.hmac()`. Existing use proves availability of the HMAC primitive, not constant-time signature comparison.

**Implementation consequence:** pgcrypto HMAC is available on Development, but no constant-time comparison primitive has been established. Do not implement a verifier that silently treats `bytea` equality or an unreviewed PL/pgSQL loop as constant-time. Production was not inspected.

## 4.1. Candidate evaluation: Neon pg_session_jwt (read-only research, 2026-12-31)

Neon's current documentation describes `pg_session_jwt` as a database-side JWT verifier that validates signatures against a configured JWK and exposes the verified subject through `auth.user_id()` / `auth.uid()`. The current Neon Managed Better Auth documentation specifies EdDSA (Ed25519) for its JWTs. This provides a promising asymmetric-verification path: the Function could verify the external Managed Auth token as it does today, then mint a short-lived internal DB-context JWT using a separate Ed25519 private key; PostgreSQL would need only the corresponding public JWK.

This is a candidate, not an approved implementation. The following constraints must be resolved in isolated tests before selection:

- Neon documents that the JWK is configured at postmaster startup or in the connection startup packet (for example, `PGOPTIONS`); it is not a transaction-local GUC. The extension's documented custom-setup path requires a direct, unpooled connection, and Neon says the pooled connection string rejects the `pg_session_jwt.jwk` startup parameter.
- The current Owner API constructs a process-level `node-postgres Pool` from `DATABASE_URL` with `max: 5`. The exact URL connection mode is environment-provided and was not printed or disclosed during this audit. The pool is therefore a confirmed architectural constraint; whether the configured URL is direct or pooled remains unverified. Do not silently switch connection URLs or bypass pooling without measuring connection limits, concurrency, cold starts, and failure recovery.
- Neon documentation says `auth.jwt_session_init()` requires an integer `jti` claim that is strictly increasing within one database session. The documented Managed Auth JWT example does not show `jti`; do not assume externally issued tokens satisfy this rule. A separately minted internal context token may need a per-connection monotonic identifier, and that mechanism must be proven safe under pool reuse and concurrent requests.
- The extension must be explicitly initialized with `auth.init()` on every applicable database session before `auth.jwt_session_init()`. Pool checkout/reset behavior, transaction-local identity isolation, and cleanup after errors must be tested so one request cannot inherit another request's verified identity.
- **Least-privilege schema access is a known Neon blocker:** upstream issue `neondatabase/pg_session_jwt#51` reports that on Neon, `auth` schema ownership/ACL can prevent SQL-created least-privilege roles from calling `auth.user_id()` or `auth.jwt_session_init()`, even though the functions have PUBLIC EXECUTE. The report also describes failed SECURITY DEFINER workarounds because `auth.jwt_session_init()` internally sets a security-restricted GUC. The issue is closed but the visible issue record does not document a confirmed resolution. Do not assume `smh_api_runtime` can call the extension after installation; prove actual schema/function privileges with the exact Runtime role on a disposable branch first.
- The extension's JWK is connection-startup state. Key rotation, overlapping old/new public keys, deployment sequencing, and existing pooled connections need a documented procedure. No private signing key may be stored in PostgreSQL or exposed to Runtime SQL.
- Development currently reports `pg_session_jwt` as available but not installed. This audit did not execute `CREATE EXTENSION`; enabling it would be a Development DB schema change and requires a separate approval.
- Neon says the extension is automatically installed when the Neon Data API is enabled; the Shwe Mong Hsat Function currently uses direct `pg` Pool queries rather than the Data API. Do not enable Data API merely to obtain the extension: that would be a separate architecture and security review.
- Pin the exact Neon-supported extension version and test the behavior of version `0.5.0`; do not infer behavior from an unpinned upstream branch.

**Decision:** `pg_session_jwt` is not yet an implementation choice. It is a research candidate with three concrete blockers: direct-connection/startup-JWK compatibility with the Function pool, per-session `jti` sequencing and identity isolation, and `auth` schema accessibility for `smh_api_runtime`. Prioritize a disposable proof-of-concept only after those blockers can be tested without touching the Development database. The proof must cover forged GUCs, bad signatures, expiry, wrong audience, subject extraction, missing/non-monotonic `jti`, exact Runtime-role privileges, pool reuse, transaction rollback, cross-request identity leakage, and key rotation. If direct connections or safe session initialization cannot be guaranteed in the Neon Function runtime, reject this option rather than weakening the boundary. No Development or Production extension installation, JWK provisioning, migration, deployment, or runtime change is authorized by this evaluation.


## 4.4. CI-only pg_session_jwt POC result (2026-12-31)

The isolated proof-of-concept is now implemented in the PR-only CI job and passed on exact PR head `77e19b7c310610cf9a2dc6fbdab18f38d1d91e9b` (CI Run #953):

- The job fetched immutable upstream commit `c4d015b739e13931ec6d86cca4483324f46e821e`, verified extension version `0.5.0` and PGRX `0.16.1`, and initialized isolated PostgreSQL `17.12`.
- The extension source compiled and installed into the disposable PGRX PostgreSQL instance.
- The upstream test suite completed with **16 passed, 0 failed**. The POC applies one narrowly scoped correction to the upstream test-only Rust annotation for `SELECT auth.organization() IS NOT NULL` (PostgreSQL boolean); no extension implementation source is modified.
- The repository's normal CI `verify` job and Android APK build/upload also passed. The POC has no Neon credentials and does not connect to either Neon branch.

**What this proves:** the pinned upstream v0.5.0 extension can build and pass its upstream PostgreSQL 17 test suite in an isolated vanilla PostgreSQL 17.12 environment.

**What it does not prove:** Neon cloud_admin ownership/ACL behavior, access by `smh_api_runtime`, Neon Auth token compatibility, direct-connection capacity, PGOPTIONS/JWK propagation through the actual Function connection pool, pool reuse isolation, or production suitability. No Neon extension installation or configuration was attempted.

Neon's current custom-setup documentation requires an integer `jti` that increases strictly for every token within one database session. A separate public Neon issue report records that a Managed Auth JWT did not contain a numeric `jti`; this is a compatibility warning, not a substitute for inspecting Shwe Mong Hsat's actual token claims. Do not modify or mint a replacement for a user JWT. If this extension remains under consideration, an application-minted, short-lived internal DB-context token would need a per-connection monotonic `jti` design, and the Function must still satisfy the direct-connection/JWK startup and least-privilege schema-access requirements.

**Updated decision:** the upstream extension-build/test gate is PASS. The Neon integration/security gate remains BLOCKED / NOT TESTED. Keep the extension as an unselected candidate; do not install it, enable Data API, change connection strings, provision JWKs, or alter RLS without a separate reviewed plan and explicit approval.

## 4.2. Backend integration boundary

- Create a dedicated signer from environment configuration at Function startup; validate required key ID, key strength/encoding, audience, and TTL. Missing or invalid configuration must fail closed for the protected Owner operations.
- Sign only the verified `user.id`; never accept a subject, audience, key ID, or envelope from request JSON or headers.
- Use one checked-out PostgreSQL client and one transaction for envelope setup and every protected query.
- Move Owner admin appointment/revocation and Owner authority checks to the verified-subject accessor. Do not mix signed context and legacy GUC fallback in the same authorization path.
- Keep unrelated Customer, Shop Owner, Rider, catalogue, and bootstrap flows unchanged until their separate policy matrix and migration plan are reviewed.

## 5. Required adversarial PostgreSQL tests

Use only the disposable local database guarded by the existing test-target checks.

- Correct signature, subject, audience, key ID, TTL, and nonce are accepted.
- Wrong signature, mutated payload, non-canonical Base64URL, malformed UUID, unknown/disabled key, wrong environment audience, expired token, future issued-at, and overlong TTL are rejected.
- A Runtime session that forges `request.jwt.claims` cannot appoint or revoke an administrator.
- A Runtime session that forges `app.signed_context` cannot impersonate a subject without a valid signature/MAC.
- A valid envelope cannot be replayed from a second transaction, a second backend, or a concurrent transaction.
- Re-verification in the same transaction is allowed only for the exact same subject/PID/transaction ID.
- Rollback removes the nonce reservation and protected mutation; a later fresh transaction can proceed with a newly signed nonce.
- Runtime cannot SELECT verifier key material or mutate replay/key tables; it cannot SET ROLE to verifier owner.
- SECURITY DEFINER functions have fixed search_path, intended owner, no PUBLIC EXECUTE, and only explicit Runtime EXECUTE.
- Test malformed values and boundary conditions without leaking signature/key material in errors or logs.
- If `pg_session_jwt` is selected, additionally test `jti` ordering, JWK initialization, Runtime schema access, pool checkout/reset, cross-request isolation, and key rotation against the exact Neon-supported extension version.

## 6. RLS policy work is a separate gate

Do not enable RLS or FORCE RLS as part of the first signed-context change. First inventory each table and every API query path, then produce a role/tenant policy matrix for Customer, Shop Owner, Rider, Admin, and App Owner. Explicitly handle public catalogue reads, authority-table recursion, SECURITY DEFINER ownership, and owner bypass semantics. Add cross-tenant PostgreSQL tests before enabling any policy.

## 7. Delivery sequence and approval gates

1. Confirm PostgreSQL crypto primitives, extension behavior, and role/transaction behavior in isolated CI only.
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


## 4.3. CI-only source-build feasibility (2026-12-31; corrected against release tag)

The exact upstream release tag was inspected after the earlier draft. The pinned release and current upstream branch must not be conflated:

- Release tag v0.5.0 declares extension version 0.5.0, defaults to the pg17 feature, and pins pgrx = 0.16.1. Its vendored pgrx-tests, pgrx-macros, and pgrx-pg-config are also 0.16.1; the release Cargo.lock is format 4 and resolves those exact PGRX versions.
- The release CONTRIBUTING.md explicitly instructs contributors to install cargo-pgrx version 0.16.1 with --locked, initialize PGRX, and run cargo pgrx run pg17; it documents cargo test as the test-suite command. The release contains a pgrx_embed_pg_session_jwt binary, unlike the later source.
- Upstream commit 137bbd39fb48d73b098b61aa62da3fc09936758b later changed PGRX from 0.16.1 to 0.19.5, added PostgreSQL 19 support, and removed the embed binary while keeping extension version 0.5.0. That later commit is not the v0.5.0 release source. Do not use its toolchain to claim reproducibility for the release tag.
- The version-introducing upstream commit is c4d015b739e13931ec6d86cca4483324f46e821e; the release tag itself was fetched and its manifest, lockfile, contributing guide, and test source were inspected. Pin the release ref v0.5.0 and verify the resolved source commit before a CI build; never use an unpinned default branch.
- The extension is a Rust cdylib built with PGRX. A normal postgres:17 service container alone does not provide the extension binary or control/SQL files. Merely running CREATE EXTENSION against that service would fail unless the matching binary and extension files were installed into the same PostgreSQL installation.
- The safe candidate is a separate CI job that checks out the exact release source, installs the matching cargo-pgrx 0.16.1 toolchain and native build prerequisites, provisions a PGRX-managed PostgreSQL 17 instance, then builds/installs and runs the release's upstream tests against that local instance. It must not share or mutate the existing integration-test service.
- This local PGRX run can prove release-source build compatibility, JWT signature/claim behavior, extension SQL API behavior, and vanilla PostgreSQL role/schema ACL behavior. It cannot reproduce Neon's managed cloud_admin ownership, protected GUC behavior, or Neon-specific auth schema ACL. Those remain separate Neon-only compatibility questions and must not be marked PASS based on CI.
- CI must have no Neon API key, DATABASE_URL, Neon Auth signing key, or Function secret. Pin source by immutable commit SHA after resolving the release ref, retain logs without token material, and set a bounded job timeout. **Reproducibility limitation:** the release Cargo.lock could not be used with `cargo test --locked` in this PGRX setup because Cargo required a lockfile update; the passing POC therefore resolves compatible transitive dependency versions during the run. The upstream source and PGRX toolchain are pinned, but the full dependency graph is not yet lock-reproducible. Treat this as a CI hardening follow-up, not as a failure of the extension tests.

**Decision correction:** the earlier statement that the v0.5.0 release uses PGRX 0.19.5 was incorrect; that version belongs to a later upstream commit. The release's matching toolchain is 0.16.1. The CI-only build/test spike has now been implemented and passed (see §4.4). This narrows the upstream compatibility unknowns but does not clear the Neon-specific privilege blocker or authorize a Neon extension install.

## 4.5. Final CI POC verification and architecture disposition (2026-12-31)

The corrected POC was verified twice on exact PR head `b9d5d1300916c39c0bb9e20ca80602f03027efe5`:

- Main CI Run #958: `verify`, `build-owner-android-apk`, and `pg-session-jwt-isolated-poc` all PASS. The pinned upstream extension installed into disposable PostgreSQL 17.12 and its test suite reported **16 passed, 0 failed**.
- Standalone workflow Run #957: PASS; the same pinned upstream test suite reported **16 passed, 0 failed**.
- The standalone workflow's manifest checks were corrected to validate the exact pinned upstream manifest. No extension implementation source was patched; the only source adjustments are narrow, fail-closed test-only corrections in the disposable upstream checkout.
- These are source-build and vanilla PostgreSQL tests only. They do not exercise Neon `cloud_admin` ownership, Neon Auth token claims, Neon Function startup parameters, the actual `DATABASE_URL` connection mode, Runtime grants, or pool reuse.

**Disposition:** retain `pg_session_jwt` as a conditional candidate, not an implementation selection. The upstream technical feasibility gate is PASS; the Neon integration gate remains BLOCKED / NOT TESTED. Before any code or migration is proposed, a separate read-only/isolated investigation must establish (a) whether the Function uses a direct Neon endpoint or pooled endpoint without disclosing the connection string, (b) whether the Function platform can safely supply the public JWK as a startup parameter to every physical connection, (c) a per-physical-connection monotonic internal-token `jti` lifecycle across pool checkout, reset, reconnect, and concurrency, and (d) exact `smh_api_runtime` access to the extension's `auth` schema/functions on a disposable Neon branch. Do not enable Data API or switch connection modes to work around a failed gate.

If any of these requirements cannot be proven, reject this extension for the current Function architecture and keep authorization in the verified API boundary while separately hardening database privileges and removing SECURITY DEFINER paths that trust mutable JWT GUCs. Do not replace it with a symmetric HMAC verifier until a documented, independently reviewed constant-time MAC verification primitive and key-isolation model are available. No fallback may trust `request.jwt.claims` or `app.signed_context` as proof.

No Development/Production DB change, extension installation, key provisioning, Function deployment, or RLS change was performed for these CI runs.

## 4.6. Actual Development Function connection-mode evidence (read-only, 2026-12-31)

The previous uncertainty about the Function's configured connection mode is resolved using an existing, secret-free runtime diagnostic. No environment value or connection string was retrieved.

- The exact PR-head source `backend/neon-function/runtime-utils.mjs` classifies the configured connection string using only `new URL(connectionString).hostname`; it returns `pooled` when the hostname contains `-pooler`, and the diagnostic deliberately emits only this classification (never the URL).
- Existing Development Function logs for service `neon-function/smhapi` were queried with the exact `[runtime-identity]` message filter. Twenty recent records across 2026-12-29 and 2026-12-30 consistently reported `connectionMode: "pooled"`.
- The same records reported both `currentUser` and `sessionUser` as `smh_api_runtime`; the allowlisted privilege snapshot showed the expected protected-column update privileges as false. No user identifiers, JWTs, connection strings, or credentials were returned in this check.
- Neon control-plane endpoint metadata separately reports `pooler_enabled: false` for the Development read-write endpoint. This metadata does not override the Function's runtime classification: the Function's actual configured connection-string hostname is classified as pooled. Do not infer the Function URL from endpoint metadata alone.
- The source's `node-postgres Pool` is process-level with `max: 5`; the observed pooled URL therefore places the existing Function runtime on the exact connection mode that Neon documents as rejecting the `pg_session_jwt.jwk` startup parameter for its custom-setup path.

**Architecture decision:** the direct-connection/startup-JWK requirement is now a confirmed incompatibility with the current Development Function configuration, not merely an unknown. Do not install or enable `pg_session_jwt`, and do not switch the Function to a direct connection as an unapproved workaround. Changing connection mode would alter connection capacity, concurrency, cold-start, and failure characteristics and requires a separate architecture review and explicit approval. For the current Function architecture, reject `pg_session_jwt` as the DB authorization-context solution.

The actual Managed Auth token's numeric `jti` shape remains unverified. The current `auth-utils.mjs` deliberately preserves only `sub`, `iss`, `aud`, and `exp` in its reduced `jwtClaims` object; it does not preserve or log `jti`. Do not infer absence or presence of `jti` from that reduced object, and never log or request a raw JWT. This remaining unknown does not change the rejection decision because the pooled-connection startup-JWK gate already fails.

**Safe next direction:** retain JWT signature/issuer/audience/expiry verification at the Function boundary; independently review and harden the existing database privilege boundary and SECURITY DEFINER routines that trust mutable GUC claims. Any such implementation work requires a separate threat model, exact-head CI, disposable PostgreSQL adversarial tests, and explicit DB migration approval before applying anything to Development. No database, Function configuration, secret, deployment, or RLS changes were made during this read-only investigation.


## 4.7. Owner database authorization boundary review (source audit, 2026-12-31)

This review inspected the exact PR source at `9acbed02affdf57422842f67ef534e405f4509ee`, including `owner.mjs`, `auth-utils.mjs`, `authenticated-context.mjs`, and migrations `0001`, `0003`, `0006`, `0012`, `0013`, and `0015`. It is a source-level review; it did not execute SQL against either Neon branch or change any database state.

### Confirmed authorization path

- `createAuthenticator()` verifies the bearer JWT with the configured JWKS, issuer, audience, and EdDSA algorithm; it requires a positive integer `exp` and UUID `sub`.
- `handleOwner()` rejects missing users and, inside `inAuthenticatedTransaction()`, checks `public.app_owner_authorities` for the verified `user.id` before it calls the appointment/revocation routines.
- The Runtime role receives EXECUTE on the narrowly scoped Owner SECURITY DEFINER functions, but migration 0012 does not grant Runtime direct INSERT/DELETE on the Owner authority, application role, or audit tables. The dedicated `smh_admin_authority_owner` role is NOLOGIN and Runtime is explicitly prohibited from being its member.
- Migration 0013 applies the same pattern to `private.bootstrap_primary_owner()`: dedicated definer ownership and EXECUTE for Runtime, without direct Runtime INSERT on the authority or role tables.
- Migration 0015's `private.get_migration_status()` is a fixed, argument-free, read-only SECURITY DEFINER function owned by a separate NOLOGIN reader role. It does not use caller identity claims.

### Confirmed trust-boundary defect

The following SECURITY DEFINER routines authorize the actor by reading the mutable custom GUC `request.jwt.claims`:

- `private.appoint_admin(uuid,text)` — migration 0012.
- `private.revoke_admin(uuid,uuid)` — migration 0012.
- `private.bootstrap_primary_owner(uuid,text,text)` — migration 0013.

Each checks `session_user = 'smh_api_runtime'` and compares its actor parameter to `current_setting('request.jwt.claims', true)::jsonb ->> 'sub'`. The transaction helper sets that GUC from a JWT already verified by the Function, which is correct for the ordinary API call path. However, PostgreSQL permits a SQL-capable Runtime session to set a custom GUC itself. Therefore the comparison does not independently authenticate the actor inside PostgreSQL.

**Threat-model consequence:** if an attacker obtains arbitrary SQL execution as `smh_api_runtime` (for example, through a future SQL injection or another compromised query path), the attacker can set `request.jwt.claims` to an Owner subject and invoke the granted SECURITY DEFINER routines. The routines' internal authority-table check then sees the real Owner row but cannot distinguish the forged GUC from the Function-verified identity. This is a conditional arbitrary-SQL impact, not evidence that the current HTTP Owner endpoint is unauthenticated or that a SQL injection has been found.

### Related controls and residual limits

- Owner HTTP queries inspected in `owner.mjs` use parameter placeholders for user-controlled values; the outer verified-identity check remains effective for the normal API path.
- The current Development database catalog audit recorded no RLS on the 20 inspected public tables. Tenant separation is therefore enforced by API query scoping and Runtime column/table grants, not by PostgreSQL row policies. This source review does not extend that live catalog result to Production.
- The Customer bootstrap routine in migration 0006 is a distinct signed-token path with a private key registry and replay table; it does not rely on `request.jwt.claims` for its subject. Its HMAC comparison uses bytea inequality, for which constant-time behavior has not been established. Do not conflate this with the Owner GUC defect.
- Removing the GUC comparison alone is **not** a safe fix: because Runtime has EXECUTE on the SECURITY DEFINER routines, doing so without replacing the check with an independently verified capability would let any Runtime SQL caller supply an arbitrary actor.
- Granting Runtime direct writes to Owner/role tables is also not an acceptable shortcut; it would widen the damage available to arbitrary SQL and bypass the existing narrow mutation boundary.

### Disposition / required next design gate

Keep the current outer Function JWT verification and Owner authority check. Do not treat the GUC as database proof, do not enable RLS against it, and do not modify the three SECURITY DEFINER routines until an alternative actor-authentication mechanism is independently proven.

The next design must compare only evidence-backed options that work with the current pooled Neon Function architecture. It must preserve dedicated NOLOGIN definer ownership and least privilege, provide a database-verifiable capability unavailable to Runtime SQL callers, and avoid an unproven constant-time claim. If no acceptable verifier primitive is available, explicitly document the residual arbitrary-SQL risk and prioritize prevention/detection of SQL injection plus query/privilege audits rather than shipping a false security fix.

Before implementation, add disposable PostgreSQL adversarial tests that connect as the exact Runtime role, forge `request.jwt.claims`, call each exposed SECURITY DEFINER routine, and prove that forged identity cannot appoint/revoke an admin or bootstrap authority. Also test valid Function-minted context, wrong subject, expired context, concurrent use, transaction rollback, and Runtime inability to read verifier material or assume the definer role. These tests must run only against the guarded local test database; applying any migration to Development still requires separate explicit approval.

No code path, migration, role, grant, RLS policy, secret, Neon configuration, Function deployment, or Production state was changed by this source audit.


### Additional test-harness evidence

The existing `backend/neon-function/owner-bootstrap-postgres.integration.test.mjs` creates a real `smh_api_runtime` LOGIN role in its disposable PostgreSQL database. Its `callBootstrap()` helper connects through that Runtime pool and calls `set_config('request.jwt.claims', ..., true)` before invoking `private.bootstrap_primary_owner()`. This demonstrates that a SQL-capable Runtime session can set the custom GUC; the helper's normal test values represent intended verified callers, so the test does not currently prove rejection of an attacker-forged Owner subject. The suite checks wrong-actor mismatch and direct table-write denial, but it lacks the adversarial case where an untrusted Runtime caller sets the Owner subject and supplies the same actor ID. That exact negative test is required before a future mitigation can be considered complete.


### Disposable PostgreSQL reproduction test added (2026-12-31)

The guarded CI-only Owner bootstrap integration suite now includes an explicit security-finding reproduction. It connects as the test `smh_api_runtime` role, sets `request.jwt.claims.sub` to the designated Owner UUID itself (without a Function-verified JWT), and invokes `private.bootstrap_primary_owner()`. The test records whether this forged Runtime identity can claim the Owner authority and create the admin role/audit event.

This test is intentionally named and documented as a **vulnerability reproduction**, not as accepted authorization behavior or a mitigation. It runs only when `CI=true` and the configured source database is the exact localhost `/shwe_mong_hsat_test` target; the harness creates its own disposable database. A future fix must invert this expectation and prove the forged call is rejected while a separately verified Function-minted capability succeeds. The test does not connect to Neon Development or Production.

## 4.8. Pooled-compatible verifier and privilege-boundary options (research, 2027-01-01)

A fresh review of the PostgreSQL 17 crypto surface narrows the viable choices. The Development catalog evidence above is PostgreSQL 17.12 with `pgcrypto` 1.3 installed and `pgsodium` absent from `pg_available_extensions`; the actual Function connection is pooled, so the `pg_session_jwt` startup-JWK path has already been rejected for this architecture.

### Built-in pgcrypto is not a DB-side signature verifier

The PostgreSQL documentation for `pgcrypto` lists `digest`, `hmac`, password hashing, PGP encryption/decryption, raw encryption, random-data, and OpenSSL support functions. Its PGP limitations explicitly state **no support for signing**. Therefore `pgp_pub_encrypt` / `pgp_pub_decrypt` are not a substitute for signature verification: they implement encryption/decryption, not a public-key signature verifier. The documentation also states that pgcrypto does not resist side-channel attacks and that data/passwords move in clear text between the database and clients. This is direct documentation evidence, not a claim based on function-name inference.

- PostgreSQL pgcrypto documentation: https://www.postgresql.org/docs/17/pgcrypto.html
- The installed Development `pgcrypto` version does provide HMAC, but ordinary `bytea` equality is not documented as constant-time.
- No supported constant-time MAC comparison primitive has been established for this Neon branch.
- Do not implement signature verification by abusing PGP encryption/decryption, and do not treat a PL/pgSQL byte loop or `bytea = bytea` as proven constant-time.
- Do not infer that OpenSSL APIs or arbitrary algorithms available in another PostgreSQL build are callable as SQL verification functions in this Neon environment.

### Current option disposition

| Option | Disposition | Reason |
|---|---|---|
| Neon `pg_session_jwt` | REJECTED for current Function architecture | Actual Development Function diagnostics consistently show pooled connections; documented startup-JWK custom setup requires a direct connection. |
| PostgreSQL 17 `pgcrypto` | NOT SUFFICIENT | HMAC exists, but no proven constant-time comparison; PGP supports encryption/decryption and explicitly does not support signing. |
| `pgsodium` | UNAVAILABLE in inspected Dev catalog | Not listed in `pg_available_extensions`; no installation or external enablement assumed. |
| Mutable custom GUC (`request.jwt.claims`, `app.signed_context`) | REJECTED as proof | A SQL-capable Runtime caller can set it. |
| Application-only verified JWT + current shared Runtime role | VALID for normal API path, DEFENSE-IN-DEPTH GAP | Does not independently protect SECURITY DEFINER calls if arbitrary SQL is obtained as that same Runtime role. |
| Separate privileged DB identity / narrowly isolated Owner command path | DESIGN CANDIDATE — NOT IMPLEMENTED | May remove sensitive routine EXECUTE from the general Runtime identity and route privileged mutations through a separately authenticated, least-privilege connection/service. Requires threat-model and isolation proof. |

### Candidate to investigate next: split the privileged database identity

Because the current pooled-compatible database crypto surface does not provide a proven verifier, investigate privilege separation rather than inventing cryptography:

1. Keep `smh_api_runtime` as the general application DB identity. Revoke its EXECUTE on Owner authority mutation routines only after a replacement path is ready and tested.
2. Introduce a distinct NOLOGIN definer owner as today, plus a separate narrowly scoped LOGIN identity (or isolated privileged service) that can invoke only the required Owner/bootstrap SECURITY DEFINER routines. Do not make it a member of the definer owner role and do not grant it direct table writes.
3. Make the privileged connection available only to the dedicated Owner/bootstrap handler. It must verify the external Managed Auth JWT itself, enforce the App Owner authority check using the verified subject, and issue only fixed, parameterized calls. No user-controlled SQL, generic query endpoint, or client-supplied actor identity is allowed through this channel.
4. Keep the privileged credential out of the general Runtime DB session and inaccessible to SQL executed through `smh_api_runtime`. Prefer a separately isolated Function/service boundary if the platform's environment/connection model cannot demonstrate this separation.
5. Explicitly document the revised threat model: this limits arbitrary SQL obtained through the general Runtime identity; it does not protect against Function process compromise, privileged-handler code execution, credential theft, or a malicious deployment.
6. Prove the design in disposable PostgreSQL CI: general Runtime cannot EXECUTE Owner mutation routines, cannot SET ROLE to the privileged login/definer role, and cannot read privileged credentials or tables; the dedicated handler identity can call only the intended routines; missing/invalid JWT and non-Owner JWT are rejected before privileged SQL; valid Owner flow succeeds; cross-request/pool isolation, rollback, concurrency, and audit actor provenance pass.
7. Verify Neon pooled endpoint support, connection limits, cold-start and pool lifecycle before any runtime implementation. Do not switch the existing Function's connection mode as a workaround.

This is a design candidate only. It is not equivalent to cryptographic DB-side identity verification: trust moves to a separate, access-controlled application boundary and a distinct database identity. If that boundary cannot be isolated from the general Runtime SQL channel, reject this candidate too and document the residual arbitrary-SQL risk rather than weakening checks.

### Immediate security-test scope

The current reproduction test proves the bootstrap routine can be called with a forged Owner GUC. The source audit identifies three affected routines. Before any mitigation is proposed, the disposable harness must also reproduce the forged actor path against `private.appoint_admin(uuid,text)` and `private.revoke_admin(uuid,uuid)`, where the migration/test schema permits those routines to be loaded safely. If the current harness does not include migration 0012 or its prerequisite schema, build a separate isolated test fixture from the exact migration source; do not simulate the functions with handwritten SQL. The reproduction tests must remain clearly marked as findings until a mitigation PR inverts their expected outcomes.

No runtime code, migration, role, grant, secret, Neon configuration, Function deployment, Production state, or RLS policy was changed by this research.

## 4.9 Exact-migration forged-GUC reproductions and corrected CI (2027-01-01)

The Owner authority PostgreSQL integration suite now applies the repository's exact migrations 0012 and 0013 in order to its guarded disposable PostgreSQL database. It does not handwrite or patch the privileged function definitions or grants. Migration 0013 supplies the function-owner `SELECT(user_id)` column grant on `public.profiles` required by the migration 0012 INSERT/ON CONFLICT execution path.

On source commit `ead93c19574d4899ee6bcacc6d64c46e8a7c40a2`, Main CI run `53015591623` completed the verification job successfully: 35 test files and 392 tests passed, including both exact migration 0012 forged-`request.jwt.claims` reproductions for `private.appoint_admin` and `private.revoke_admin`. The tests demonstrate that a SQL-capable `smh_api_runtime` session can forge the mutable GUC and exercise the SECURITY DEFINER functions; they are vulnerability reproductions, not mitigations. Main CI Android debug APK build and upload also passed (artifact ID `18351246176`).

The isolated PostgreSQL 17.12 upstream `pg_session_jwt` POC jobs in Main CI run `53015591623` and Standalone run `53015591677` were still initializing PostgreSQL at the time of this update. They are not counted as passing. These vanilla PostgreSQL tests do not establish Neon compatibility; the current Function's pooled connection mode remains a disqualifying constraint for the startup-JWK approach.

No Neon branch or Production database was accessed or changed, and no migration was applied to a live environment.


## 4.10. Final exact-head CI POC verification (2027-01-01)

Both isolated POC workflows have now completed successfully on exact PR head `a869d17c9fae078df679bf521e1e88ca0b194738`:

- Main CI run `53016334697`: `verify` PASS; Android debug APK build/upload PASS; isolated PostgreSQL 17.12 `pg_session_jwt` build/install/upstream test PASS (16 passed, 0 failed).
- Standalone POC run `53016334694`: PASS (16 passed, 0 failed).
- The main `verify` job includes 35 test files / 392 tests, including the exact-migration 0012/0013 forged-GUC Owner authority reproductions. The Android artifact was uploaded as artifact `18350138957`.

This closes only the reproducible upstream vanilla PostgreSQL build/test gate. It does not change the Neon compatibility decision: the actual Development Function uses pooled connections and the documented startup-JWK path is incompatible. `pg_session_jwt` remains rejected for the current architecture. No Neon or Production state was changed.

## 4.11. Separate Owner command identity — implementation constraints before a mitigation PR

The next candidate is a separate database LOGIN identity for the narrow Owner command path, not a cryptographic DB-context verifier. Before implementation, the design must satisfy all of the following:

1. Create a distinct LOGIN role (candidate name `smh_owner_command`) with no superuser, create-role, create-database, replication, bypass-RLS, or role-inheritance attributes. It must not be a member of `smh_admin_authority_owner`, `shwe_mong_hsat_app`, or any elevated role.
2. Grant it EXECUTE only on the exact Owner mutation/bootstrap SECURITY DEFINER routines. It must receive no direct INSERT/UPDATE/DELETE on profiles, roles, owner-authority, or audit tables; no schema CREATE; no generic SQL execution endpoint; no ability to SET ROLE.
3. Revoke EXECUTE on those mutation routines from `smh_api_runtime` and PUBLIC. The general Runtime must fail closed if it attempts any of the three routines, even after forging `request.jwt.claims`.
4. Route privileged calls through a dedicated pool/handler that uses only the separate credential, verifies the external JWT (JWKS, issuer, audience, algorithm, expiry, UUID subject) before checkout, checks Owner authority, and issues fixed parameterized SQL. The request body must never supply actor identity or SQL text. Ordinary Customer/Shop Owner/Rider/Admin and catalogue traffic must continue using the existing general pool.
5. Prove that arbitrary SQL as `smh_api_runtime` cannot access the privileged credential, open/use the privileged pool, or invoke its database identity. The threat model must explicitly exclude Function process compromise, privileged-handler code execution, credential theft, and malicious deployment; this split is not cryptographic proof inside PostgreSQL.
6. Preserve the existing NOLOGIN definer owner and its narrow table grants. The new LOGIN identity must not own the functions or inherit the definer role.
7. Test both positive and negative cases from exact migrations: general Runtime cannot execute `appoint_admin`, `revoke_admin`, or `bootstrap_primary_owner`; the dedicated command identity can call only those exact routines; non-Owner and missing/invalid JWT requests are rejected before privileged SQL; valid Owner requests preserve actor audit provenance; rollback, concurrency, pool reuse, reconnect, and failure paths do not leak identity or leave partial writes.
8. Add a new forward-only migration (candidate version 16) and test its preflight/postconditions against the exact migration sequence in disposable PostgreSQL. Do not rewrite migrations 0012/0013. No live Development migration, secret provisioning, Function deployment, or Production change is included in the PR.
9. Verify Neon pooled endpoint support, per-role connection limits, secret availability, and cold-start behavior before runtime integration. If the platform cannot isolate the separate credential from general Runtime SQL, reject this option rather than silently weakening the boundary.

This design is not yet an implementation or a claim that the vulnerability is fixed. The forged-GUC tests remain vulnerability reproductions until a later mitigation change makes them reject the general Runtime caller and separately proves the authorized command path. A migration source file and CI tests do not authorize applying that migration to Development or Production.
