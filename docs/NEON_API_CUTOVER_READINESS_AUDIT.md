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
