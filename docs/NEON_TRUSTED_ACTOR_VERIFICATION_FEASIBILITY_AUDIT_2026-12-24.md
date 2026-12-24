# Neon Trusted Actor Verification Feasibility Audit — 2026-12-24

**Status:** Read-only official-documentation, source, and Development catalog feasibility audit.
**Repository:** `sangfa727-sketch/Shwe-moung-Hsat`
**Branch:** `feat/neon-backend-foundation`
**Baseline before this audit:** `1835e056264c8e1001e4921f45a456112e2c814b`
**Neon target:** Project `steep-hill-42532956`, Development branch `br-cool-grass-bid0kcxw`, database `shwe_mong_hsat`.
**Production:** Not accessed.
**Non-actions:** No DDL, extension install, role/grant changes, settings, secrets, Function config, deployment, or branch creation.

## 1. Executive decision

**NO-GO for operational identity/RLS activation at this time.**

Two candidate paths were examined:

1. Neon `pg_session_jwt` with Ed25519 JWK verification — a real Neon-supported mechanism, but its documented custom-session setup requires a direct/unpooled connection, an Ed25519 JWK, and integer monotonically increasing `jti` values per backend session. Neon explicitly says the pooled connection string rejects the JWK startup parameter. The current Function architecture uses a shared PostgreSQL pool created from `DATABASE_URL`; therefore this is not a drop-in replacement and would require a separately reviewed connection architecture and proof that real Managed Better Auth JWTs satisfy the `jti` contract.
2. Existing custom HMAC signed context — Node-side signer exists, but a database verifier is absent. The existing proposed verifier uses `pgcrypto.hmac()`; ordinary PostgreSQL bytea equality has no documented constant-time guarantee. PostgreSQL's own pgcrypto documentation explicitly says pgcrypto does not resist side-channel attacks. Do not represent this as a constant-time verifier.

**Recommended next design direction:** Prefer investigating a vetted Ed25519 verification path in PostgreSQL only if Neon officially supports the required verifier primitive and the Function can safely use the required connection/session lifecycle. Otherwise, investigate a supported architecture in which the Function remains the only trusted JWT verifier and operational SQL is inaccessible to the runtime role except through a narrow, non-forgeable authorization boundary. Do not proceed with RLS actor identity based on a caller-set GUC or caller-supplied actor UUID.

No available evidence currently proves that either option is ready for this app.

## 2. Live Development catalog evidence (read-only)

A read-only Neon SQL query was run on the named Development branch/database:

| Check | Observed result |
|---|---|
| PostgreSQL server version | `17.12 (48557119)` |
| Database | `shwe_mong_hsat` |
| Installed `pgcrypto` | `1.3` |
| Installed `pg_session_jwt` | No extension row (not installed) |
| `pg_session_jwt` availability | Listed in `pg_available_extensions` |
| `pgcrypto` availability | Listed in `pg_available_extensions` |

Interpretation:
- `pg_session_jwt` being available does not mean it is installed, initialized, configured, or approved for this project.
- This audit did not install it. Neon documentation says it is automatically installed when Neon Data API is enabled and must not be installed manually. Enabling Data API is not authorized and is not proposed as a shortcut.
- `pgcrypto` being installed does not provide evidence of a constant-time MAC comparison.

## 3. Neon `pg_session_jwt` findings

Official Neon documentation:
https://neon.com/docs/extensions/pg_session_jwt

For custom setups, Neon documents:
- JWK supplied at connection startup through `PGOPTIONS` / `pg_session_jwt.jwk`;
- use a direct (unpooled) connection string;
- pooled connection strings reject the `pg_session_jwt.jwk` startup parameter;
- JWK must be Ed25519 OKP/Ed25519; RSA and EC keys are rejected;
- initialize the session with `auth.init()`, then call `auth.jwt_session_init(jwt)`;
- the token must contain an integer `jti`;
- within one backend session, each initialized token's `jti` must be strictly greater than the previous token's `jti`;
- signature and `exp` are checked by `auth.jwt_session_init()`;
- no-JWK fallback relies on `request.jwt.claims`, which Neon explicitly warns is a modifiable regular Postgres parameter.

### Fit assessment for Shwe Mong Hsat

| Requirement | Evidence | Result |
|---|---|---|
| Postgres 17 support | Development database is PG 17.12; extension appears in available extensions | Candidate, not yet installed/tested |
| Ed25519 JWT verification | Neon documents Ed25519 JWK only | Conditional |
| Actual Managed Better Auth token has integer `jti` | Not inspected; sanitized real claim names/types unavailable in this audit | **Unproven blocker** |
| `jti` monotonicity per backend session | No app-specific evidence | **Unproven blocker** |
| Existing pooled Function connection | Neon docs say pooled connection rejects JWK startup parameter | **Incompatible as-is** |
| Direct connection lifecycle | Could avoid the pooled startup restriction but requires architecture, concurrency, scaling, and resource analysis | Not approved |
| Transaction/connection reuse | Must test initialization, token replacement, reconnect, rollback, and session reuse | Not proven |
| Data API dependency | Enabling Data API is not approved and would change architecture/surface area | Do not enable as shortcut |

The existing app must not assume its JWT has a suitable `jti` merely because it is issued by Better Auth. Obtain a real Development test token only through a secure test flow, inspect only sanitized claim names and JSON types, and never log or commit token bytes.

### Important distinction

The Neon Data API's JWK validation path and the custom direct-connection `pg_session_jwt` path are different integration modes. The existence of a working Data API integration does not prove the same startup and token lifecycle can be reproduced by this app's pooled Neon Function.

## 4. HMAC + pgcrypto findings

Official PostgreSQL 17 pgcrypto documentation:
https://www.postgresql.org/docs/17/pgcrypto.html

- `hmac(data, key, type)` calculates a keyed MAC.
- That establishes message authenticity only if the verifier securely compares the expected and received MACs.
- PostgreSQL's documentation explicitly states pgcrypto does not resist side-channel attacks.
- A normal SQL equality comparison is not documented as constant-time.

Therefore:
- Do not claim that `pgcrypto.hmac(...) = supplied_mac` is a constant-time comparison.
- Do not write a custom PL/pgSQL comparison loop and label it constant-time without independent cryptographic review and compiled/runtime evidence.
- Do not store an HMAC signing secret in a runtime-readable database table.
- The current HMAC verifier design remains blocked unless a vetted, supported, constant-time verifier is independently demonstrated.

## 5. Asymmetric verification candidate

An asymmetric design could keep the signing private key outside the database and give the database only a public verification key. This materially improves key-compromise separation compared with HMAC, but it does not by itself establish feasibility.

Required proof:
1. Identify a Neon-supported, maintained PostgreSQL verifier for Ed25519 signatures (or another approved algorithm).
2. Verify the function is available on PG 17.12 and can be installed/configured under Neon managed-service constraints.
3. Confirm it verifies signatures using a vetted constant-time cryptographic implementation; obtain upstream provenance/version and review.
4. Ensure runtime cannot replace the verifier, change the public key, or call a generic signing oracle.
5. Verify canonical envelope encoding, audience, subject, issued/expiry time, key ID, and replay policy.
6. Cross-runtime known-answer vectors must pass between Node signer and PostgreSQL verifier.
7. If Neon does not support such a primitive, stop; do not substitute custom SQL crypto.

No suitable installed/available Neon extension has yet been proven by this audit. This is an investigation item, not a recommendation to install an arbitrary extension.

## 6. Current Function and threat boundary

The current Function:
- verifies the caller's Better Auth JWT in application code;
- uses a shared pool from `process.env.DATABASE_URL`;
- does not import or invoke the signed-context prototype in current route paths;
- currently exposes only health/profile endpoints;
- has no order lifecycle endpoints.

The application JWT verification remains the current route-level authentication boundary. However, it does not make caller-set PostgreSQL GUCs trustworthy under arbitrary SQL execution as the shared runtime role.

Until a database-verifiable actor context exists:
- keep operational tables inaccessible to runtime;
- keep shop/rider/order operational capabilities false;
- do not enable RLS policies that rely on raw caller-set GUC identity;
- do not expose lifecycle write functions that accept a caller-supplied actor ID;
- continue to parameterize SQL and prevent SQL injection, but do not claim that this alone makes a forgeable GUC safe against the stated arbitrary-SQL threat model.

## 7. Recommended next proof sequence

### Gate A — Real Managed Auth token compatibility (read-only)
- Use a dedicated Development test identity and obtain a token through the normal app auth flow.
- Record only claim names and JSON types; redact values, especially `sub`, `jti`, `exp`, `iss`, and `aud`.
- Confirm `jti` presence, integer type, and actual behavior across newly issued tokens.
- Do not log token strings or place them in GitHub issues, commits, or audit files.

### Gate B — Neon connection feasibility (isolated proof, no production)
- Review Neon Function runtime/driver support for direct, unpooled connections and startup parameters.
- Determine whether a direct connection per request is operationally acceptable; quantify connection limits, cold starts, concurrency, reconnects, and resource costs.
- Test two identities on the same physical backend session, monotonic `jti`, token expiry, session reinitialization, and backend replacement.
- Any live database test that installs extensions, changes settings, or changes grants requires separate explicit Development approval.

### Gate C — Constant-time verifier feasibility
- Identify a vetted Neon-supported asymmetric verification primitive and verify PG17 compatibility.
- If unavailable, retain the no-go. Do not use pgcrypto bytea equality as a constant-time substitute.

### Gate D — DB write boundary
- Only after A–C pass, design DB-owned narrow command functions whose actor comes from the verifier, never from request arguments.
- Prove least-privilege grants, function owner/search_path/EXECUTE ACLs, RLS owner bypass, role revocation, nonce replay protection, and pool A→B isolation.
- Keep operational capability flags false until all adversarial tests pass.

## 8. Adversarial tests still required

- forged GUC and raw claims;
- tampered signature/payload/subject/audience/key ID;
- expired/future token and integer overflow;
- replay same token in a second transaction;
- repeated policy evaluation in the same transaction;
- A→B pooled/direct session reuse;
- stale/revoked role and membership;
- cross-customer, cross-shop, cross-rider access;
- arbitrary SQL under runtime role;
- function replacement, search_path shadowing, PUBLIC EXECUTE, owner/BYPASSRLS bypass;
- concurrent lifecycle commands and rollback atomicity.

## 9. Explicit non-actions

No extension installation, Data API enablement, JWK configuration, Function pool change, new connection string, secret provisioning, DDL, grants, roles, RLS, migrations, deployment, Production access, or PR merge was performed or authorized.

**Final result: NO-GO.** The existing Neon native JWT verifier is technically real but incompatible with the current pooled architecture as documented. The HMAC + pgcrypto path does not meet the constant-time proof gate. Continue with a read-only Managed Auth claim audit and vetted asymmetric-verifier research; do not implement operational authorization yet.

## 10. Managed Better Auth Development configuration follow-up (read-only)

A further read-only inspection was performed against Neon Auth on Development branch `br-cool-grass-bid0kcxw` on 2026-12-24. No user token was retrieved, decoded, logged, or stored.

Observed sanitized configuration:
- Integration provider: `better_auth`.
- Email/password authentication: enabled; sign-up allowed.
- Organization plugin: enabled (organization limit 10; membership limit 100).
- Magic Link plugin: disabled.
- Phone Number plugin: disabled.
- Neon Auth logs export: enabled.
- JWKS URL is configured; its URL and any credentials are intentionally not reproduced here.

Interpretation:
- This confirms the Development branch is integrated with Neon Managed Better Auth and identifies its configured authentication methods/plugins.
- It does **not** establish the claim schema of a token issued to an actual application user.
- It does **not** prove that a session JWT contains `jti`, that `jti` is a JSON integer, or that values are monotonically increasing across newly issued tokens.
- Enabling Auth log export does not authorize retrieving or publishing user identifiers, IP addresses, user agents, token values, or other personal/authentication data. No auth event logs were queried for this audit.

**Gate A remains BLOCKED** pending a dedicated Development test login and a local, safe diagnostic that reports only claim names and JSON types. Claim values and the complete token must remain redacted and must never be committed.

## 11. Managed Auth JWT plugin contract — custom-claim constraint (2026-12-24)

A further official Neon Agent Skill inspection was performed from `neondatabase/agent-skills`, path `plugins/neon-postgres/skills/neon-auth/SKILL.md` (source blob `300b7a73ede4f5e9334a908ea2f49e4f01891fff`).

The current Managed Auth plugin matrix explicitly describes JWT support as:
- EdDSA (Ed25519);
- 15-minute expiry;
- **no custom claims**;
- default Managed client retrieval via `.token()` returning `data.token`.

This matches the application's existing `neonAuth.token()` retrieval path. It also establishes an important architecture constraint: the app must not assume it can add a custom integer `jti` to Managed Auth JWTs through the supported Managed SDK/configuration surface.

### Consequence for pg_session_jwt

- Neon `pg_session_jwt` requires an integer `jti` and strictly increasing values for successive tokens initialized on the same backend session.
- Managed Auth's documented no-custom-claims contract means there is no supported app-level route identified to inject the required claim.
- The docs/skill do not explicitly enumerate every built-in claim or prove that a default `jti` is absent. Therefore this is a **strong compatibility blocker**, not a claim that an actual token was inspected.
- A sanitized real Development token diagnostic remains useful to verify whether a default `jti` is present and what JSON type it has. It cannot be used to assume custom-claim support.
- Do not change Managed Auth, add a custom auth server, switch identity providers, or replace the login architecture as a workaround without a separate design and explicit approval.

### Updated decision

**Keep `pg_session_jwt` NO-GO for the current Managed Better Auth + pooled Function architecture.** Even if a default token happens to contain a suitable `jti`, the existing Function's pooled connection incompatibility remains. If no suitable default `jti` exists, the Managed Auth no-custom-claims contract blocks satisfying that requirement without an identity architecture change.

The next investigation should prioritize a Neon-supported, vetted asymmetric verifier or another independently proven non-forgeable DB authorization boundary that does not require modifying Managed Auth claims. If no such supported mechanism is proven, keep operational capabilities disabled. No auth settings, tokens, DB schema, extensions, grants, RLS, Function configuration, or Production resources were changed.


## 12. Neon-supported asymmetric PostgreSQL verifier survey (2026-12-24)

A read-only review was performed against Neon's official Postgres extension catalog (last updated 2026-12-22):
https://neon.com/docs/extensions/pg-extensions

For the project's PostgreSQL 17 target, the catalog lists `pg_session_jwt` 0.5.0, `pgcrypto` 1.3, and `pgjwt` 0.2.0. It does **not** list `pg_ed25519`, `ed25519`, or `pgsodium`. The catalog states that Neon-managed roles cannot install extensions outside Neon's supported list.

Candidate assessment:

| Candidate | Evidence | Decision |
|---|---|---|
| Neon `pg_session_jwt` | Officially supported on PG17; Ed25519 JWK verification, but custom setup requires direct/unpooled connection and integer monotonic `jti` | **NO-GO** for current Managed Auth + pooled Function design |
| `pg_ed25519` / `ed25519` | Upstream GitHub project exposes Ed25519 sign/verify functions, but it is absent from Neon's supported extension catalog. Its README describes a portable C ref10 implementation; this audit found no independently adequate constant-time/security-maintenance evidence or Neon packaging/support evidence | **Not installable/proven on Neon; reject as production candidate** |
| `pgsodium` | Not present in Neon's supported extension catalog | **Not a Neon-supported option based on current catalog** |
| `pgjwt` 0.2.0 | Listed by Neon on PG17, but upstream implementation depends on `pgcrypto` and implements HMAC JWT operations; it is not an Ed25519/public-key verifier. PostgreSQL's pgcrypto side-channel warning remains relevant | **Does not satisfy asymmetric verifier gate** |

Sources reviewed:
- Neon extension catalog: https://neon.com/docs/extensions/pg-extensions
- Neon PostgreSQL compatibility / managed extension constraints: https://neon.com/docs/reference/compatibility
- `pg_ed25519` upstream README and source tree: https://github.com/cardano-community/pg_ed25519
- `pgjwt` upstream project: https://github.com/michelp/pgjwt
- PostgreSQL pgcrypto security warning: https://www.postgresql.org/docs/17/pgcrypto.html

