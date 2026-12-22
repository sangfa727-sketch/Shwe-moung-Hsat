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
