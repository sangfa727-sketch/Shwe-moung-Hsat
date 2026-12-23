# Neon API Cutover Readiness Audit

**Status:** Read-only implementation audit; no runtime, database, RLS, deployment, or Production changes.
**Audited commit:** `66729f50f3d4f7b15e878304b251d2b6d0fea30a`
**Branch:** `feat/neon-backend-foundation`
**Scope:** Existing Shwe Mong Hsat workflows only. This document does not authorize new product scope.

## 1. Implemented API surface

| Endpoint | Authentication | Current behavior | Readiness |
|---|---|---|---|
| `GET /health` | Public | Checks database connectivity with `SELECT 1`; returns generic health response | Foundation only |
| `GET /v1/me` | Neon Auth JWT | Bootstraps own profile/customer role; returns own profile, roles, latest role request | Implemented; real-account E2E pending |
| `PATCH /v1/me` | Neon Auth JWT | Updates own display name and phone; identity comes from verified token | Implemented; real-account E2E pending |
| `POST /v1/role-requests` | Neon Auth JWT | Allows only Shop Owner/Rider applications; persists pending request transactionally; does not grant elevated role | Implemented; reviewer/provisioning workflow absent |

All other paths return 404. No shop, menu, customer address/favourite, checkout, order lifecycle, rider, settlement, or admin business API is currently exposed.

## 2. Verified implementation safeguards

- JWT signature is checked against Neon Managed Auth JWKS; issuer and audience are pinned to the Auth origin, algorithm is restricted to EdDSA, and subject must be a UUID.
- User identity is derived from the verified token, not request JSON.
- Profile and role-request inputs have byte limits and field validation.
- Role requests accept only `shop_owner` and `rider`; a pending request does not grant either role.
- Profile bootstrap and role-request persistence use transactions.
- SQL uses parameterized values.
- CORS allowlist, `Cache-Control: no-store`, request IDs, and generic error responses are present.
- Runtime identity is checked and the documented Development runtime grants are restricted to identity/onboarding tables; operational business tables are not exposed.
- Endpoint rate limits exist. The local in-memory fallback is isolate-local and is not sufficient as the sole Production abuse-control boundary.

These are source-level findings. They do not establish successful real-browser OAuth, multi-device data persistence, or complete business workflow operation.

## 3. Cutover blockers

### A. Identity and role provisioning
- The current migrations do not reproduce the manually provisioned `smh_api_runtime` role or `ensure_customer_role(uuid)` function.
- A clean migration-only database is therefore not yet API-runnable.
- Shop Owner approval must atomically create/attach the approved shop and active owner membership; Rider approval must link the approved account to one canonical rider record. These workflows are not implemented.
- Shop Staff membership and Admin/Super Admin controlled provisioning are design-only.

### B. Authorization and tenant isolation
- No business API routes exist, and operational RLS policies are not enabled.
- The Shop Membership model is documented but not implemented.
- Rider identity must resolve from verified user identity to exactly one linked, active rider row.
- Reads, search, aggregates, exports, and mutations must all enforce the same tenant/resource authorization.
- RLS signed transaction-context design is documentation only; it must be implemented and adversarially tested before operational tables are exposed to runtime.

### C. Existing workflow persistence
- Customer saved addresses and favourites have schema tables but no API.
- Shop/menu operations and image lifecycle have no API/storage integration.
- Checkout, price/option/ward recalculation, minimum-order/open-hours checks, idempotency, and order snapshot creation have no API.
- Order status transitions, rider assignment/pickup/delivery/failure, rider notes, and status history have no API.
- COD reconciliation and settlement marks must remain unavailable until target integrity and lifecycle semantics are resolved.

### D. Verification
- CI unit/type/build success is not a substitute for real Neon Auth account tests or business API integration tests.
- Required negative tests include cross-customer, cross-shop, wrong-rider, pending/rejected application, revoked membership, invalid transition, duplicate checkout, concurrent mutation, and unauthorized admin access.
- Google OAuth browser round-trip and multi-device session/profile behavior remain unverified.

## 4. Safe implementation order

1. Make migration-only Development initialization reproducible, including least-privilege runtime identity/bootstrap prerequisites, without granting operational table access prematurely.
2. Complete the six-role authorization model using the approved design: Customer and Rider identities; per-shop Owner/Staff membership; separately controlled Admin/Super Admin provisioning.
3. Implement and test signed transaction identity context and Development RLS before operational business APIs.
4. Implement existing business read APIs and server-side resource authorization.
5. Implement existing transactional mutations in workflow order: shop/menu, customer address book, checkout, shop order lifecycle, rider lifecycle, then admin/settlement operations only after their integrity blockers are resolved.
6. Connect existing frontend flows to the APIs and verify multi-device persistence and negative authorization cases.