The upstream existence of an extension is not evidence that Neon packages or supports it. Likewise, an exposed `verify` function name is not proof of constant-time behavior, maintenance quality, or suitability as a database authorization boundary.

### Updated asymmetric-verifier conclusion

**No Neon-supported, independently vetted asymmetric PostgreSQL verifier has been identified for PG17.12 in this survey.** Do not attempt to install an arbitrary extension, compile custom native code, or substitute `pgjwt`/HMAC equality. The asymmetric-verifier path remains **NO-GO / unsupported by current evidence**.

### Next architecture investigation

The next read-only design task is to test whether the Function can be made the exclusive database access boundary without granting the runtime role arbitrary SQL capability. This must be assessed against the actual Neon Function/connection model and role grants. Any acceptable design must ensure:
- no browser/client can connect to PostgreSQL directly;
- runtime callers cannot submit arbitrary SQL or choose actor UUID/role;
- all operational writes pass through a narrow, reviewed command surface;
- database grants prevent runtime from bypassing that surface;
- RLS/SECURITY DEFINER ownership and search_path behavior cannot be abused;
- replay/idempotency, transaction atomicity, and cross-tenant isolation are enforced and adversarially tested.

This is an investigation only, not approval to change grants, roles, RLS, schema, Function configuration, or runtime architecture.

**No extension was installed; no database, auth, Function, secret, migration, deployment, or Production resource was changed.**


## 13. Neon Function exclusive DB-boundary and live runtime ACL audit (2026-12-24)

A read-only inspection was performed against Development branch `br-cool-grass-bid0kcxw`, database `shwe_mong_hsat`, using the actual `smh_api_runtime` login. Neon Function metadata and PR #14 metadata were also inspected. No secrets, password values, tokens, or user records were retrieved.

### 13.1 Live Function deployment and exposure

- Neon lists one Function, slug `smhapi`, with a public HTTPS invocation URL.
- Active/current deployment is #43, completed 2026-12-20, Node.js 24.
- Deployment environment names include `DATABASE_URL`, `NEON_AUTH_BASE_URL`, and `NEON_AUTH_JWKS_URL`; values were not retrieved.
- The PR metadata says deployment #43 predates the current source work and is not proof that the current GitHub source HEAD is deployed.
- Neon Functions documentation confirms the native invocation URL remains reachable; application authentication rejects work after the request reaches Function compute. No customer-configurable native-URL disable switch or Functions ingress IP allowlist is documented in the installed Neon production-hardening guidance.

**Interpretation:** Function is an HTTP application boundary, not a network-enforced private database gateway. Its native URL is public. A database credential held by the Function is a secret capability; if exfiltrated, the runtime role can connect to Postgres outside the HTTP route layer unless separate network controls prevent it. No such exclusive network restriction was established in this audit.

### 13.2 Actual runtime role attributes

The SQL session was confirmed as `current_user = session_user = smh_api_runtime` on the target Development database.

| Attribute | Live value | Assessment |
|---|---:|---|
| SUPERUSER | false | Good |
| BYPASSRLS | false | Good, but RLS is currently disabled on all inspected application tables |
| CREATEROLE / CREATEDB / REPLICATION | false / false / false | Good |
| LOGIN | true | Required for the Function connection; also means leaked credentials can be used for direct DB login |
| Public schema USAGE / CREATE | true / false | Good; runtime cannot create persistent objects in public |
| Database CREATE / TEMP | false / true | No persistent database object creation; temporary objects are allowed |
| Membership in `shwe_mong_hsat_app` | false | Runtime cannot inherit or SET ROLE to the app/owner role |
| Table DML | none on inspected app tables | Good least-privilege baseline |
| SELECT | `profiles`, `role_requests`, `user_roles` only | Read access is broader than per-user isolation at the database layer; route-level filtering remains security-critical |

All 20 inspected public application tables/sequences had no PUBLIC table privileges. All inspected application tables had RLS disabled and FORCE RLS disabled. The runtime role has no direct SELECT/INSERT/UPDATE/DELETE/TRUNCATE privileges on operational tables; it has SELECT on the three named identity/profile tables only.

The owner role `shwe_mong_hsat_app` is a LOGIN role with `BYPASSRLS`, `CREATEROLE`, `CREATEDB`, and `REPLICATION`. It is not the Function's current session role. Keep its credentials strictly outside the browser and Function's runtime configuration. The membership catalog shows `shwe_mong_hsat_app` is a member of `smh_api_runtime` with admin option; the reverse membership does not exist, and runtime cannot SET ROLE to the owner.

### 13.3 SECURITY DEFINER exception — material authorization gap

The runtime role can execute exactly one application SECURITY DEFINER function found in the inspected public schema:

- Signature: `public.ensure_customer_role(uuid)`
- Owner: `shwe_mong_hsat_app`
- SECURITY DEFINER: true
- Pinned search_path: `pg_catalog, public`
- PUBLIC EXECUTE: false
- Runtime EXECUTE: true

Its body inserts `(p_user_id, 'customer')` into `public.user_roles` with `ON CONFLICT (user_id) DO NOTHING`. The FK requires the target UUID to exist in `profiles`; the unique one-role-per-user constraint prevents a second role row.

Positive controls:
- It does not accept a role argument; it can only attempt to add `customer`.
- Its search_path is pinned and the target table is schema-qualified.
- Runtime cannot CREATE in `public`, cannot write the table directly, and cannot SET ROLE to the owner.
- The function is not executable by PUBLIC.

Remaining risk:
- The function accepts an arbitrary caller-supplied UUID and has no database-verifiable binding to the JWT subject.
- Because it is SECURITY DEFINER and owned by a BYPASSRLS role, its insert executes with owner authority. Future RLS alone will not constrain this helper unless ownership/ FORCE RLS and function design are deliberately addressed.
- An attacker able to invoke arbitrary SQL as the runtime role, or exploit a SQL injection path, could attempt to create a `customer` role for another existing profile. Due to `ON CONFLICT DO NOTHING`, this does not overwrite an existing role, but it can pre-empt a later legitimate role assignment for a profile that has no role yet (role-squatting / denial of service). It does not itself grant shop-owner, rider, or admin.
- Parameterized application SQL reduces SQL-injection risk but is not a database proof that the supplied UUID is the authenticated actor.

**Decision:** This helper is a narrow write capability, but it is not yet an acceptable trusted-actor command boundary. Do not expand it or rely on it for operational authorization. Its execute grant and semantics require a separately approved remediation after a trusted actor proof exists.

### 13.4 Is the Function the exclusive DB access boundary?

| Requirement | Evidence | Result |
|---|---|---|
| Browser has no direct DB capability | Current architecture keeps DB URL in Function environment; no browser credential evidence was found in this live metadata inspection | Plausible by design, not independently proven by a full frontend secret/source scan |
| Function endpoint authenticated | Function is public; PR describes JWT validation at application layer; active deployment is older than current source | Conditional; deployed behavior not proven for current HEAD |
| Runtime cannot perform arbitrary operational DML | Live grants deny direct DML on application tables | Pass for current direct grants |
| Runtime cannot execute arbitrary application write helpers | `ensure_customer_role(uuid)` is executable with caller-selected UUID | **Fail** |
| Runtime cannot assume owner identity | Runtime is not owner, lacks BYPASSRLS, and cannot SET ROLE to owner | Pass on inspected membership/attributes |
| Runtime cannot bypass all DB access via leaked credential | Role is LOGIN and no network-only Function ingress boundary was demonstrated | **Fail / not proven** |
| Tenant isolation enforced in DB | RLS disabled on all inspected application tables | **Fail** |
| Operational write atomicity, replay, and cross-tenant rules | No operational APIs are deployed and lifecycle evidence is absent | **Not proven; keep disabled** |

### 13.5 Architecture decision

**Partial GO only for the current restricted profile/read API model, subject to source and deployed-version reconciliation. NO-GO for claiming a secure exclusive DB boundary or enabling operational APIs.**

The current ACL is meaningfully narrower than an owner-level Function connection: the runtime role cannot directly mutate operational tables, cannot create persistent objects, and cannot assume the owner role. This is a useful containment layer.

It is not yet sufficient for the intended production command architecture because:
1. A callable SECURITY DEFINER helper accepts a caller-selected actor UUID.
2. The runtime login credential is not network-bound exclusively to Function compute by evidence available here.
3. RLS is disabled, so read isolation depends on every route query remaining correctly scoped.
4. The active Function deployment is older than the current GitHub source and cannot establish current-source runtime behavior.
5. No end-to-end adversarial SQL-injection, credential-leak, tenant-isolation, or session-reuse tests were demonstrated.

### 13.6 Required next steps (no changes authorized by this audit)

1. Reconcile the actual deployed Function source/build against the exact GitHub source commit and confirm whether the active deployment still matches intended routes and security middleware.
2. Perform a complete source scan of the current PR head for browser-exposed connection strings, dynamic SQL, unsafe query construction, and all SECURITY DEFINER/EXECUTE surfaces.
3. Design a no-caller-selected-identity command interface. Until a database-verifiable actor exists, keep the helper out of any security-sensitive authorization path; any ACL change requires separate explicit approval.
4. Decide whether the application can tolerate the current runtime login credential as a limited capability if leaked, or whether a separately supported network/credential isolation control is required. Do not claim Neon Function native URLs are private.
5. Design and adversarially test tenant-aware reads and writes, role provisioning, replay/idempotency, transaction atomicity, and pool/session isolation before operational grants or RLS activation.
6. Keep `shopManagement` and `riderDelivery` false and do not expose order, shop, rider, Admin, or financial write APIs.

**No grants, role memberships, passwords, RLS, schema, Function configuration, secrets, migrations, deployments, or Production resources were changed.**


## 14. Current Function source and Deployment #43 reconciliation (2026-12-24)

A read-only source/configuration review was performed against GitHub PR #14 exact HEAD `d1c5337f96b40ec16fa8b0d2e0e26fd3e20fcb22` and Neon Development Function metadata. No deployment, endpoint mutation, secret read, or database change was performed.

### 14.1 Deployment provenance

Live Neon Function metadata for slug `smhapi` reports:
- Function invocation URL is a public HTTPS endpoint.
- Current and active deployment: #43, status `completed`.
- Runtime: Node.js 24; memory 2048 MiB.
- Created at `2026-12-20T15:18:18.305050Z`.
- Configured secret names: `DATABASE_URL`, `NEON_AUTH_BASE_URL`, `NEON_AUTH_JWKS_URL`.
- No Upstash rate-limit secret names are present in this deployment metadata.

GitHub PR #14 HEAD at the time of this audit is `d1c5337f96b40ec16fa8b0d2e0e26fd3e20fcb22`, four calendar days later. Neon Function metadata exposes no source commit SHA, source archive digest, or build artifact digest for deployment #43. The deployment source cannot therefore be cryptographically or operationally reconciled to the current GitHub HEAD from available metadata.

**Result: deployed-source parity is UNPROVEN.** Do not describe deployment #43 as running current PR source.

### 14.2 Deployment workflow review

The current PR source's `.github/workflows/deploy-neon-development.yml`:
- Is manually dispatched; merge does not automatically deploy.
- Requires a successful `push` CI run for the exact selected `GITHUB_SHA`.
- Checks out exactly `github.sha`, installs the locked Function dependencies, bundles for Node 24, and deploys to the named Development branch.
- Requires `NEON_API_KEY`, `UPSTASH_REDIS_REST_URL`, and `UPSTASH_REDIS_REST_TOKEN` as GitHub secrets.
- Performs health, unauthenticated, malformed-token, and disallowed-CORS smoke checks after deployment.

This exact-SHA CI guard is a positive control. However, the Neon deployment metadata does not retain the source SHA or artifact digest, so post-deployment provenance still cannot be proven using the current metadata record alone.

### 14.3 Rate-limit configuration mismatch

Current Function source `backend/neon-function/rate-limit.mjs` fails closed when Upstash credentials are absent unless the explicit local fallback flag is enabled. `GET /v1/me` and `PATCH /v1/me` both call the rate limiter and return HTTP 503 if it is unavailable.

The current source's deployment workflow explicitly requires and supplies both Upstash secrets. The active Deployment #43 metadata lists only the three Neon secrets and does not list either Upstash secret.

Because #43 predates current HEAD and its source is unknown, this is not proof that #43 runs the current rate-limiter implementation. It is, however, a concrete configuration/provenance mismatch that must be resolved before profile API availability can be asserted.

**Conditional impact:** If Deployment #43 runs the current rate-limiter source, authenticated profile GET/PATCH requests fail closed with 503. The public `GET /health` route does not invoke the rate limiter and may still report database connectivity; a successful health response alone is not proof that authenticated API routes work.

### 14.4 Source security review — targeted files

Reviewed exact-HEAD files:
- `backend/neon-function/index.mjs`
- `backend/neon-function/auth-utils.mjs`
- `backend/neon-function/authenticated-context.mjs`
- `backend/neon-function/runtime-utils.mjs`
- `backend/neon-function/http-utils.mjs`
- `backend/neon-function/rate-limit.mjs`
- `backend/neon-function/signed-context.mjs`
- `lib/neon-auth.ts`
- `lib/neon-session-identity.ts`
- `next.config.mjs`
- `.github/workflows/deploy-neon-development.yml`
- `.github/workflows/ci.yml`
- `.github/workflows/page.yml`
- `db/provisioning/0001_profile_runtime_grants.sql`
- `db/migrations/0004_restrict_customer_role_helper.sql`

Findings:
1. Function route SQL uses fixed SQL text and parameter placeholders for request/user values. No request-derived SQL identifier or dynamic SQL construction was found in the reviewed Function route code.
2. The only dynamic SQL in the reviewed provisioning script uses PostgreSQL `format('%I', column_name)` for identifiers read from database metadata. This is identifier-quoted and belongs to a separate privileged provisioning artifact, not the HTTP Function request path.
3. JWT verification uses `jose` with issuer, audience, explicit `EdDSA` allowlist, required positive integer expiry, and UUID subject validation. The authenticated transaction checks subject consistency and expiry again before forwarding a transaction-local GUC.
4. The GUC is explicitly documented in source as forgeable by any SQL-capable role. It is not a PostgreSQL cryptographic identity proof.
5. The browser auth module obtains a Managed Auth token and calls the Function URL. The reviewed frontend config exposes only the two `NEXT_PUBLIC_*` URLs; no database URL is referenced in the reviewed browser files.
6. `.gitignore` excludes `.env*.local`, and the checked-in Pages workflow passes only public Neon endpoint variables into the static build. This targeted review is not a complete repository-wide secret-history scan.
7. Legacy Supabase client code and its dependency remain in the repository, but `lib/supabase-config.ts` hardcodes empty URL/key and `isSupabaseConfigured()` returns false. This is disabled legacy code, not an active approved backend. Keep it disabled; schedule dependency/code retirement separately after import-path and regression verification.

No SQL injection primitive was identified in the reviewed Function request path. This is a targeted source review, not a full 127-file PR security audit, a deployed runtime test, or proof against compromised dependencies/credentials.

### 14.5 Endpoint verification limitation

A read-only attempt to open the Function's public `/health` and `/v1/me` URLs through the available web retrieval interface returned an access error. No authenticated live request could be issued because no user JWT was retrieved or used. Therefore:
- Health response behavior is not independently verified in this pass.
- Unauthenticated/malformed-token smoke checks are described in the workflow but were not run here.
- Real Managed Auth login, JWT issuance, profile GET/PATCH, and rate-limit behavior remain unverified on the active deployment.

Do not retrieve or expose user tokens for this audit.

### 14.6 Updated decision and next actions

**Current Function source has no identified request-derived SQL injection path in the reviewed files. Deployed-source parity and authenticated endpoint availability remain UNPROVEN.** Keep operational APIs disabled.

Required next actions:
1. Produce a deployment provenance record linking GitHub commit SHA, Function bundle SHA-256, Neon deployment ID, runtime, and secret *names* (never values); retain it as a CI artifact and deployment record.
2. Reconcile whether Deployment #43 is running the reviewed rate-limiter code and whether the required Upstash secret names are present. Do not silently enable local fallback in Production.
3. After an approved Development deployment, run the existing smoke checks and real-account browser E2E without exporting tokens or logging Authorization headers.
4. Complete the full PR source/security audit, including every frontend import path and every database function/EXECUTE surface, before treating this targeted review as complete.

