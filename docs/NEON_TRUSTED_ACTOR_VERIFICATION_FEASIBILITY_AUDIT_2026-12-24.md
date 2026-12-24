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