## 5. Explicit safety boundary

- No Production schema/auth/settings/data changes.
- No Development DDL, grants, RLS, or runtime access changes in this audit.
- No deployment or merge.
- Do not expose operational tables or endpoints until matching authorization, RLS, and integration tests pass.
- Do not introduce new app shells, roles, payment gateways, notification systems, or other scope beyond the already agreed product.

## 6. Migration source review (2026-12-22)

The committed SQL files were reviewed directly on `feat/neon-backend-foundation`:

- `0001_core_schema.sql` depends on the Neon Managed Auth relation `neon_auth."user"` before it can create `public.profiles`. A fresh application database is not independently initialized by this file; Neon Auth must already exist on the target branch.
- `public.user_roles.role` is constrained to exactly `customer`, `shop_owner`, `rider`, and `admin`. Shop Staff and Super Admin cannot be persisted through this table. Do not widen this CHECK constraint in isolation.
- `shops.owner_user_id` is a required direct owner reference today. The proposed per-shop membership model must preserve and reconcile this existing ownership field during any future additive migration; do not infer or backfill memberships from client/local state.
- `riders.user_id` is nullable and UNIQUE. Rider approval must create/link exactly one canonical rider row transactionally; the current schema constraint alone does not enforce that every active Rider role has a linked rider row.
- `0002_role_registration_requests.sql` allows only `shop_owner` and `rider` requests and enforces one pending request per user. It does not implement reviewer authorization, approval provisioning, or role activation.
- Both migration files create application objects and record versions, but neither provisions `smh_api_runtime`, the narrow `ensure_customer_role(uuid)` helper, or the corresponding least-privilege grants. The separate runbook correctly treats these as a privileged infrastructure prerequisite.
- No migration runner, clean-branch integration test, or automated rollback/forward-compatibility test was established by this source review. CI Green therefore proves the existing bundle/type/unit/frontend build checks, not clean Neon database initialization.

### Required safe migration design (not yet applied)

1. Treat Neon Managed Auth bootstrap as an explicit prerequisite and verify `neon_auth."user"` exists before application migrations run.
2. Separate privileged runtime-role/helper provisioning from ordinary application schema migrations. Derive the exact artifact from a fresh read-only Development catalog capture; never reconstruct grants from memory or copy credentials.
3. Add a disposable-branch test path that applies the committed migrations in order, then the separately reviewed provisioning artifact, then verifies the Function connects as the restricted runtime identity.
4. Verify positive and negative grants as the actual runtime role: profile/request operations allowed only at intended columns; direct `user_roles` writes and all operational-table access denied.
5. Add schema/version drift detection and a tested recovery plan before describing initialization as reproducible.
6. Keep the four-role persisted schema and current API behavior unchanged until the complete six-role authorization + shop-membership design, migration/backfill, API guards, and RLS policies are reviewed together.

This is a source-level migration audit only. No migration, provisioning script, DDL, grant, RLS policy, branch, database, Function deployment, or Production setting was changed.

## 7. Live Development runtime privilege recheck (2026-12-22)

A fresh read-only catalog inspection was performed against project `steep-hill-42532956`, Development branch `br-cool-grass-bid0kcxw`, database `shwe_mong_hsat`. No SQL writes were issued.

- `smh_api_runtime` exists and remains non-superuser, non-CREATEROLE, non-CREATEDB, non-replication, and non-BYPASSRLS; LOGIN is enabled and INHERIT is true.
- `shwe_mong_hsat_app` remains a privileged migration/owner identity (CREATEROLE, CREATEDB, REPLICATION, BYPASSRLS). It must never be used as the Function's runtime identity.
- Effective privilege checks for the runtime role show SELECT only on `profiles`, `role_requests`, and `user_roles`; no effective SELECT/INSERT/UPDATE/DELETE on the other 15 application tables inspected, including shops, menus, orders, riders, addresses, and settlements.
- Column-level INSERT/UPDATE rights on `profiles` and `role_requests` remain limited to the columns needed by the current profile and pending-request upsert paths. No table-level INSERT/UPDATE/DELETE was found for the runtime role.
- Runtime has USAGE but not CREATE on `public`; it has neither USAGE nor CREATE on `neon_auth`.
- `ensure_customer_role(uuid)` remains owned by `shwe_mong_hsat_app`, SECURITY DEFINER, fixed `search_path = pg_catalog, public`; runtime EXECUTE is present and PUBLIC EXECUTE is absent.
- The only role-membership edge involving `smh_api_runtime` found was `shwe_mong_hsat_app` as member of `smh_api_runtime`, with ADMIN OPTION true and INHERIT/SET options false. No membership grants the privileged owner role to the runtime role. Preserve and re-review this edge in any provisioning artifact; do not assume role membership is absent.
- No custom default-privilege entry grants future application tables to `smh_api_runtime`. Existing default ACL entries observed were for `cloud_admin` sequences/tables and `neon_auth` tables, not the runtime role.