**No deployment, secret values, tokens, database grants, roles, RLS, schema, migration, or Production resources were changed.**



## 15. Full-source security audit continuation — frontend adapter reachability and PostgreSQL function ACLs (2026-12-24)

This continuation is pinned to GitHub PR #14 exact HEAD `cc8b8deda51e34654449ae292f11ad620a5804b3`. The PR changed-file listing returned 127 paths. The compare endpoint reports `main` and this HEAD as diverged (689 commits ahead, 4 behind); therefore this audit is limited to the exact PR head and does not imply merge readiness. No code, database, role, grant, Function, secret, or deployment change was made.

### 15.1 Legacy Supabase adapter import/reachability

Reviewed exact-HEAD source:
- `components/App.tsx`
- `lib/supabase.ts`
- `lib/supabase-config.ts`
- `lib/supabase-domain.ts`
- `lib/store.ts`
- `components/Rider.tsx`
- `app/admin/page.tsx`

Observed path:
- `components/App.tsx` imports the legacy Supabase adapter (`getSupabase`, `fetchProfile`, `fetchRemoteSlice`, `syncStateDiff`, etc.) and configuration guard.
- `getSupabase()` immediately returns null because `lib/supabase-config.ts` hardcodes empty URL/key and `isSupabaseConfigured()` unconditionally returns false.
- `App` computes `connected = !authEnabled && isSupabaseConfigured() && sb !== null`; with the current guard, the Supabase-connected data path is unreachable even if stale Supabase environment variables exist.
- Neon Auth mode uses the Neon auth/profile flow. The App explicitly avoids hydrating the old device-local store in Neon mode and initializes the UI state from `seedState()`.
- Neon mode sets the operational tabs (orders, owner, admin, rider) unavailable; RiderView also has an explicit `neonReadOnly` locked state. The Admin route independently renders an access-locked page.
- `lib/store.ts` explicitly documents that its localStorage records are legacy device-local/demo state, not Neon-backed, cross-device, multi-tenant or an authorization boundary.

**Assessment:** Supabase is not an active approved backend in the reviewed entry path. The legacy adapter remains imported and shipped, so it is not fully retired. Its current configuration guard is a positive fail-closed control. Do not reconnect Supabase or populate legacy credentials. Retire the adapter/dependency only in a separately tested cleanup after repository-wide import/reference verification.

**Important product limitation:** The current Neon-authenticated UI is not evidence of operational data persistence. The local seed state is demo/preview data; the app explicitly keeps operational workflows locked until Neon APIs exist. Do not represent local UI interactions as real customer orders, shop operations, rider delivery, or settlement records.

The reviewed paths do not establish a complete repository-wide import graph: the available GitHub connector exposed PR filenames and file contents, but no repository-wide code-search result. Treat the import-path scan as targeted, not exhaustive.

### 15.2 Live PostgreSQL public function inventory and EXECUTE ACL

Read-only catalog query was run on Development branch `br-cool-grass-bid0kcxw`, database `shwe_mong_hsat`, connected as `smh_api_runtime`. It enumerated all 37 functions in schema `public`, including owner, SECURITY DEFINER flag, function settings, runtime EXECUTE, and PUBLIC EXECUTE.

Results:
- Exactly one application-owned SECURITY DEFINER function was found: `public.ensure_customer_role(uuid)`, owner `shwe_mong_hsat_app`, `search_path=pg_catalog, public`, runtime EXECUTE true, PUBLIC EXECUTE false.
- The remaining 36 public functions are pgcrypto-provided functions owned by `cloud_admin`; they are not SECURITY DEFINER and have default PUBLIC EXECUTE. No application-defined SECURITY DEFINER function beyond `ensure_customer_role(uuid)` appeared in this live public-schema inventory.
- Runtime EXECUTE on pgcrypto functions is inherited through the normal PUBLIC execute default; this does not itself grant table DML or role membership. No evidence in this query indicates a route-level use of those functions.
- The function ACL inventory is scoped to schema `public` on this Development database. It does not inventory Neon Auth internal schemas, extensions in other schemas, or future/other branches.

**Reconciliation:** This live catalog result matches Section 13's finding that `ensure_customer_role(uuid)` is the sole application SECURITY DEFINER exception and remains an arbitrary-UUID role-squatting/denial-of-service capability when invoked by a SQL-capable runtime principal. The exact-HEAD source and provisioning SQL still grant this helper to `smh_api_runtime`; the migration revokes PUBLIC EXECUTE. No change is authorized here.

### 15.3 Schema/source authorization risks confirmed

The exact-HEAD core schema still defines:
- `user_roles` primary key `(user_id, role)`; migration 0003 adds unique `(user_id)` to enforce one role per account.
- `role_requests` accepts only `shop_owner` or `rider`; provisioning explicitly revokes all runtime privileges on this table because no role-request endpoint exists.
- `orders` allows COD delivery completion when either `cod_collected_mmk = total_mmk` **or** a non-empty `cod_note` exists. A free-text note is not independent payment evidence. Keep this schema gate as a known financial-integrity blocker until a separately reviewed migration replaces it with verifiable collection/settlement evidence.
- `order_status_events` records only status/time/actor/reason and does not by itself enforce a transition graph or immutable assignment episodes.
- `order_rider_notes` has independent order and rider foreign keys but no composite constraint proving that the note's rider is the currently assigned rider.
- All operational workflows remain outside the current Function API and are not enabled by the reviewed capability lock.

These are source/schema design findings, not proof that current production operations are exposed. The current API scope remains profile-only and operational capabilities must remain disabled.

### 15.4 Audit status and remaining work

Completed in this continuation:
1. Confirmed the exact-HEAD legacy Supabase configuration is hard-disabled, while its adapter remains imported from the App entry path.
2. Confirmed Neon mode does not hydrate local legacy records and locks operational role workflows in the reviewed UI path.
3. Enumerated all 37 public-schema functions on Development and reconciled the sole application SECURITY DEFINER function and its EXECUTE grants.
4. Reconfirmed material schema-level financial/lifecycle integrity blockers from the exact PR migration source.

Still incomplete:
- Repository-wide import/reference search and full client-side trust/IDOR/unsafe query/secret scan across all 127 changed files.
- Full review of all 127 file contents against the merge base and current `main` (the compare reports divergence, so a normal base-to-head file stat is not equivalent to a clean linear PR review).
- Complete PostgreSQL function/ACL inventory across all schemas, not only `public`, plus sequence/table/column grants and ownership reconciliation beyond the previously inspected runtime subset.
- Live authenticated Function E2E, deployed-source provenance, and real-account cross-user adversarial tests.

**Decision remains NO-GO for merge or Production operation.** Keep Supabase disabled, operational APIs disabled, and all Production/Development DB security configuration unchanged. The current CI evidence must be rechecked for this exact HEAD; an empty status/workflow result is not CI Green.

**No application code, database schema/data, role membership, grant, RLS, secret, Function configuration, deployment, or Production resource was changed.**



### 15.5 Correction to historical Section 14 HEAD reference

Section 14 above is a historical audit entry and records the then-observed HEAD as `d1c5337f96b40ec16fa8b0d2e0e26fd3e20fcb22`. That SHA is stale for the present continuation. The source review and live catalog reconciliation in Section 15 use PR source commit `cc8b8deda51e34654449ae292f11ad620a5804b3`. Section 15 was committed as `3850dfd24d926fe348a87b4fea0034e4d453b58b`; the audit document itself is therefore current at that new commit. CI/status checks must be evaluated against the new commit, not the source-review parent SHA.


## 16. Exact-current-HEAD frontend route, checkout and adapter revalidation (2026-12-24)

This pass is pinned to PR #14 current observed HEAD `c53b827eba2782ab13d447835ba0f00ab93dc88c`, not the historical source SHA recorded in Section 15. Read-only GitHub source inspection only. No application code, database, role, grant, secret, deployment, or runtime configuration was changed.

### 16.1 Exact HEAD and PR metadata reconciliation

- PR #14 head branch: `feat/neon-backend-foundation`.
- Current head observed: `c53b827eba2782ab13d447835ba0f00ab93dc88c`.
- Base: `main`; base SHA: `e3530a76f232b6db1fb23d0b1a8387103ce2aa9a`.
- Compare result: `diverged`, 691 commits ahead and 4 behind; merge base `ec26ec5c6614764e97adf73afc5ff9b1aaeedb29`.
- Compare endpoint returned 127 changed paths. The PR description body still contains older head/file-count statements (including a stale `6dc8b2e...` head and 118-file statement); do not treat that body metadata as current.
- PR remains open, Draft, unmerged, and reported non-mergeable.

### 16.2 Current frontend adapter and demo-state boundary

Re-fetched at exact HEAD:
- `components/App.tsx` blob `6e8db28e66af50622724b7a259bb09771d4eb782`
- `lib/supabase.ts` blob `08be6ca9ff885bb7a209af2c2f20306f1d1a6f9d`
- `lib/supabase-config.ts` blob `bf41eaf43ed28996b9bd8c73dfbac66f1dda42c1`
- `lib/store.ts` blob `79e89cd6b8222375de46e471faf0d167bbea62db`
- `lib/neon-operational-capabilities.ts` blob `0d566d80606b7f77f7db22b357f378a6262707dd`

Confirmed:
1. `isSupabaseConfigured()` returns false; `getSupabase()` therefore returns null. `components/App.tsx` still imports the Supabase adapter, but the connected Supabase data path is unreachable under this hard-disabled guard.
2. Neon Auth mode initializes app state from `seedState()`, deliberately does not hydrate legacy localStorage, and disables Supabase synchronization. `lib/store.ts` still contains localStorage demo/legacy persistence for non-Neon mode.
3. `shopManagement` and `riderDelivery` remain false.
4. Neon-mode cart browsing/editing is local UI state only. The cart checkout handler explicitly blocks navigation into checkout and displays a message that order APIs are not connected. The checkout component's local order creation path is therefore not reached through the inspected Neon-mode cart action.
5. The Orders/Owner/Admin/Rider operational tabs remain disabled in Neon mode. The Admin route renders an explicit locked page.

**Assessment:** No evidence in these inspected paths that Neon-authenticated cart activity creates a server order. However, the app still renders seeded catalogue/demo data and allows local cart interaction. This must remain clearly presented as preview/demo behavior, not live availability, stock, pricing, checkout, or customer service.

### 16.3 Role-route and public-signup policy revalidation

Re-fetched exact-HEAD route and policy files:
- `app/page.tsx` blob `89c71dd0fb60ace68ca05dbdbaf3635179e45c5c`
- `app/customer/page.tsx` blob `38725df32c8cc9d6ec966f20d444fe6c206d78ac`
- `app/shop/page.tsx` blob `e7b818c7e30508254f82ae3f00c2f66450039b99`
- `app/rider/page.tsx` blob `17f97b5dbbbca70807a63cb40ec9f377148f5fd8`
- `app/admin/page.tsx` blob `00cfe7429a7bede4dbecd12af12a3c5bdcd0ec3f`
- `lib/app-shells.ts` blob `f8ef101a96793f3d8d427f91fdc292d6d9ab85e5`
- `components/Auth.tsx` blob `c846c9da3f5a8277a5ebc546d35b9362374025f1`

Confirmed:
- `/customer`, `/shop`, and `/rider` bind to their respective `customer`, `shop_owner`, and `rider` contexts; `/admin` is a locked page. No route-context mismatch was found in these files.
- Public signup policy is `customer` only. `AuthScreen` rejects signup for non-Customer app contexts, and Shop Owner/Rider contexts are login-only.
- Client-side route and role mapping is explicitly documented as a UI contract, not authorization. The Neon profile handler separately requires exactly one role and requires that role to match the current app context; a mismatched session is rejected and signed out.
- The role mapping/profile check is still not a substitute for server-side authorization on future operational APIs. No Shop Owner invitation/approval or Admin/Rider provisioning endpoint was identified in the current API scope.

### 16.4 Database and authorization controls rechecked

Exact-HEAD source re-fetch confirms:
- `db/migrations/0003_single_role_per_account.sql` blob `fcb0267c916f3275d9c1caae400190b243fd578c` creates a unique constraint on `user_roles.user_id`, then defines `SECURITY DEFINER public.ensure_customer_role(uuid)`.
- `db/migrations/0004_restrict_customer_role_helper.sql` blob `6059634d8d058bd51025c8c380739fcd2179b76d` revokes PUBLIC EXECUTE.
- `db/provisioning/0001_profile_runtime_grants.sql` blob `2a0325f4128cec9a330ac04cc5aac7edb8bcc9bb` grants runtime EXECUTE on `ensure_customer_role(uuid)`, while revoking runtime privileges on role_requests and operational tables.
- The helper still accepts a caller-selected UUID and its execution by the runtime remains a role-squatting/denial-of-service risk if invoked with an arbitrary target. Do not use it as a trusted identity assertion or expand its use.
- `db/migrations/0001_core_schema.sql` still permits COD delivered status when `cod_note` is non-empty even if `cod_collected_mmk` does not equal the order total. This remains a financial-integrity blocker for future operational activation.

### 16.5 Exact-HEAD CI verification

For exact HEAD `c53b827eba2782ab13d447835ba0f00ab93dc88c`:
- Combined commit status returned an empty status list.
- Push workflow runs returned an empty list.
- Pull-request workflow runs returned an empty list.

**Result: CI Green is NOT established.** Empty checks are not a pass.

### 16.6 Scope and remaining work

Completed in this pass:
1. Revalidated the frontend Supabase adapter hard-disable and Neon demo-state boundary on current HEAD.
2. Confirmed Neon-mode checkout is blocked before the local checkout order-creation handler.
3. Revalidated route-context bindings, Customer-only public signup, role-context rejection, and Admin lock.
4. Reconfirmed exact-HEAD helper EXECUTE risk and COD note financial-integrity weakness.
5. Reconciled current PR HEAD, divergence, 127 changed paths, stale PR-body metadata, and empty exact-HEAD CI evidence.

Still incomplete:
- Full source review of all 127 changed paths, including every client-side trust boundary, IDOR/cross-tenant access, unsafe query surface, and secret/history exposure.
- Complete database inventory across all schemas for function owners, SECURITY DEFINER, EXECUTE, table/column/sequence ACLs, default privileges, and role memberships.
- Real authenticated Development browser E2E and cross-account adversarial tests.
- Deployed Function source/artifact provenance and Upstash secret-name reconciliation.

**Decision: NO-GO for merge and Production operation.** Keep operational APIs disabled, keep Supabase disconnected/disabled, and do not modify database security configuration or deploy. The next audit unit is the complete database ACL/default-privilege inventory across all schemas, followed by remaining changed-source paths.

**No application code, schema, data, grants, role membership, RLS, secrets, Function configuration, deployment, or Production resource was changed.**



## 17. Profile API, role entry-point, and deployment workflow source audit (2026-12-24)

This review uses the current PR source tree whose application files are unchanged from source commit `c53b827eba2782ab13d447835ba0f00ab93dc88c`; current PR branch documentation has advanced to `ded9413f85f21f1fd10c5ec10c3c6682a0b4d7b2`. Reviewed PR #14 patches for Function auth/context/HTTP/rate-limit modules, frontend Auth/App/profile clients, role route wrappers, core migrations, provisioning, migration runner/validator, and CI/Pages/Development deployment workflows. Read-only source review only.

### 17.1 Profile API authorization and input boundary

- Function routes remain limited to `GET /health`, `GET /v1/me`, and `PATCH /v1/me`.
- JWT verification uses remote JWKS, issuer, audience, EdDSA allowlist, required positive integer expiry, and UUID subject.
- SQL uses fixed query text and parameters. Profile queries bind only the authenticated subject from the verified JWT; the request body cannot supply a target user ID.
- `GET /v1/me` accepts only the three explicit app contexts: customer, shop_owner, rider. Shop Owner/Rider contexts are read-only and require an existing profile plus exactly one matching role.
- Customer bootstrap writes only the verified subject's profile and calls the customer-role helper with that same subject. The helper remains unsafe as a general-purpose identity assertion because its SQL signature accepts arbitrary UUIDs; the present route's call site is JWT-subject-bound.
- `PATCH /v1/me` accepts a bounded JSON body, validates name and normalized Myanmar phone, and updates only the authenticated profile.
- No operational API routes for shops, orders, rider assignment, customer addresses, or settlement are present.

**Finding:** No request-controlled SQL injection or direct cross-user profile IDOR was identified in the reviewed current profile routes. This is not evidence of secure tenant isolation for future operational APIs. RLS remains disabled and operational capability flags must remain false.

### 17.2 Signup, role shell, and OAuth edge cases

- Public email signup is restricted by the frontend policy to Customer. Shop Owner/Rider shells are login-only.
- The API independently rejects privileged shell contexts unless Admin provisioning has already created the matching single role.
- Google OAuth is exposed on all three shells. A new OAuth identity entering Shop Owner/Rider cannot pass the profile API role check and therefore cannot gain that role. It may still create an Auth identity before the role check fails, leaving an orphan account; real-provider recovery/cleanup E2E remains necessary.
- The App checks session UUID against the server-returned profile UUID and rejects mismatches.
- Admin remains a static locked route. No Admin approval, Shop Owner invitation, Rider provisioning, or staff-management endpoint is implemented.

**Finding:** No role-escalation route was identified in this limited profile-only API. Role provisioning policy is not yet operationally implemented.

### 17.3 Workflow and supply-chain controls

- CI workflow uses read-only contents permission, SHA-pinned checkout/setup-node/artifact actions, locked dependency installation, migration source validation, npm audits, typecheck, tests, and static build.
- Development deployment is manual-only; it requires successful push CI for the exact selected SHA, deploys the selected SHA to the Development branch, requires Neon/Upstash secrets, and runs health, unauthenticated, malformed-token, and disallowed-origin smoke checks.
- Pages deployment is manual-only and checks for successful main-branch push CI for the exact dispatch SHA. Public Neon endpoints are supplied through Actions Variables and known Development endpoints are rejected.
- These source controls do not establish provenance of the active Neon Function deployment. A commit SHA and bundle hash are not currently evidenced in deployment metadata.
- Latest exact-HEAD status/workflow checks must be re-run after this documentation commit; empty results are not CI Green.

### 17.4 Remaining source and runtime work

1. Finish all 127 changed-file source review, including every business logic, customer/owner/rider/admin component, and test patch.
2. Complete repository-wide import/reference and secret-history scan; no exhaustive code-search evidence has been obtained.
3. Inventory all database schemas for SECURITY DEFINER functions, owners, EXECUTE ACLs, table/column/sequence grants, default privileges, and memberships.
4. Verify real Managed Auth email/Google/password-reset flows, rejected-role OAuth recovery, session switching, and authenticated profile GET/PATCH in Development.
5. Establish deployed Function source/artifact provenance and reconcile active Upstash secret names.
6. Implement and independently test DB-enforced tenant isolation, role provisioning, order lifecycle, rider custody, COD/online settlement, and general-goods marketplace model before enabling any operational capability.

**Decision remains NO-GO for merge and Production service.** No application code, database schema/data, role, grants, RLS, secrets, Function configuration, deployment, or Production resource was changed.


## 18. Live Development database ACL, default-privilege, and role-membership inventory (2026-12-24)

Read-only catalog inspection of Neon project `steep-hill-42532956`, Development branch `br-cool-grass-bid0kcxw`, database `shwe_mong_hsat` (PostgreSQL 17). All SQL statements were catalog SELECTs; no schema/data/ACL/role/RLS changes were made.

### 18.1 Inventory scope

- Schemas outside system schemas: `neon_auth`, `public`.
- Relations inspected: 29 (9 Neon Auth tables + 20 public tables/sequences).
- Public-schema routines inspected: 37 overloads/signatures.
- Default-privilege entries: 3.
- RLS policies: 0.
- Relation ACLs, column ACLs, schema ACLs, database ACLs, role attributes, and role memberships inspected.
- All result sets returned without truncation.

### 18.2 Runtime role effective access

`smh_api_runtime`:
- LOGIN true; SUPERUSER false; BYPASSRLS false; CREATEROLE false; CREATEDB false.
- Public schema USAGE true, CREATE false.
- Neon Auth schema USAGE false, CREATE false.
- Database CONNECT true, CREATE false, TEMP true.
- Effective table SELECT is true only for `profiles`, `role_requests`, and `user_roles`.
- Effective INSERT/UPDATE/DELETE is false for all 29 inspected relations.
- No runtime membership in the app-owner or Neon Auth roles was found.
- Runtime has EXECUTE on the inspected public extension routines and `ensure_customer_role(uuid)`; PUBLIC does not have EXECUTE on the helper.

This confirms a narrow runtime table boundary at this point in time, subject to the helper exception and future default-privilege drift.

### 18.3 Column-level grants

Only `profiles` and `role_requests` had column ACL entries:
- `profiles`: runtime INSERT on `user_id`; UPDATE on `display_name`, `phone`, and `updated_at`.
- `role_requests`: runtime INSERT on `user_id`; INSERT/UPDATE on `requested_role`, `applicant_name`, `phone`, `shop_name`, and `vehicle_note`; UPDATE on `requested_at`.
- Runtime has table-level SELECT on both tables, but no table-level INSERT/UPDATE/DELETE.
- No column ACLs were found on other inspected relations.

These grants are compatible with a limited profile/request write model only if the Function restricts target user IDs to the verified JWT subject and constrains allowed fields. They do not establish tenant isolation; RLS is absent.

### 18.4 Function ownership and EXECUTE

- 37 public routines were returned: 36 extension-provided pgcrypto functions/overloads owned by `cloud_admin`, and `public.ensure_customer_role(uuid)` owned by `shwe_mong_hsat_app`.
- The 36 extension routines are SECURITY INVOKER (not SECURITY DEFINER); EXECUTE is available to PUBLIC, runtime, and app role.
- `ensure_customer_role(uuid)` is the only SECURITY DEFINER routine in the inspected non-system schemas. It pins `search_path = pg_catalog, public`, revokes PUBLIC EXECUTE, but grants EXECUTE to `smh_api_runtime`.
- Its body inserts Customer role for the caller-supplied UUID and ignores conflicts. It does not cryptographically bind the UUID to a verified actor. Do not expose it as an arbitrary-UUID capability.

### 18.5 Schema, relation, and database ACLs

- `public` schema: runtime USAGE true / CREATE false; app role USAGE and CREATE true.
- `neon_auth` schema: app role USAGE true / CREATE false; runtime USAGE and CREATE false.
- Public application relations are owned by `shwe_mong_hsat_app`. Their relation ACLs are owner-only except SELECT on `profiles`, `role_requests`, and `user_roles` granted to runtime. Runtime sequence privileges are absent.
- All 9 `neon_auth` relations are owned by `neon_auth`; relation ACLs grant the app role broad table privileges (effective SELECT/INSERT/UPDATE/DELETE true). Runtime has no effective privileges on those tables.
- Database `shwe_mong_hsat` is owned by `shwe_mong_hsat_app`; runtime has CONNECT and TEMP, but not CREATE. App role has CREATE and TEMP.
- No RLS or FORCE RLS is enabled on any of the 29 inspected relations; no non-system RLS policies were returned.

The broad app-role access to Neon Auth tables is not granted to Function runtime, but increases the impact of an app-role credential compromise. Keep the app-role credential out of browser and Function runtime configuration.

### 18.6 Role attributes and memberships — critical custody boundary

Live role attributes:
- `smh_api_runtime`: non-superuser, no BYPASSRLS, no CREATEROLE/CREATEDB.
- `shwe_mong_hsat_app`: SUPERUSER flag false, but BYPASSRLS true, CREATEROLE true, CREATEDB true, LOGIN true; it is a member of `neon_superuser` with INHERIT and SET enabled.
- `shwe_mong_hsat_app` has membership in `smh_api_runtime` with ADMIN OPTION true, but INHERIT false and SET false. It cannot SET ROLE to runtime through this membership, but can administer that membership.
- `cloud_admin` is a managed superuser/BYPASSRLS role and owns extension routines/default-privilege entries.

**Assessment:** Runtime remains substantially restricted, but the app owner is a highly privileged LOGIN identity with BYPASSRLS, CREATEROLE, CREATEDB, Neon-superuser membership, and ADMIN OPTION over runtime membership. Its password/connection string must be kept out of Function and browser environments. This is a material credential-custody and blast-radius risk.

### 18.7 Default privileges and reproducibility

Three default-privilege entries were found:
- `neon_auth` tables: `neon_auth` owner defaults grant broad privileges to `shwe_mong_hsat_app`.
- `public` tables: `cloud_admin` defaults grant broad privileges to `neon_superuser`.
- `public` sequences: `cloud_admin` defaults grant sequence privileges to `neon_superuser`.
- No default-privilege entry was found for objects created by `shwe_mong_hsat_app` in `public` that grants runtime privileges.

Current runtime grants depend on explicit provisioning for existing tables. New tables/sequences created by the app owner will not automatically inherit runtime ACLs. Clean-install/reprovisioning and future schema evolution must explicitly provision and verify grants; do not assume owner defaults will do it.

### 18.8 Decision and next steps

**Positive:** runtime has no direct DML on operational tables, no Neon Auth table access, no CREATE in public/database, and no BYPASSRLS.

**Blockers / risk:**
1. App owner login has high privileges and broad Neon Auth data access; credential custody is critical.
2. App owner can administer runtime-role membership; preserve membership integrity and alert on unexpected changes.
3. `ensure_customer_role(uuid)` remains SECURITY DEFINER and callable by runtime with arbitrary UUID input.
4. RLS is disabled on all inspected app and Auth relations; no tenant isolation guarantee exists.
5. Default privileges do not provision runtime access for new app-owned public objects; provisioning drift is possible.
6. No runtime sequence access was observed; future inserts into sequence-backed tables must be tested under the exact runtime grants.

No ACL or role changes are authorized by this audit. Keep operational APIs disabled; do not deploy or merge.

Next: finish the remaining PR changed-path source audit, reconcile migration/provisioning scripts with this live ACL inventory, then verify exact-HEAD CI and authenticated Development E2E under the restricted runtime role.



### 18.9 Critical provisioning/live ACL discrepancy — role_requests

The live catalog ACL detail requires a correction and a stronger risk classification than the summary in 18.2–18.3:
- `role_requests` has table-level `SELECT` for `smh_api_runtime`.
- Column-level `INSERT`: `user_id`, `requested_role`, `applicant_name`, `phone`, `shop_name`, `vehicle_note`.
- Column-level `UPDATE`: `requested_role`, `applicant_name`, `phone`, `shop_name`, `vehicle_note`, `requested_at`.
- No UPDATE privilege was observed for `status`, `reviewed_by`, `review_note`, or `reviewed_at`.
- ACL entries show `shwe_mong_hsat_app` as grantor.

This contradicts the source provisioning statement `REVOKE ALL PRIVILEGES ON TABLE public.role_requests FROM smh_api_runtime`. The live table SELECT and column DML privileges remain present. Table-level REVOKE does not necessarily clear separately granted column ACLs; the remaining table-level SELECT also proves the expected table revocation is not reflected in the live state.

**Impact:** A party holding the runtime DB credential can read role request data and insert a request with a caller-selected existing profile UUID, or alter request detail columns. This is not an HTTP role escalation path in the current Function because no role-request route exists, and the runtime cannot update approval/reviewer fields from the observed ACL. It is still unnecessary personal-data exposure and request-forgery capability at the database boundary.

The earlier statement in 18.2 that runtime INSERT/UPDATE is false refers only to table-level privileges; it must not be interpreted as absence of column-level INSERT/UPDATE. Section 18.3 lists the actual column ACLs.

The `profiles` table also has column INSERT on `phone`, although the current bootstrap query inserts only `user_id` and `display_name`. Remove this unnecessary privilege in a separately approved ACL remediation.

**Remediation gate — not executed:** explicitly revoke role_requests table-level SELECT and every column-level SELECT/INSERT/UPDATE/REFERENCES privilege from runtime, verify ACL expansion and `has_*_privilege` as `smh_api_runtime`, and add a repeatable live ACL assertion to preflight. Remove unnecessary `profiles.phone` INSERT while preserving the current profile API contract. No GRANT/REVOKE or migration is authorized by this audit entry.


## 19. Migration runner, OAuth routing, and CI/deployment workflow source audit (2026-12-24)

Read-only review of exact-HEAD source files:
- `scripts/run-migrations.mjs` blob `bf570132185ee6a3991b158b93fa10018b4d0c37`
- `scripts/validate-migrations.mjs` blob `a199e9983bafbd790d8df9a2ee86f08bd0e2878e`
- `db/migrations/0002_role_registration_requests.sql` (role request schema)
- `db/migrations/0005_migration_checksums.sql`
- `db/provisioning/0001_profile_runtime_grants.sql`
- `lib/oauth-routes.ts` blob `e733140d827c297fd403eba6252811d4f843f7e5`
- `lib/neon-auth.ts` blob `245f3dd227898850aec659ed1e52881f87711782`
- `lib/neon-session-identity.ts` blob `f98937885e59e984e9db46d05e2d31514b7cfb22`
- `lib/neon-operational-capabilities.ts` blob `0d566d80606b7f77f7db22b357f378a6262707dd`
- `.github/workflows/ci.yml`, `.github/workflows/deploy-neon-development.yml`, `.github/workflows/page.yml`

### 19.1 Migration runner — positive controls

- Defaults to dry-run; `--apply` is required before SQL migrations execute.
- `--adopt-checksums` is rejected unless `--apply` is also present.
- Acquires a session advisory lock before inspecting migration history.
- Checks for Neon Managed Auth prerequisite, migration history gaps/unknown versions/name drift, and SHA-256 checksum drift.
- Runs each migration in its own transaction and rolls back that migration on failure.
- Migration 0005 checksum adoption is constrained to a pending version 5 with no later pending version; historical SQL fingerprints are backfilled in the same transaction.
- SQL values are parameterized; source migration filenames and ordering are validated before application.

### 19.2 Migration runner — remaining operational gate

The runner accepts any supplied `DATABASE_URL` and does not independently assert the target Neon project, branch, database, environment, or expected database role before `--apply`. Therefore a mistaken or misdirected environment variable could target an unintended database. This is not evidence that Production was modified; no migration was run in this audit.

**Gate:** before any future apply, require a separate read-only target identity/branch preflight, print and compare the exact expected project/branch/database/role, and obtain explicit approval for that specific migration and target. Do not use the script against Production until this gate is met. The source validator checks naming/history metadata and transaction-boundary patterns; it is not a SQL semantic parser and does not prove live schema equivalence.

### 19.3 OAuth and session identity source

- OAuth route mapping is a static allowlist of `customer`, `shop_owner`, and `rider` to `/customer/`, `/shop/`, and `/rider/`; no user-provided role string is used as a route key outside the TypeScript union.
- The route helper normalizes slashes but does not itself validate that `origin` is a trusted origin. Call-site review must ensure the origin comes from the fixed application deployment origin / `window.location.origin`, never an untrusted URL parameter.
- Public Auth configuration contains only `NEXT_PUBLIC_*` URLs; API tokens are retrieved from the active Neon Auth session at runtime and sent in Authorization headers with `cache: no-store`.
- The frontend session/profile identity helper rejects empty or mismatched user IDs. This is a client-side consistency guard only; the Function must continue deriving the subject from the verified JWT.
- Operational workflow flags remain false for Shop Management and Rider Delivery.

### 19.4 CI and manual Development deployment controls

- CI triggers on PRs to main and pushes to main; permissions are limited to `contents: read`; third-party GitHub Actions are pinned to commit SHAs in the inspected workflow.
- CI checks migration source metadata, root and Function dependency audit, Node 24 Function bundling, TypeScript, unit tests, and static Pages build.
- The Development Function deploy workflow is manual-dispatch only, checks for a successful push CI run on the exact selected SHA, checks out that SHA, requires Neon and Upstash secrets, and deploys only to the named Development branch.
- Its smoke tests check health/database connectivity, unauthenticated and malformed-token rejection, and disallowed CORS. They do not prove authenticated profile correctness, account isolation, ACL least privilege, tenant RLS, or order workflows.
- Pages deployment requires explicit manual dispatch and configured public runtime URLs; the workflow rejects known Development Auth/API endpoint substrings. CI's static export does not establish a live Auth/API integration.