### Interpretation

The current live Development catalog is consistent with the intended narrow runtime boundary for the existing API endpoints. This does not establish that the grants are reproducible from a clean branch, that RLS is configured, or that the Function is currently deployed with this identity. The read-only check did not execute negative SQL probes as the runtime role and did not change any grants or role membership. Repeat the catalog capture immediately before any approved provisioning/deployment and derive the version-controlled artifact from that fresh capture.

## 8. Development deployment gate source audit (2026-12-22)

Reviewed `.github/workflows/deploy-neon-development.yml` and the current Function entrypoint at commit `4694ec8525a6e10ce95272483dfa1e7eab18233d`. This was a source-only review; no workflow was dispatched and no deployment occurred.

- The deployment workflow listens for completed CI runs associated with the `main` branch and has a second condition requiring the originating event to be a successful `push`. PR CI runs do not satisfy that event condition.
- It checks out `workflow_run.head_sha`, rather than the mutable branch name, so the deployed source is pinned to the commit that triggered the successful main-branch CI run.
- The deployment step requires `NEON_API_KEY` and targets only the recorded Development project/branch and Function slug. No Production branch identifier appears in this workflow.
- Post-deploy smoke checks require database-connected health, unauthenticated `/v1/me` = 401, malformed JWT = 401, and disallowed-origin preflight = 403.
- The Function source checks `current_user` against `smh_api_runtime` before application routes, and fails closed with 503 if the check fails. This guard is present in the PR source, but the currently deployed Function has not been verified to contain it.

### Operational implications and remaining checks

- A successful merge/push to `main` can automatically trigger a Development deployment after CI passes; merge approval therefore also needs to explicitly include permission for this automatic Development deployment.
- The workflow has no separate manual approval/environment-protection gate in its source. Do not merge or push to `main` until the user explicitly approves both actions.
- The current smoke suite does not prove authenticated Neon JWT success, profile bootstrap, role-request behavior, correct runtime identity in the deployed Function, or multi-role/browser E2E. These require a safe test account and a separately approved Development release.
- Before any approved release, confirm the current main SHA, CI run SHA, deployed Function revision, runtime DB identity, and smoke-test output all match. A successful workflow run alone is not evidence of full application readiness.

No workflow, Function, database, branch, grant, RLS policy, or deployment setting was changed by this review.

## 9. Legacy Supabase fallback and operational data boundary audit (2026-12-22)

Reviewed the current PR HEAD source for `components/App.tsx`, `lib/neon-auth.ts`, `lib/supabase.ts`, `lib/supabase-config.ts`, `lib/store.ts`, `package.json`, and the existing Supabase tests.

- Neon Auth is the active identity path when both public Neon Auth/API URLs are configured. The app explicitly avoids using a Neon Auth identity as a Supabase data-layer identity.
- A dormant legacy Supabase data path remains in the source: `components/App.tsx` still calls `getSupabase()` and enables `connected` when Neon Auth is not configured and valid Supabase URL/key environment values are present. The Supabase client implementation and `@supabase/supabase-js` dependency also remain in the repository.
- The committed Supabase URL/key constants are blank, and no evidence in this source review shows that the current GitHub Pages build is configured with Supabase credentials. Therefore this is a latent configuration path, not evidence of an active Supabase connection.
- In Neon Auth mode, the app's operational `AppState` remains device-local in `localStorage`; the current Neon API only handles identity/profile and role requests. The app source itself documents that this is not cross-device, multi-tenant, or authoritative server persistence.
- The old Supabase adapter and its tests still describe a Supabase-backed operational data layer. Keeping this path creates configuration drift and a risk that a future environment-variable mistake could activate an unintended backend, contrary to the agreed Neon-only architecture.

### Required disposition before production