### 19.5 Migration/role schema and ACL residual

Migration 0002 creates `role_requests` for Shop Owner/Rider requests, but current Function source exposes no role-request HTTP endpoint. The live Development ACL discrepancy documented in Section 18 nevertheless leaves runtime table/column privileges on this table. Treat this as unnecessary database-level data exposure and request-forgery capability, not proof of an HTTP role-escalation endpoint.

### 19.6 Decision

No direct SQL injection or unparameterized request-derived SQL identifier was identified in the reviewed Function routes. This is a targeted source review, not a complete proof over all 127 changed paths. Remaining gates include OAuth call-site origin verification, full client/store and component review, all migration semantics against live catalog, dependency/artifact provenance, authenticated Development E2E, and cross-account adversarial tests.

No code, database, ACL, RLS, role, Auth, secret, deployment, or Production changes were made.

## 20. Frontend, client-side identity, and local-state security audit (2026-12-24)

Read-only review of exact HEAD `b74aba57e55ed3f11ed389b53a66c5d0b72ae0cd`:
- `components/Auth.tsx`
- `components/App.tsx`
- `lib/store.ts`
- `lib/supabase.ts`
- `lib/supabase-config.ts`
- `lib/neon-auth.ts`
- `lib/neon-session-identity.ts`
- `lib/app-shells.ts`
- `lib/oauth-routes.ts`
- `app/page.tsx`, `app/customer/page.tsx`, `app/shop/page.tsx`, `app/rider/page.tsx`, `app/admin/page.tsx`

### 20.1 Positive client-side controls

- Supabase URL and anon key exports are empty; `isSupabaseConfigured()` always returns false. The legacy adapter cannot activate even if stale public Supabase environment variables exist.
- In Neon Auth mode, App initialization explicitly uses a fresh `seedState()` and does not call `loadStateWithSnapshot()`. The legacy `localStorage` state remains untouched and is not hydrated into the authenticated UI.
- Legacy local persistence uses structural validation, versioned migration, compare-and-set under Web Locks, and stops writes after detected cross-tab conflict or storage failure. These controls reduce accidental local data overwrite but do not make local state authoritative or secure.
- Public signup is restricted to Customer by `isPublicSignupRole`; Shop Owner/Rider contexts are login-only. Password length and Myanmar phone format are checked client-side, with the API still responsible for authoritative validation.
- `parsePersistedRoles` rejects missing, malformed, unknown, duplicate/multi-role assignments. `hasAppContextRole` requires exactly one role matching the current shell.
- The App rejects a profile whose role does not match the current shell and attempts to sign out the mismatched session. The session bridge also compares API profile user ID with the active Better Auth session user ID.
- Admin route is a static locked page; no client route exposes Admin operations.
- OAuth callback call-site found in `components/Auth.tsx` constructs origin from `window.location.origin` and base path from build-time `NEXT_PUBLIC_BASE_PATH`; no URL query/parameter-derived origin was found at this call-site. `googleOAuthCallbackUrl` itself accepts arbitrary origin, so the helper is not a trust boundary and future call-sites must preserve this constraint.
- Neon profile GET/PATCH calls use the session token in Authorization headers and `cache: no-store`; PATCH body contains only display name and phone, not a target user ID.

### 20.2 Confirmed operational/demo limitations

- In Neon Auth mode, operational data starts from `seedState()`, not Neon business APIs. Operational workflow flags remain read-only/false.
- Checkout handler explicitly refuses to submit an order in Neon mode. Customer order history, Owner management, Admin, and Rider operations are disabled or blocked.
- In the reviewed Neon Auth path, `seedState()` returns empty wards, shops, items, orders, and riders. Guest browsing therefore does not receive a populated catalogue from this initializer. `demoSeedState()` is a separate fixture builder and is not called by the reviewed App initialization path. If legacy localStorage/demo mode is ever re-enabled, retain explicit demo labels and never present those records as live inventory, availability, pricing, or fulfilment.
- Customer addresses, favourites, and cart are client AppState fields. No Neon persistence/API for these records was found in the reviewed client/API scope. In Neon mode they are in-memory only and are not durable across reloads.
- `lib/supabase.ts` still contains a broad legacy Supabase data adapter, including reads and diff-based writes for shops, menu items, orders, riders, wards, and settings. It is currently unreachable through the hard-disabled Supabase configuration guard; keep the guard intact until the adapter is retired or replaced under a separately tested change.

### 20.3 Cross-account in-memory state retention — unresolved client privacy defect

The App initializes local operational/customer state once. When the Neon session changes to a different valid account, `handleNeonProfile` replaces the profile/session identity but does not reset or partition the existing in-memory `AppState`. It clears profile state on some failure/mismatch paths, but the successful different-account path does not clear cart/customer fields or other mutable state.

**Impact:** if a browser session changes accounts without a full page reload, locally entered customer addresses, favourites, cart contents, or other unsaved in-memory state may remain visible to the next account in that same App instance. This is not a server-side IDOR and no cross-account database read was observed; it is a client-side data separation/privacy risk. The same lifecycle should be tested for sign-out/sign-in, cross-tab session changes, OAuth callback, and guest-to-authenticated transitions.

**Required remediation gate:** before customer data persistence is implemented, key every user-owned client state by the verified session user ID and clear sensitive/user-specific in-memory state synchronously whenever that ID changes or the session signs out. Add two-account browser tests proving no address/favourite/cart/profile state crosses accounts. Do not persist sensitive state to shared localStorage as a workaround.

### 20.4 Remaining review scope

- The review is targeted to the listed files, not the complete 127-file PR diff. Full component review (Customer, Orders, Owner, Rider, Admin, UI, business logic, image uploads, and all tests) remains pending.
- No repository-wide code-search result was available to prove there are no other OAuth helper call-sites; the reviewed Auth component is the observed call-site in the inspected import graph.
- No authenticated browser E2E was run. Real Google OAuth, password-reset OTP delivery, session switching, guest transitions, browser storage behavior, and two-account isolation remain unverified.
- No direct Neon business-data API is present in the reviewed client paths; no operational client write to Neon Function was found.

### 20.5 Decision

**Positive:** Neon-only configuration guard, Customer-only signup policy, single-role UI contract, route mismatch rejection, session/profile UUID consistency check, locked Admin route, and explicit checkout/operational workflow blocks are present.

**Blocker:** successful account switching does not reset/partition existing in-memory AppState. Keep operational/customer-data persistence and business workflows disabled until the client state isolation defect is fixed and verified. The seeded catalogue must continue to be identified as demo data.

No application code, database, ACL, RLS, role, Auth configuration, secrets, deployment, or Production resources were changed by this audit. Only this evidence document is to be updated.

## 21. Customer, Owner, Rider, Admin component and workflow-lock audit (2026-12-24)

Read-only review at source HEAD `e216ab6b8bb1a881c1364f6293aa03fe2e8f1a87`:
- `components/Customer.tsx`, `components/Orders.tsx`, `components/Owner.tsx`, `components/Rider.tsx`, `components/Admin.tsx`, `lib/seed.ts`, `lib/neon-operational-capabilities.ts`
- App routing/prop wiring in `components/App.tsx`
- Page wrappers: `app/customer/page.tsx`, `app/shop/page.tsx`, `app/rider/page.tsx`, `app/admin/page.tsx`

### 21.1 Neon workflow lock controls confirmed

- Customer cart entry checks `authEnabled` and refuses navigation to checkout, showing an explicit Neon backend-not-connected message.
- Customer order-history entry is similarly blocked in Neon mode; the UI says Neon Order History API is not ready and does not present local demo orders as real history.
- Shop Owner component receives `neonReadOnly` from the false `shopManagement` capability and returns a dedicated locked state before rendering local shop operations.
- Rider component receives `neonReadOnly` from the false `riderDelivery` capability and returns a dedicated locked state before rendering local rider selection, delivery mutations, or settlement views.
- Admin route is a static locked page and does not mount the Admin component. The customer/shop/rider page wrappers bind fixed app contexts; actual role enforcement still depends on Neon profile validation in App/session handling and server-side Function authorization.
- The legacy local/demo Owner/Rider/Admin components still contain extensive local-state mutation paths. They are not Neon server-backed capabilities; keep the Neon read-only guards and Admin route lock intact.

### 21.2 Customer data handling

- Customer address CRUD, default-address selection, and favourites update React AppState only. In Neon mode the UI explicitly labels address storage as current-session temporary and warns that reload/sign-out loses it.
- Customer profile name/phone are sourced from Neon profile and saved through the Neon profile API path; legacy non-Neon profile updates remain local state.
- Checkout component itself contains a local order-building path and displays COD/KBZPay/Wave options, estimated delivery, and submit controls. The reviewed Neon route blocks entry before this component is mounted. These controls must not be interpreted as a working payment or order-placement integration.
- No customer address/favourite/cart server persistence or operational order API was found in this reviewed component scope.

### 21.3 Demo fixture boundaries

- `demoSeedState()` contains explicit `isDemo: true` sample wards, shops, menu items, riders, and sample orders. Several UI surfaces render a visible “နမူနာ” marker for demo shops/orders/riders/wards.
- Production `seedState()` is empty for operational records. The reviewed Neon App initializer uses this empty state rather than `demoSeedState()`.
- Demo fixture content is therefore not loaded by the reviewed Neon initialization path. If demo mode is later enabled, every sample transaction and catalogue record must remain clearly marked and excluded from live customer promises, sales, settlement, and operational reports.

### 21.4 Remaining risks and limits

- Section 20's successful account-switch in-memory AppState retention finding remains open. Customer address/favourite/cart state is in this AppState, so the privacy impact is relevant even though these fields are temporary and not server-persisted.
- Admin's UI lock is not an authorization boundary. No Admin backend provisioning/authorization implementation was established by this client review; server-side deny-by-default remains mandatory.
- Shop Owner/Rider local components are feature-rich and include owner/rider selection and local state mutation when not in Neon read-only mode. The safety of any legacy non-Neon mode depends on the existing adapter/configuration and must not be generalized to Neon or production authorization.
- Static source review did not execute browser flows. No authenticated E2E, payment-provider settlement, live order placement, two-account isolation, or cross-tab session test was performed.
- The checkout component's local submit path is not proof of a Neon order endpoint. In the current Neon flow the user cannot reach it through the cart action; server-side order creation remains absent/unverified.

### 21.5 Decision

**GO only for the restricted Neon identity/profile shell and explicitly locked operational UI. NO-GO for customer checkout, payments, Shop Owner management, Rider delivery, Admin operations, and live catalogue/order/settlement claims.**

Keep operational capability flags false, preserve the checkout/order-history guards and Owner/Rider read-only branches, and retain the static Admin lock until server-side actor authorization, tenant isolation, data integrity, and authenticated E2E evidence pass.

No application code, database, ACL, RLS, role, Auth configuration, secrets, deployment, or Production resources were changed by this audit. Only the audit document is updated.


## 22. Frontend security and business-logic deep audit — checkout, money, order lifecycle, COD, and actor boundaries (2026-12-24)

### 22.1 Source evidence and scope

Read-only review at exact PR head `42ac5ded215809fcfa2f65fc653f4da5e1f19384`:
- `components/App.tsx` — AppState initialization, Neon session/profile bridge, checkout navigation, order action queue, role-specific route rendering.
- `components/Orders.tsx` — Checkout submit path, customer/owner/admin order views, rider assignment controls.
- `components/Rider.tsx` — Rider view lock, delivery confirmation UI.
- `components/Owner.tsx` and `components/Admin.tsx` — Owner/Admin local workflows and Neon lock boundaries.
- `lib/logic.ts` — cart mutations, option pricing, totals, availability checks.
- `lib/order-logic.ts` — local order construction, order status transitions, composite order/shop identity mutation.
- `lib/rider-logic.ts` — rider assignment, pickup/delivery, COD recording, delivery-failure handling.
- `lib/admin-logic.ts` — dashboard and reporting calculations.
- `lib/seed.ts` — production-empty seed and explicitly marked demo fixtures.
- Relevant source blob SHAs: `components/App.tsx` `6e8db28e66af50622724b7a259bb09771d4eb782`; `components/Orders.tsx` `1119412aa4b02a3427e6b881b6b1ee2dc2719b57`; `lib/logic.ts` `f53e54e9caf8c1b4aec8e09c46dd7ef108a0faf7`; `lib/order-logic.ts` `b16cbc2001f91f76b40e5c0f8fb8b6b88ae3e37d`; `lib/rider-logic.ts` `e3af3386bbde243841a0ac1d14de46bb7e01729f`; `lib/admin-logic.ts` `3259933f2333030103f8989bdd8676589be65fdb`; `lib/seed.ts` `9ef7401bbd6b948cbf4b7b06ceff2f2bd3383b7f`.

### 22.2 Cart, price, fee, and quantity validation

- MMK formatting rounds for display, but rejects non-finite, negative, and unsafe rounded values. Business totals use whole-number MMK and safe-integer checks rather than floating-point currency arithmetic.
- Option prices are non-negative safe integers; malformed configured option deltas propagate as invalid. Cart add validates item/shop relationship, availability, option membership, positive safe-integer quantity, unit-price multiplication, and one-shop-per-cart.
- Checkout recalculates from menu item snapshots, option prices, selected ward delivery fee, shop minimum order, and ETA. It rejects missing/unavailable/cross-shop items, malformed quantities/options, invalid ward/shop settings, and unsafe subtotal/total arithmetic. Stale menu item IDs are rejected by order creation even though cart display totals intentionally skip deleted items.
- **No finite business quantity ceiling or inventory/stock reservation was found.** Quantities are constrained by safe-integer arithmetic only; there is no per-item maximum, stock quantity decrement, atomic stock check, or reservation. A safe integer is not a commercially safe order limit. Add server-enforced item/order quantity limits and atomic stock validation before enabling real checkout.
- No discount, coupon, tax, or promotion calculation was found in the reviewed checkout path. This audit therefore makes no claim that discount arithmetic is implemented or verified.

### 22.3 Checkout reachability and persistence boundary

- In Neon Auth mode, the cart's `onCheckout` callback explicitly refuses navigation and displays a backend-not-connected message. Order-history navigation is also blocked.
- The Checkout component is still imported and rendered by the internal `view === "checkout"` branch; its submit handler calls local `createOrder()`, updates local AppState, clears the cart, and displays a successful local order message. No Neon order-creation API is called.
- In the reviewed App component, the only assignment to `view = "checkout"` is inside the guarded cart callback. No external URL/query route or separate checkout page was found in this path. This is a source-level navigation barrier, not a server authorization boundary; the Checkout component itself has no `authEnabled`/capability guard. Retain the navigation guard and add a component-level fail-closed guard or remove the local checkout component from Neon builds before any route refactor.
- `createOrder()` constructs a local Order and does not set the optional `customerUserId`. There is no server-generated order ID/code, customer ownership binding, idempotency key, or persistent order endpoint in this flow. Client-side order creation is not a production transaction.
- Local order code is derived from date plus `existingOrderCount + 1`; this is not a concurrency-safe unique sequence across tabs/devices or independent clients. Production order codes and IDs must be allocated transactionally by the backend with unique constraints and idempotent request handling.

### 22.4 Order lifecycle and actor authorization

- Pure local order logic defines allowed state transitions and validates order/shop composite identity; mutation helpers reject missing or duplicate `(orderId, shopId)` identities. App-level order action processing re-resolves the latest order before applying a transition and serializes the pending action slot.
- These checks improve local-state consistency but do not authenticate the actor. `transitionOrder` and `applyOrderActionToOrders` are client-side logic; no server-side actor identity, shop membership, rider assignment authorization, Admin permission, or immutable transaction receipt is established by these checks.
- Owner, Admin, Rider, and Customer components contain direct local AppState mutation paths in non-Neon mode. Neon currently hides/locks the operational Owner/Rider/Admin UI and blocks checkout/history entry; this is a capability/UI boundary only. It must not be used as proof that legacy local mutation paths are secure or that a user cannot forge requests against a future API.
- Production implementation must enforce role + resource scope on every server command, use a server-verified session subject, bind Owner actions to the authenticated owner's shop, bind Rider actions to the currently assigned rider, reserve Admin actions for explicitly provisioned Admin identities, and reject Customer attempts to mutate other users' orders. Persist each transition and audit event atomically with idempotency and concurrency control.

### 22.5 COD and manual prepaid accounting

- Rider `deliverOrder()` accepts only `picked_up` orders and validates whole, non-negative safe-integer COD amounts. If collected cash differs from order total, a note is required. KBZPay/Wave are recorded with zero COD cash.
- **COD amount is not bounded by the order total.** With a non-empty note, the local function accepts zero, under-collection, or over-collection. This may be useful for documented exceptions but does not itself enforce refund/shortfall/overpayment approval, evidence, or reconciliation. Production settlement must represent the variance as a separately classified, authorized adjustment; do not silently treat an arbitrary entered amount as reconciled cash.
- Admin dashboard and sales-by-day calculations use `codCollected ?? total` for delivered COD orders. Thus a delivered legacy/corrupt record with missing COD collection is reported as if the full order total had been collected, whereas Rider day summary treats missing/invalid COD as an issue and suppresses the summary. These reporting rules are inconsistent and can overstate collected cash. Missing COD collection must be an exception/unknown value, not silently defaulted to total.
- KBZPay/Wave checkout text explicitly says transfer occurs outside the app and that the app does not directly transfer money. However, delivered non-COD orders are included in prepaid/revenue reports using the order total without a provider transaction reference, verified payment status, settlement callback, or reconciliation evidence in this reviewed source. These figures are order-value claims, not verified cash receipts. Production reports must separate `prepaid claimed`, `provider confirmed`, and `settled/reconciled`.
- Shop commission percentage may remain unset and the UI presents it as unset rather than inventing a rate. Delivery fee ownership is explicitly shown as undecided/separate. Do not treat owner/rider local settlement summaries or local settlement marks as financial ledger evidence.

### 22.6 Demo fixture and Neon shell boundary

- `seedState()` contains empty operational wards/shops/items/orders/riders. `demoSeedState()` separately creates `isDemo: true` sample records. Neon App initialization uses `seedState()`; the reviewed Neon Owner/Rider locks and Admin static lock prevent local demo operations from being presented as live workflows.
- No evidence in this reviewed path shows demo fixtures entering Neon operational state. This remains source-level evidence only; no authenticated browser E2E or two-account test was run.

### 22.7 Findings, severity, and required gates

**Critical — production blockers**
1. No server-backed checkout/order creation, customer ownership binding, server-side totals, or idempotent transaction endpoint.
2. No server-side actor/tenant authorization or trusted order lifecycle mutation. Client role UI and pure TypeScript transition helpers are not authorization boundaries.
3. No stock quantity/inventory reservation or finite commercial quantity limit; overselling and unbounded order quantities remain possible if this local flow is adapted directly into production.
4. Manual KBZPay/Wave values are reported as prepaid revenue after delivery without payment-provider verification or reconciliation evidence.

**High — accounting/integrity blockers**
5. COD collection may be any non-negative integer, including zero or greater than order total, if accompanied by a note; no variance approval/reconciliation workflow is enforced.
6. Admin dashboard and daily sales calculations default missing COD collection to full order total, potentially overstating cash collected; Rider summary instead flags missing values.
7. Client-generated order code sequence is not safe for concurrent production order creation; no backend uniqueness/idempotency evidence.
8. Checkout component itself has no Neon guard, although the only reviewed navigation callback into it is guarded. This is defense-in-depth debt, not evidence of a currently reachable public bypass.

### 22.8 Decision

**NO-GO for production checkout, order placement, stock control, Owner/Admin/Rider operations, COD settlement, or KBZPay/Wave revenue recognition.** Keep Neon operational capability flags false and retain existing UI locks. Before enabling any workflow, implement server-authoritative price/fee calculation, stock reservation, authenticated actor/resource authorization, atomic order transitions, idempotency, immutable audit records, COD variance controls, payment-provider verification/reconciliation, and adversarial authenticated E2E tests across distinct accounts/shops/riders.

This was a read-only source audit plus audit-document update only. No application code, database schema/data, ACL, RLS, Auth configuration, secrets, deployment, Production resource, or merge was changed.


## 23. Backend Function, JWT verification, DB authorization, and transaction-boundary audit (2026-12-24)

### 23.1 Scope and evidence

Read-only review of exact GitHub PR head `f40c10f1d44ef6290d3ed2590fa96ffefad2c0a7` and the Neon Development branch:
- GitHub `backend/neon-function/index.mjs` blob `23dd3d100558813243da4414927244740e9fa864`.
- `backend/neon-function/auth-utils.mjs` blob `35d1506284be787b0c23f01856a77837a3e2fd44`.
- `backend/neon-function/authenticated-context.mjs` blob `d8595cda1046f1294437aae11e96ae92ad84ccc9`.
- `backend/neon-function/http-utils.mjs` blob `98b7995cadfc9c5139b2a4d40dac817cf766d820`.
- `backend/neon-function/runtime-utils.mjs` blob `4a46dd76baeb1c5028f3e6e958d5b7020a34585d`.
- `backend/neon-function/rate-limit.mjs` blob `f702ec1728c2a5f99491c6e2a999ec1af715527e`.
- Tests reviewed: `auth-utils.test.mjs`, `authenticated-context.test.mjs`, `http-utils.test.mjs`, `runtime-utils.test.mjs`, `rate-limit.test.mjs`.
- CI/deploy workflow source: `.github/workflows/ci.yml` blob `4c7a83f3d662747e1f1df1c752848b65f1f2329b`; Development deploy workflow blob `7e3428d4d54bf709e0afc9d0c4030d2842a572c1`.
- Neon Development project `steep-hill-42532956`, branch `br-cool-grass-bid0kcxw`, DB `shwe_mong_hsat`, PostgreSQL `17.12`.
- Live Function metadata: `smhapi`, active deployment #43, completed, Node.js 24, 2048 MiB, created `2026-12-20T15:18:18Z`. Reported deployed environment variable names: `DATABASE_URL`, `NEON_AUTH_BASE_URL`, `NEON_AUTH_JWKS_URL`. No source/bundle SHA is exposed in the retrieved deployment metadata.
- All SQL catalog/ACL checks below were read-only and executed as the Development app-owner role unless explicitly stated. Runtime identity was separately checked while logged in as `smh_api_runtime`.

### 23.2 Function route inventory and authorization

- Current GitHub Function source exposes only `GET /health`, `GET /v1/me`, and `PATCH /v1/me`. No order, checkout, payment, shop management, rider delivery, role-request, settlement, or Admin API route exists in the reviewed entry point.
- `/health` is intentionally unauthenticated and reports database connectivity; it does not expose profile/business data.
- Profile routes call `createAuthenticator` before user-specific work. The verifier uses `jose.jwtVerify` with the Neon Managed Auth JWKS, issuer and audience both pinned to the Auth URL origin, and algorithm allowlist `EdDSA`. It additionally requires a positive safe-integer `exp` and UUID-shaped `sub`; the database actor ID is derived from verified `payload.sub`, not a request body/query user ID.
- The verifier preserves only `sub`, `iss`, `aud`, and `exp` for the DB context. Unit tests cover wrong issuer/audience/key/algorithm, missing/expired exp, absent audience, malformed subject, and valid EdDSA.
- `GET /v1/me` permits only `customer`, `shop_owner`, or `rider` context values; customer context bootstraps the authenticated user's profile and calls `ensure_customer_role(user.id)`. Shop Owner/Rider contexts are read-only identity checks and require exactly one matching active role. Admin is not an accepted app context and there is no Admin API.
- `PATCH /v1/me` accepts only display name and normalized Myanmar phone, applies bounded JSON parsing, validates name/phone, and updates the row selected by verified `user.id`; it does not accept a target user ID.
- All observed Function SQL statements are static and parameterized. No request-derived SQL identifiers or dynamic SQL construction were found in this entry point.
- CORS uses a fixed GitHub Pages origin allowlist; localhost is added only when `APP_ENV=development`. Requests with no Origin can still reach the API, but profile routes still require a valid bearer JWT. CORS is not treated as authentication.
- Rate-limit policy is per verified subject: profile reads 60/minute and writes 10/minute. Shared Upstash Redis uses a single atomic Lua EVAL; missing/invalid credentials, timeout, malformed response, or service failure returns unavailable and the route fails closed with 503. Isolate-local fallback requires explicit `ALLOW_LOCAL_RATE_LIMIT_FALLBACK=true`.

### 23.3 JWT context and PostgreSQL trust boundary

- `inAuthenticatedTransaction` validates the verified claim envelope and checks that `user.id` equals `claims.sub`, then starts a transaction, sets a transaction-local `request.jwt.claims` GUC, invokes the callback on that same client, commits/rolls back, and always releases the connection.
- The helper's own source comment correctly states that this custom GUC is **not a cryptographic proof to PostgreSQL**: any SQL-capable role can set custom GUCs. It must not be used as trusted RLS identity under an arbitrary-SQL/SQL-injection threat model.
- The live Development database has **zero public RLS policies**, and every inspected public business table has RLS disabled and not forced. This is currently contained by the runtime role's lack of operational table privileges, not by tenant RLS.
- Consequently, do not enable operational table grants or add RLS policies that trust `request.jwt.claims` until the previously documented non-forgeable database actor-verification boundary is independently solved. Parameterized SQL reduces injection risk but is not a substitute for that proof.

### 23.4 Live runtime role and ACL verification

- A read-only connection as `smh_api_runtime` returned `current_user = session_user = smh_api_runtime`, database `shwe_mong_hsat`, PostgreSQL `17.12`. This matches the Function's startup `assertRuntimeIdentity` expectation.
- Live Development confirms runtime has no table-level SELECT/INSERT/UPDATE/DELETE on operational tables including `orders`, `order_items`, `shops`, `riders`, `menu_items`, `settlement_marks`, customer address/favourite tables, and status/note event tables.
- Runtime has table-level SELECT on `profiles`, `user_roles`, and unexpectedly `role_requests`. Column inspection confirms:
  - `profiles`: SELECT on all columns; INSERT only `user_id, display_name`; UPDATE only `display_name, phone, updated_at`.
  - `user_roles`: SELECT on `user_id, role` only.
  - `role_requests`: SELECT on every column, INSERT on `user_id, requested_role, applicant_name, phone, shop_name, vehicle_note`, UPDATE on `requested_role, applicant_name, phone, shop_name, vehicle_note, requested_at`; no INSERT/UPDATE on approval/reviewer columns.
- This is the same provisioning/live-ACL mismatch previously identified in Section 18 and remains present at this inspection. The source provisioning file revokes role_requests access, but live Development still grants it. It is an unnecessary data exposure and request-data mutation capability for the DB runtime credential; it is **not** evidence of an HTTP role-request route, which does not exist in current Function source.
- Live `ensure_customer_role(uuid)` is SECURITY DEFINER, owned by `shwe_mong_hsat_app`, has pinned `search_path = pg_catalog, public`, PUBLIC EXECUTE false, and runtime EXECUTE true. Its body inserts the supplied UUID as customer with `ON CONFLICT DO NOTHING`. The current HTTP caller passes only verified `user.id`; however, the SQL function itself trusts its UUID argument. Any future endpoint must never expose arbitrary caller-supplied UUIDs to this function. The existing grant also means the runtime DB credential can invoke it directly; treat this as a narrow but material least-privilege concern until a caller-bound database proof is available.
- No grant, role, RLS policy, function definition, or database object was changed.

### 23.5 Transaction and idempotency assessment

- Profile PATCH is one parameterized UPDATE inside a transaction; profile bootstrap plus customer-role ensure plus role read occur on one transaction client. Transaction helper tests cover COMMIT, ROLLBACK, connection release, claim mismatch, expiry, malformed claims, and claim minimization.
- This is evidence for atomicity of the **profile-only** operation, not for order/payment atomicity.
- The live schema has an order unique code, composite `(id, shop_id)` key, customer/idempotency-key unique index, status-event table, and other operational tables. Their presence does not establish that an API uses them, that actor checks exist, or that a multi-row order/payment transaction is implemented. No such route exists in the reviewed Function.
- No server-side order creation, inventory reservation, payment provider verification, COD settlement, assignment, or order-state transition command was found. There is therefore no operational transaction workflow to test yet.

### 23.6 Deployment/source parity and rate-limit configuration

- Active Development Function #43 is completed and Node.js 24, but its metadata exposes no source commit or bundle hash. The current GitHub source cannot be proven identical to deployed Function #43.
- Current GitHub source's rate limiter reads `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` and fails closed if they are absent. Function #43 metadata lists only `DATABASE_URL`, `NEON_AUTH_BASE_URL`, and `NEON_AUTH_JWKS_URL`; it does not list the two Upstash variable names.
- The checked-in manual deploy workflow explicitly passes both Upstash variables. However, the deployed metadata and workflow/source do not establish that the current deployment has them or that deployment #43 was built from this exact GitHub HEAD. If #43 runs the reviewed rate-limiter source without those variables, authenticated profile GET/PATCH requests will receive 503 from the fail-closed limiter. This is a **deployment configuration/parity blocker requiring safe verification**, not a claim that the live profile API was authenticated and tested in this audit.
- No secrets or token values were retrieved. No live authenticated request was made.

### 23.7 Severity and decision

**Critical — keep operational workflows disabled**
1. No server API exists for checkout/order, stock, payment, shop/rider lifecycle, Admin operations, or settlement.
2. Database actor context still relies on a caller-settable custom GUC; it is not a cryptographically trusted PostgreSQL identity.
3. No public RLS policies exist and business tables remain runtime-inaccessible. Do not grant operational table access until a non-forgeable actor boundary and tenant-scoped authorization are proven.
4. Deployed Function source/bundle parity is unknown; current metadata does not show the Upstash env names required by current source's fail-closed profile rate limiter.

**High — least-privilege and deployment consistency**
5. Live runtime still has unexpected `role_requests` table SELECT and column INSERT/UPDATE privileges despite provisioning source revokes.
6. Runtime can EXECUTE SECURITY DEFINER `ensure_customer_role(uuid)`; current route passes verified subject only, but the DB function accepts any UUID and must not become a generic public/user-controlled command.
7. Profile transaction tests are unit tests; no authenticated multi-account E2E, connection-pool A→B isolation, concurrent command, or rollback test against the deployed API was executed.

**Decision: NO-GO** for production operational API, order/payment/stock flows, Shop Owner/Rider/Admin operations, and tenant data access. GO remains limited to the restricted identity/profile shell only after deployment parity and required rate-limit configuration are independently verified.

Next safe proof sequence: (A) obtain a source/bundle provenance record for the active Development deployment without exposing secrets; (B) verify only the presence/absence of required env variable names and authenticated profile route outcomes using dedicated Development test accounts, with no token values logged; (C) remediate the role_requests ACL discrepancy only after separate explicit Development DB approval and then re-inventory; (D) complete the non-forgeable DB actor-verification design; (E) only then design and test narrowly scoped business commands, atomic transactions, idempotency, and tenant isolation.

This section is based on GitHub source review, Neon deployment metadata, and read-only Development catalog/ACL queries. No source code, database data/schema, grants, roles, RLS, Auth settings, Function environment, secrets, deployment, Production resource, or PR merge was changed.


## 24. Development Function deployment provenance and runtime verification (2026-12-24)

### 24.1 Scope and evidence

Read-only inspection of:
- Exact GitHub HEAD before this documentation update: `c16584064eb51cf595c20d994beb97545e769fc1`.
- `.github/workflows/deploy-neon-development.yml`, blob `7e3428d4d54bf709e0afc9d0c4030d2842a572c1`, fetched from that exact HEAD.
- Neon Function `smhapi` on Development branch `br-cool-grass-bid0kcxw`, project `steep-hill-42532956`.
- Read-only Function logs for the seven-day window ending 2026-12-24.
- GitHub workflow-run lookup for the exact HEAD SHA, both `push` and `pull_request` events.