1. Keep Supabase environment variables absent from GitHub Pages and all deployment environments. Never add Supabase credentials to this repository or its Actions secrets for this project.
2. Before enabling operational workflows, remove or hard-disable the legacy Supabase connection path and update/remove its obsolete setup guidance and tests as part of a reviewed code change. Do not simply delete the dependency while `lib/supabase.ts` still imports it.
3. Do not describe current shop/menu/order/rider workflows as Neon-persisted: in Neon mode they remain local-device state until the corresponding Neon APIs, tenant authorization, RLS, and frontend repository integration are implemented.
4. Preserve existing local data during any later repository cutover; do not clear localStorage or infer server ownership from local/demo markers.

This was a source/configuration audit only. No Supabase or Neon credentials were read, added, or changed; no database, Function, deployment, or Production configuration was modified.

## 10. Legacy Supabase activation hard-disable (2026-12-22)

A minimal safety change was committed after the Section 9 source audit:

- `lib/supabase-config.ts` no longer reads Supabase environment variables and `isSupabaseConfigured()` now always returns false. Stale or accidentally injected Supabase URL/key values therefore cannot activate the legacy connected data path through the existing configuration gate.
- `lib/__tests__/supabase.test.ts` now asserts that even syntactically valid legacy credentials remain disabled.
- `docs/SUPABASE_SETUP.md` is explicitly marked retired and warns not to follow the old setup instructions or add Supabase credentials to source, Actions secrets, Pages build variables, or deployment environments.
- The existing Supabase adapter modules and package dependency are intentionally retained for now because App imports and legacy tests still reference them. Removing them in this same change would create avoidable regression risk. They are not an approved backend path.

### Verification boundary

This change hard-disables the Supabase configuration gate; it does not migrate local business data to Neon, implement operational Neon APIs, or make shop/order/rider workflows cross-device. The legacy adapter cleanup remains pending a dedicated dependency/import/test audit. CI must pass on the exact resulting PR HEAD before this change is considered verified. No credentials, database, Function, branch, deployment, or Production configuration were changed.


## 11. Post-hard-disable legacy adapter dependency audit (2026-12-22)

Rechecked the current PR branch after Section 10 and confirmed the activation hard-disable is present. This follow-up distinguishes the disabled runtime path from the still-compiled legacy adapter.

### Confirmed source references

- `components/App.tsx` still imports `isSupabaseConfigured` and the legacy adapter exports `fetchProfile`, `fetchRemoteSlice`, `getSupabase`, `mergeRemoteSlice`, `syncStateDiff`, `visibleTabs`, and the `Profile` type.
- The same component still contains the old Supabase session, fetch, realtime, and state-diff synchronization branches. These are guarded by `connected`.
- `connected` is now gated by `isSupabaseConfigured()`; the current implementation unconditionally returns false. The legacy Supabase connected path therefore cannot be activated through this gate, including when stale credentials are supplied.
- `lib/supabase.ts` still imports `createClient` and `SupabaseClient` from `@supabase/supabase-js`, and the root `package.json` still declares that package.
- `lib/__tests__/supabase.test.ts` imports and tests both the pure mapping/transition helpers and the legacy adapter synchronization functions. It is not merely a configuration test.

### Disposition

Do not remove `@supabase/supabase-js` or delete `lib/supabase.ts` as an isolated cleanup. The adapter currently mixes pure domain transformations, role-tab presentation logic, Supabase client construction, remote reads, Storage upload, and write synchronization in one module. `App.tsx` also retains compile-time references to the old adapter API. Removing the package or file without first extracting and retesting the pure logic would break typechecking/builds or discard regression coverage.

A safe future cleanup must be staged:
1. Extract backend-neutral types, row mapping, status-transition, and other genuinely reusable pure functions into a backend-neutral module, without changing behavior.
2. Move or retire Supabase-only client, remote fetch, Storage, and synchronization code only after all runtime and test imports are accounted for.
3. Remove the old `App.tsx` connected-mode branches and legacy imports in a separately reviewed change, preserving Neon Auth and local demo behavior.
4. Replace obsolete adapter tests with focused tests for retained pure logic and explicit assertions that the retired backend cannot activate.
5. Remove the package only after a repository-wide import/typecheck/build/test audit proves no remaining dependency.

This is a source-level import/dependency audit. No code behavior, package manifest, lockfile, database, Function, credentials, deployment, or Production configuration was changed. PR #14 remains Draft/Open/Unmerged; no merge is authorized by this audit.