No secret values, JWTs, database credentials, or user authentication data were retrieved. No API request using a real user token was made.

### 24.2 Active deployment metadata and environment-name inventory

Neon reports:
- Function: `smhapi`.
- Active/current deployment: **#43**, status `completed`.
- Runtime: `nodejs24`; memory: 2048 MiB.
- Deployment created: `2026-12-20T15:18:18.305050Z`.
- The deployment metadata reports these environment/secrets names only: `DATABASE_URL`, `NEON_AUTH_BASE_URL`, `NEON_AUTH_JWKS_URL`.

The required-variable presence check, limited strictly to names, is:

| Variable name | Deployment #43 metadata |
|---|---|
| `DATABASE_URL` | Present |
| `NEON_AUTH_BASE_URL` | Present |
| `NEON_AUTH_JWKS_URL` | Present |
| `UPSTASH_REDIS_REST_URL` | **Not listed** |
| `UPSTASH_REDIS_REST_TOKEN` | **Not listed** |

This establishes that the two Upstash names are absent from the deployment metadata returned by Neon; it does not expose or infer their values. The metadata still provides no source commit SHA, bundle digest, or source archive identifier.

### 24.3 Manual deployment workflow and exact-SHA provenance

The checked-in Development deployment workflow:
- Is manual-only via `workflow_dispatch`; merge does not implicitly deploy.
- Requires at least one successful `push` CI run for the exact selected `GITHUB_SHA` before proceeding.
- Checks out that exact SHA.
- Installs locked Function dependencies, bundles the entry point for Node 24, and deploys `smhapi` to the named Development branch.
- Requires `NEON_API_KEY`, `UPSTASH_REDIS_REST_URL`, and `UPSTASH_REDIS_REST_TOKEN` to be non-empty in the workflow environment and passes both Upstash values to the Function deployment.
- Performs unauthenticated health, missing-token, invalid-token, and disallowed-CORS smoke checks after deployment.

For exact HEAD `c16584064eb51cf595c20d994beb97545e769fc1`, GitHub returned no workflow runs for either the `push` or `pull_request` event. The workflow source itself does not prove that deployment #43 was created by this workflow; deployment #43 predates this exact HEAD's Section 23 documentation commit. The available deployment metadata cannot correlate #43 to a Git commit or bundle.

**Provenance result: UNPROVEN.** No reliable evidence links active deployment #43 to an exact repository commit or bundle. The manual workflow's required Upstash configuration is not reflected in #43's reported environment-name inventory. Do not infer a successful workflow deployment from the deployment's `completed` status alone.

### 24.4 Runtime log observations

The read-only seven-day Function log query returned platform invocation records for `smhapi` from 2026-12-20 through 2026-12-23, showing that the Function runtime received invocations during that period. These records do not expose application route names, HTTP response status codes, authenticated profile outcomes, or the Git commit/bundle that handled each invocation.

The logs also include platform lifecycle messages such as `runtime_unhealthy reason=draining` / `evict_grace`, and a Node.js warning concerning the future semantics of PostgreSQL SSL mode aliases (`prefer`, `require`, and `verify-ca`) in a future driver major version. The lifecycle messages alone do not prove an application outage. The SSL warning is a forward-compatibility warning, not evidence that the current TLS connection failed. Review the effective connection-string SSL mode during a later approved runtime configuration audit; do not expose the connection string.

No authenticated profile GET/PATCH test was run because no dedicated Development test account/session credential was safely available in the connected context. Do not ask the user to paste a bearer token or secret into chat.

### 24.5 Findings and decision

**Critical deployment verification blockers**
1. Active Function #43 has no source SHA or bundle digest in available metadata; source parity remains unproven.
2. #43's reported environment-name inventory omits both Upstash variables required by the current checked-in rate limiter and manual deployment workflow. If #43 runs the reviewed rate-limiter source without those variables, profile reads/writes fail closed with HTTP 503. Actual authenticated route behavior remains untested.
3. No exact-HEAD push or pull-request workflow run exists for `c16584064eb51cf595c20d994beb97545e769fc1`; exact-SHA CI is not green and cannot authorize a deployment.
4. Dedicated Development credentials were unavailable; authenticated profile GET/PATCH E2E and two-account isolation remain blocked.

**Decision: NO-GO** for treating deployment #43 as source-verified or for enabling the profile shell as a production-ready service. The Function metadata confirms a completed runtime deployment and the three listed Neon variables, but does not prove exact source parity or the required Upstash configuration. Operational APIs remain NO-GO under Section 23.

### 24.6 Safe next actions

1. Obtain a deployment provenance record (exact source SHA and reproducible bundle digest) through a supported Neon/GitHub deployment process; do not redeploy merely to obtain evidence.
2. Resolve the Upstash variable-name discrepancy only through a separately approved Development configuration change and a controlled verification; never retrieve or print secret values.
3. Obtain dedicated Development test identities through the normal authentication flow and run authenticated profile GET/PATCH tests without logging tokens or personal data.
4. Verify the effective PostgreSQL TLS mode without disclosing the connection string.
5. Keep operational DB grants/RLS/Auth/Function settings and Production unchanged until their own approval gates pass.

This section records read-only metadata, workflow-source, exact-SHA run, and log inspection plus this documentation-only update. No application code, Function environment, secrets, deployment, database schema/data/ACL/RLS/roles, Auth settings, Production resource, or PR merge was changed.


## 25. Historical commit chronology around Neon Function deployment #43 (2026-12-24)

### 25.1 Read-only chronology check

Neon reports deployment #43 was created at `2026-12-20T15:18:18.305050Z`.

GitHub branch commit history for `feat/neon-backend-foundation` was queried for 2026-12-20 (UTC). Relevant nearby commits include:
- `9ea55b571b8b4c738b180daee7236a67edde7a3d` — `2026-12-20T15:17:02Z`, `docs: harden COD and settlement ledger design`.
- `1682b33c680717bbb76757052fe6339a6c4489e3` — `2026-12-20T15:34:08Z`, `security: isolate Neon development deployment from PR CI`.
- `27a445d978cde48fb6f2e57c7850888ec7381967` — `2026-12-20T17:52:24Z`, `Pin Neon CLI and use documented function deploy command`.
- `d4b2a9adf7cef03adf9dbd5c370eb7eafc4b9b6a` — `2026-12-20T19:19:57Z`, `ci: generate and audit locked Neon Function dependencies`.

The nearest preceding branch commit timestamp is not proof that it was the source used for deployment #43. Git commit timestamps, deployment creation time, and workflow dispatch time are distinct facts; no deployment-to-commit linkage is exposed by current Neon metadata.

### 25.2 Workflow-run correlation

For candidate commit `9ea55b571b8b4c738b180daee7236a67edde7a3d`, GitHub returned no associated workflow runs for `push` or `workflow_dispatch`. For commit `1682b33c680717bbb76757052fe6339a6c4489e3`, the `push` workflow-run lookup also returned no runs.

The GitHub workflow-runs endpoint for the workflow filename was not accepted by the connected GitHub read interface, and the repository deployment collection endpoint was likewise unavailable through that interface. Therefore this audit cannot establish whether a manually dispatched workflow ran at the deployment time, what input SHA it selected, or whether the Neon CLI deployed a different locally checked-out revision.

### 25.3 Interpretation correction and confidence

- Deployment #43 is confirmed as an active completed Neon Function deployment created at the recorded timestamp.
- The closest preceding commit is only a **chronological candidate**, not verified provenance.
- No exact deployment workflow run or source SHA has been correlated to #43.
- The Upstash variable-name absence in #43 metadata is a factual metadata observation. Whether that absence would have broken the source actually deployed cannot be determined without knowing that source revision and its rate-limiter implementation.
- The current checked-in source/workflow requirements must not be retroactively assumed to have been present in the December 20 deployment bundle.

**Provenance remains UNPROVEN.** This section narrows the chronology and explicitly avoids treating the closest preceding commit or current source requirements as proof of deployment behavior.

### 25.4 Next safe evidence requirements

1. Obtain a Neon-supported deployment detail/export containing the source commit or immutable bundle digest, if the platform exposes one.
2. If no provenance field exists, establish a future controlled deployment chain only after exact-SHA CI Green and explicit Development deployment approval; capture the source SHA and artifact digest in the deployment record. This is a future process recommendation, not authorization to deploy now.
3. Keep deployment #43, Function environment, secrets, database, Auth, and Production unchanged until separate approvals and verification gates are satisfied.

This section is based on read-only GitHub commit chronology and workflow-run lookups plus the already recorded Neon metadata. No deployment, configuration, secret, application source, database, Auth, or Production change was made.



## 26. Deployment provenance follow-up and safe runtime verification boundary (2026-12-24)

### 26.1 Additional Neon Function metadata inspection

A fresh read-only `get_function` lookup was performed for project `steep-hill-42532956`, Development branch `br-cool-grass-bid0kcxw`, Function slug `smhapi`.

The response again reports:
- Current and active deployment: **#43**, status `completed`.
- Runtime: `nodejs24`; memory: 2048 MiB.
- Created: `2026-12-20T15:18:18.305050Z`.
- Environment/secrets names reported: `DATABASE_URL`, `NEON_AUTH_BASE_URL`, `NEON_AUTH_JWKS_URL`.
- No source commit SHA, source archive ID, bundle digest, or immutable artifact reference is returned.

This is a repeated current metadata observation, not new evidence of source provenance. The two Upstash variable names remain absent from the returned inventory; their secret values were not requested or exposed.

### 26.2 GitHub workflow-dispatch correlation for latest exact HEAD

The latest branch HEAD at the start of this check was:
`f874dc3901b3a84d8473c8939c8c0e43ec928397`.

GitHub workflow-run lookup by exact head SHA returned:
- `workflow_dispatch`: zero runs.
- `push`: zero runs.
- `pull_request`: zero runs.

The combined commit status returned zero status entries. These empty results are **not CI Green** and do not establish that no unrelated/manual workflow run deployed #43; they establish only that the available per-commit event lookups and combined-status endpoint returned no records for this exact HEAD.

No workflow was dispatched, rerun, or triggered.

### 26.3 Safe health-route verification capability check

The Function source reviewed in earlier sections documents an unauthenticated `GET /health` route. However:
- The available Neon MCP surface exposes Function metadata and logs, but no read-only Function HTTP invocation tool.
- The connected GitHub surface exposes repository/workflow reads, not a Function request client.
- An attempt to open the exact Neon Function `/health` URL through the available web reader returned an access error; it did not return an HTTP response from the application.

Therefore no health response, HTTP status, database readiness result, or live route behavior can be claimed from this check. No authenticated route was called, and no user token or secret was requested. Do not treat the web-reader access error as evidence that the Function itself is down.

### 26.4 Provenance conclusion and next verification target

**Deployment #43 provenance remains UNPROVEN.** The supported read-only metadata available in this session does not expose a source SHA or immutable bundle digest, and the exact-HEAD workflow lookups do not correlate a deployment run. The available interfaces also do not provide a safe Function HTTP invocation path for a live health check.

The next safe target is not another repeated metadata lookup. It is to obtain a platform-supported deployment artifact/provenance record or a controlled future deployment record that captures:
1. exact Git commit SHA;
2. immutable build/bundle digest;
3. workflow run ID and selected input SHA;
4. deployment ID and target Development branch;
5. sanitized environment-variable **names/presence only**, never values.

Any future deployment still requires exact-SHA CI Green and separate explicit Development deployment approval. This recommendation is not authorization to deploy.

### 26.5 Decision and non-actions

- Keep active deployment #43 unchanged.
- Keep Function environment, secrets, database, Auth, roles, grants, RLS, schema, and Production unchanged.
- Keep PR #14 Draft/Open/Unmerged; do not rebase or merge.
- Exact HEAD status remains **NOT CI Green** when the combined status has no entries and no qualifying workflow run exists.

This section records read-only Neon metadata, GitHub workflow/status lookups, and the failed external-reader attempt only. No Function deployment or invocation, workflow dispatch, application change, secret access, database change, Auth change, Production access, or PR merge was performed.



## 27. Function-to-PostgreSQL authorization boundary architecture review (2026-12-24)

### 27.1 Exact source surface inspected

Read-only source review was performed against the current feature branch for:
- `backend/neon-function/index.mjs` — blob `23dd3d100558813243da4414927244740e9fa864`
- `backend/neon-function/authenticated-context.mjs` — blob `d8595cda1046f1294437aae11e96ae92ad84ccc9`
- `backend/neon-function/runtime-utils.mjs` — blob `4a46dd76baeb1c5028f3e6e958d5b7020a34585d`
- `backend/neon-function/http-utils.mjs` — blob `98b7995cadfc9c5139b2a4d40dac817cf766d820`
- `backend/neon-function/auth-utils.mjs` — blob `35d1506284be787b0c23f01856a77837a3e2fd44`
- `backend/neon-function/rate-limit.mjs` — blob `f702ec1728c2a5f99491c6e2a999ec1af715527e`
- `backend/neon-function/signed-context.mjs` — blob `34b7417489caefd65a58bea1d33ac39e1cff5b4d`
- `backend/neon-function/signed-context.test.mjs` — blob `29233c916c9c18168442e538ba86de222eb852f5`
- `db/migrations/0001_core_schema.sql` — blob `605122b739975ca49d91adc93bede869a88963a7`
- `db/migrations/0003_single_role_per_account.sql` — blob `fcb0267c916f3275d9c1caae400190b243fd578c`
- `db/migrations/0004_restrict_customer_role_helper.sql` — blob `6059634d8d058bd51025c8c380739fcd2179b76d`
- `db/provisioning/0001_profile_runtime_grants.sql` — blob `2a0325f4128cec9a330ac04cc5aac7edb8bcc9bb`
- Existing signed-context verifier contract, RLS context design, RLS policy matrix, runtime provisioning runbook, and least-privilege grant review.

This is a source/design audit, not a penetration test against a live Function. No Function HTTP invocation or authenticated request was performed.

### 27.2 Current Function boundary — verified facts

The current Function creates a server-side Node `pg.Pool` from `DATABASE_URL`; the browser is not given database credentials. It verifies Managed Auth JWTs with the configured JWKS, issuer, audience and EdDSA allowlist, and derives the profile subject from verified `payload.sub`.

Current routes remain limited to:
- `GET /health`
- `GET /v1/me`
- `PATCH /v1/me`

The inspected SQL uses fixed query text and parameterized values. No dynamic SQL construction from request input was found in these routes. The Function applies bounded JSON parsing, fixed CORS, per-subject rate limiting, and transaction-scoped profile SQL. The runtime identity check rejects a database connection whose `current_user` is not `smh_api_runtime`.

These controls are useful API-layer safeguards. They do not prove deployed-source parity, do not protect against a future SQL injection defect by themselves, and do not establish PostgreSQL-verifiable actor identity.

### 27.3 Critical distinction: a narrow API is not yet a database identity boundary

`inAuthenticatedTransaction` sets `request.jwt.claims` using transaction-local `set_config`. Its source comment correctly states that a SQL-capable role can set a custom GUC itself. Therefore:
- Never write RLS policies that trust `request.jwt.claims`, `app.user_id`, or another caller-writable custom setting as cryptographic identity.
- Parameterized queries reduce SQL injection risk, but they do not turn a custom GUC into a database-verifiable identity.
- A transaction-local setting prevents stale session context when correctly used on one transaction client; it does not prevent a SQL-capable caller from replacing the value during that transaction.

The current Development runtime role has no operational table grants and no RLS policies. Its narrow table access is currently the principal database-side containment boundary. Preserve that denial. Do not describe the current setup as tenant-isolated RLS.

### 27.4 SECURITY DEFINER customer-role helper — constrained but not actor-bound

Migration 0003 defines `public.ensure_customer_role(p_user_id uuid)` as SECURITY DEFINER, with a pinned `search_path`, null validation, and conflict-safe insertion. Migration 0004 revokes PUBLIC EXECUTE. The separate provisioning artifact grants EXECUTE to `smh_api_runtime`.

The Function currently passes only the subject obtained from its verified JWT. However, the SQL helper itself accepts any UUID and does not derive or verify the actor. A caller holding its EXECUTE privilege can supply a different UUID if it can invoke the function directly through its database session. This is not evidence that the current HTTP route accepts a client-supplied UUID; it is a database-interface limitation and a potential blast-radius concern if arbitrary SQL execution is obtained.

Do not expose this helper as a general role-management API. Before expanding its use, either:
1. make it depend on a database-verifiable actor context and enforce subject equality inside the protected database boundary; or
2. redesign the bootstrap path and grants so its authority is no broader than the exact approved operation, with explicit abuse-case tests.

Do not simply grant runtime INSERT/UPDATE on `user_roles` as a workaround; that would widen the role-assignment surface.

### 27.5 Architecture options evaluated

**Option A — Keep Neon Function as the sole public API; parameterized SQL; strict runtime grants.**

This matches the current product architecture and is the safest immediate containment posture. Continue authenticating every protected HTTP request, deriving identity only from the verified JWT, using fixed/parameterized SQL, enforcing business authorization in server code, and keeping operational tables denied until each route is ready.

Limit: this is not an independent database identity proof. If arbitrary SQL execution is achieved under the runtime credential, the database cannot distinguish the intended JWT subject from a forged custom GUC. This option alone does not justify RLS policies trusting that GUC.

**Option B — Narrow stored-procedure/command API with direct table privileges revoked.**

This can reduce accidental query surface and centralize atomic business invariants. It is useful only when procedures enforce authorization using a trusted database identity or a strictly constrained operation contract.

A procedure that accepts `p_user_id` or `p_shop_id` from the Function and trusts it is not an identity boundary. If the runtime role can execute arbitrary SQL, it can call an exposed procedure with substituted identifiers. SECURITY DEFINER, fixed `search_path`, and EXECUTE ACLs are necessary hardening, not proof of actor identity.

Decision: suitable as a future data-access shape, but **not sufficient by itself** for tenant isolation or SQL-injection-resistant RLS.

**Option C — Signed short-lived actor context verified inside PostgreSQL.**

The Node signer already creates a versioned HMAC-SHA-256 envelope with bounded TTL, audience, subject, and nonce. The transaction helper transports it through a transaction-local GUC. This is only a prototype: no PostgreSQL verifier, protected key store, RLS policy, or integration test exists.

The current verifier contract proposes `pgcrypto.hmac`, but ordinary PostgreSQL `bytea = bytea` comparison has no documented constant-time guarantee. Do not implement or claim a secure verifier while that issue remains unresolved. Do not write custom cryptography in SQL or expose a general-purpose HMAC/key oracle.

Decision: conceptually addresses forged-GUC identity only after an independently vetted verifier and key-custody model exist; currently **NOT IMPLEMENTABLE/NOT APPROVED** under the project's cryptographic gate.

**Option D — Neon `pg_session_jwt` as the RLS identity provider.**

Prior project review established two unresolved compatibility gates: the documented JWK mode requires connection-startup configuration incompatible with the current pooled `DATABASE_URL` path, and the actual Managed Better Auth token's integer/monotonically increasing `jti` behavior has not been verified. Do not enable Data API, switch to direct connections, or change extension/Auth settings to force this option.

Decision: **not selected** for the current Function architecture unless Neon documents and the project proves a supported pool-compatible setup and actual token compatibility.

### 27.6 Recommended target architecture and gates

Keep the existing Neon Function as the only public business API. For each future operation:
1. Authenticate the Managed Auth JWT at the Function boundary and derive the subject from verified `sub`; ignore client-supplied actor IDs and role claims for authorization.
2. Resolve current role, membership, status, and permissions from authoritative database records inside a bounded transaction. Enforce one active role per account and shop-scoped membership rules.
3. Use a narrow, reviewed repository/command layer with static SQL or narrowly defined procedures; validate every resource identifier against the authenticated actor's current authorization.
4. Keep direct runtime grants to the minimum required. Do not grant operational table access until the corresponding API and data-integrity tests pass.
5. Before enabling tenant RLS, require a database-verifiable actor context. The mechanism must resist caller-writable GUC forgery, protect key material, use a supported cryptographic verifier, and pass pool reuse and two-user adversarial tests.
6. Make each business state change atomic: authorization check, conditional state transition, inventory/financial invariants, and immutable audit/event record in one transaction. Use idempotency keys and concurrency-safe constraints where relevant.
7. Test direct SQL access, substituted UUID/shop IDs, cross-user/cross-shop IDOR, revoked membership, role changes, replay/expiry, missing context, transaction rollback, and connection-pool A→B reuse.
8. Verify exact deployed bundle provenance before any live API behavior is accepted as evidence.

### 27.7 Decision

**GO:** Continue read-only source design and preserve the current profile-only API/least-privilege containment posture.

**NO-GO:** Operational business API activation, operational table grants, tenant RLS based on custom GUCs, broad SECURITY DEFINER command interfaces, or claims of database-enforced tenant isolation.

The current narrow API plus static parameterized SQL is a useful first boundary, not the final production security architecture. A narrow stored-procedure layer may improve consistency but cannot substitute for database-verifiable actor identity. The HMAC verifier and `pg_session_jwt` alternatives remain blocked by previously documented cryptographic/runtime compatibility gates.

No application source, tests, SQL migrations, provisioning scripts, roles, grants, RLS, database data, secrets, Auth configuration, Function configuration/deployment, Production, or PR merge was changed by this section.


## Section 28 — Clean Development Environment Reproducibility and Migration/Runtime Provisioning Audit (2026-12-25)

Audited source HEAD: `27d988b5cbbe1c4bb21ba3d51507a74d8501b664`. Scope was read-only review of migrations 0001–0005, the migration runner/validator, tests, and the separate runtime provisioning artifact. No SQL was executed against Neon.

### 28.1 Source artifacts

- `db/migrations/0001_core_schema.sql` — `605122b739975ca49d91adc93bede869a88963a7`
- `db/migrations/0002_role_registration_requests.sql` — `49dc3c3e9060f491f10ec83a1ca998e95615bbfb`
- `db/migrations/0003_single_role_per_account.sql` — `fcb0267c916f3275d9c1caae400190b243fd578c`
- `db/migrations/0004_restrict_customer_role_helper.sql` — `6059634d8d058bd51025c8c380739fcd2179b76d`
- `db/migrations/0005_migration_checksums.sql` — `91eb67e75289bf1d651e78cfa537687fb26bc18b`
- `db/provisioning/0001_profile_runtime_grants.sql` — `2a0325f4128cec9a330ac04cc5aac7edb8bcc9bb`
- `scripts/run-migrations.mjs` — `bf570132185ee6a3991b158b93fa10018b4d0c37`
- `scripts/validate-migrations.mjs` — `a199e9983bafbd790d8df9a2ee86f08bd0e2878e`
- `tests/migration-runner.node.mjs` — `4764f038b667435b68fbc9e08b7034278b53a025`
- `tests/migration-validator.node.mjs` — `550c5d5387f5bbfd09421e850234640f30d62a31`
- `docs/STRICT_MIGRATION_RUNNER.md` — `00e405dcd82abcd67577c38d346d40a0f074c162`

### 28.2 Migration runner — positive controls

- Validates migration filename/sequence/history metadata and rejects migration-owned transaction-control statements.
- Uses a session advisory lock; verifies the Neon Auth `neon_auth.user` prerequisite; rejects unknown, gapped, or name-drifted history.
- Applies each pending migration in its own transaction, verifies the expected history row before commit, and rolls back the current migration on failure.
- Migration 0005 adds SHA-256 source checksums; subsequent runs reject missing/malformed or changed checksums.
- Legacy checksum adoption requires an explicit flag and is limited to a run where migration 0005 is pending and no later migration is included.
- Supports a clean database without an existing `schema_migrations` table; migration 0001 creates it.

These are source-level safeguards. They do not prove SQL execution on a fresh Neon branch, live schema equivalence, or complete runtime provisioning.

### 28.3 Migration and upgrade-path caveats

1. Migration 0001 depends on Neon Auth already exposing `neon_auth.user` and on the migration identity having schema/table/extension privileges. The repository does not provision that Auth prerequisite or the migration identity.
2. Migration 0003 takes an ACCESS EXCLUSIVE lock, rejects duplicate role rows, adds the single-role constraint, and creates the SECURITY DEFINER helper. Runner transactions protect ordinary execution; the migration is not intrinsically rerunnable after out-of-band partial DDL without its matching history row.
3. Migration 0004 revokes PUBLIC EXECUTE but deliberately does not grant the runtime role. That grant exists only in the separate provisioning artifact.
4. Checksum adoption establishes a baseline from the source files present at adoption time; it cannot prove historical source immutability before adoption.
5. Each migration commits separately. If a later migration fails, earlier migrations remain committed; inspect history/schema before resuming.
6. The validator checks naming/history metadata and obvious transaction-control statements, not SQL semantics, dependency correctness, catalog state, or successful DDL execution.

### 28.4 Critical provisioning defect — incomplete column-level ACL revocation

The provisioning artifact explicitly clears table and column ACLs for `profiles` and `user_roles`. Its catalog-driven column loop is limited to those two tables.

For `role_requests`, it executes only `REVOKE ALL PRIVILEGES ON TABLE public.role_requests FROM smh_api_runtime`. PostgreSQL table-level and column-level privileges are distinct ACL surfaces. A pre-existing column-level INSERT/UPDATE grant can therefore survive this table-level revoke. This is a concrete source-level explanation for why the checked-in provisioning script may fail to remove the live Development role_requests column privileges recorded in the earlier ACL audit. The prior live SELECT/table grant must be rechecked separately; this source audit did not re-read live ACLs.

Required correction before treating this as an idempotent reconciler:
- Revoke all column-level privileges on every `role_requests` column using the same catalog-driven approach already used for profiles/user_roles.
- Verify effective table, column, sequence, schema, database, and function privileges after execution.
- Add a PostgreSQL ACL regression test with pre-existing table-level and column-level grants. Current tests assert source substrings; they do not execute PostgreSQL ACL semantics.

### 28.5 Provisioning atomicity and completeness gaps

- The provisioning artifact has no explicit BEGIN/COMMIT wrapper and is not executed by the migration runner. If statements are committed individually and a later statement fails, earlier ACL changes may remain applied. Provide a transaction-controlled execution path.
- It assumes `smh_api_runtime` already exists and has a securely provisioned login credential. No checked-in bootstrap artifact creates that role or manages its secret lifecycle.
- It grants schema USAGE but does not explicitly revoke schema CREATE, reconcile database CONNECT/TEMP privileges, or prove absence of every inherited/default privilege path. The earlier live audit observed some of these properties on the current Development role; this script alone does not guarantee them on an arbitrary fresh/drifted target.
- No ALTER DEFAULT PRIVILEGES policy is defined. Future objects may inherit different effective ACLs depending on object owner/default ACLs.
- There are no final catalog assertions that fail unless effective privileges match an explicit allowlist.
- The artifact is Development-only and is not wired into CI or an automated clean-install pipeline.

### 28.6 Reproducibility verdict

**Migration source path:** structurally controlled with per-migration transactions, history checks, and post-v5 source checksums.

**Full clean Development environment:** NOT YET REPRODUCIBLE from checked-in artifacts alone. Neon Auth, migration identity privileges, runtime role creation/secret lifecycle, and runtime ACL provisioning remain external prerequisites. The provisioning artifact has incomplete column-level reconciliation and lacks enforced transaction/postcondition verification.

**Upgrade path:** guarded against ordinary history gaps/name drift/checksum drift and rolls back a failed current migration. Legacy checksum adoption and out-of-band partial DDL still require explicit review. No live upgrade rehearsal was performed.

### 28.7 Required next gates

1. Correct role_requests column-level ACL revocation and add a real PostgreSQL ACL regression test.
2. Make provisioning atomic and assert exact effective privileges, including schema/database/function/default ACL surfaces.
3. Document non-secret bootstrap prerequisites; keep runtime credential creation/rotation outside source control.
4. Rehearse on a disposable Development branch: Neon Auth prerequisite → migrations 0001–0005 → separately approved runtime provisioning → catalog ACL assertions → profile-only Function smoke tests.
5. Rehearse upgrade from current v1–v3 history, including explicit legacy checksum adoption, failure/rollback, rerun, and checksum-drift rejection.
6. Compare the rehearsal catalog against current Development without changing the existing branch.

### 28.8 Decision and change boundary

**GO:** Continue read-only audit and prepare a narrowly scoped correction to the Development provisioning artifact and tests.

**NO-GO:** Claiming full clean-install reproducibility, expanding operational grants, enabling RLS, applying migrations/provisioning to the existing Development branch, or using this process in Production until the gates above pass.

No migration, provisioning SQL, role, grant/revoke, RLS policy, database data, secret, Auth configuration, Function deployment, or Production resource was changed by this audit. This section is a documentation-only record.


## Section 29 — Runtime Provisioning ACL Reconciliation Correction (2026-12-25)

Audited base: Section 28 at `0d7bc8fed7ddb3e318cfd4efceb659a1d8b327fe`. Changes are limited to the Development provisioning artifact, its source-contract tests, and operator documentation.

### 29.1 Root cause and correction

Section 28 identified that `REVOKE ALL PRIVILEGES ON TABLE public.role_requests` does not independently clear column-level ACLs. The provisioning artifact has now been revised to:

- Revoke table-level privileges from `smh_api_runtime` on all existing tables in `public`.
- Iterate over all public table-like relations (ordinary/partitioned tables, views, materialized views, and foreign tables) and revoke all column-level privileges for every non-dropped column.
- Regrant only the explicit profile API column allowlist on `profiles` and `user_roles`.
- Revoke all public-schema sequence privileges.
- Revoke `CREATE` on schema `public`, while retaining required `USAGE`.
- Run the preflight, revokes, grants, and postcondition assertions inside one explicit transaction.
- Before COMMIT, assert no unexpected table-level privileges, exact expected SELECT/INSERT/UPDATE column ACLs, no REFERENCES column privileges, no database/schema CREATE, no unexpected sequence privileges, and required helper EXECUTE.

This removes the special-case role_requests revoke gap: role_requests is covered by the same all-relations table/column reconciliation as every other public relation.

### 29.2 Source and test changes

- `db/provisioning/0001_profile_runtime_grants.sql` — final blob at this audit stage: `6c3db18f921f88ebafbd729243db664b639798fb`
- `tests/migration-validator.node.mjs` — final blob: `16116b1b4cc0cd543d22ee59d76cc6366ecd8326`
- `docs/STRICT_MIGRATION_RUNNER.md` — final blob: `f3d6ceb0f585f2e34d96ae02ec7e39354dace8e7`

Node source-contract tests now check the transaction boundary, all-table revocation, all supported public relation kinds, column-level revocation, profile-only regrant allowlist, catalog privilege postconditions, and absence of the old role_requests-only revoke pattern.

### 29.3 Important limitations retained

- These tests inspect the SQL contract; they do not execute PostgreSQL ACL semantics. No PostgreSQL client/server was available in the local execution environment, and no disposable Neon branch was created for this task.
- The script does not globally revoke PUBLIC EXECUTE on every public function; doing so could affect unrelated application roles. It verifies the required helper EXECUTE but does not claim that every other function execution path is denied.
- Database-level CONNECT/TEMP/CREATE and ALTER DEFAULT PRIVILEGES remain separate review surfaces. The runbook explicitly records these limits.
- Runtime role creation and secret lifecycle remain external secure operator steps.
- The script has not been executed against the existing Development branch. The existing live ACL mismatch is therefore not yet confirmed fixed in the database.

### 29.4 Verification and decision

**Source correction:** implemented and re-fetched from GitHub after writes.

**Automated tests:** updated in source; execution result is pending exact-HEAD CI. Do not claim tests passed until a workflow run for the exact final commit is completed successfully.

**Live ACL verification:** NOT PERFORMED. No Neon DB was modified.

**GO:** retain this corrected script for disposable Development rehearsal after exact-HEAD CI and a separate explicit approval.

**NO-GO:** apply it to the existing Development branch or Production, claim live role_requests ACL remediation, expand operational grants, enable RLS, or merge PR #14 based solely on source changes.

No database, role, grant/revoke, migration, Auth setting, secret, Function deployment, Production resource, or PR merge was changed by this task.
