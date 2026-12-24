# Order Lifecycle API Implementation Readiness Audit v1

**Audit date:** 2026-12-24
**Repository:** `sangfa727-sketch/Shwe-moung-Hsat`
**Branch:** `feat/neon-backend-foundation`
**Audited HEAD:** `5fdd09bee94e82bb3f30deb5a49b618425b3480d`
**Method:** Read-only GitHub source and migration inspection. No local test execution, Neon query, DDL, grants, RLS, deployment, or application mutation was performed.
**Related contracts:** `ORDER_LIFECYCLE_API_CONTRACT_v1.md`, `ADR_ORDER_LIFECYCLE_STATE_MACHINE_v1.md`, `ADR_ORDER_IDEMPOTENCY_ATOMIC_CREATION_v1.md`, `COD_AND_SETTLEMENT_LEDGER_SCHEMA_PROPOSAL.md`.

## 1. Executive decision

**NOT READY for Order Lifecycle API implementation or operational activation.**

The API contract is a useful target, but the current backend is deliberately limited to identity/profile routes. The critical prerequisites are not yet present: trusted database actor authorization for operational writes, provisioned Shop Owner/Admin/Rider relationships, operational table privileges/RLS, durable lifecycle command receipts, append-only transition audit, and verified payment evidence.

The safe next step is a sequence of design and read-only preflight tasks. Do not add order routes or grant table access until the authorization and persistence boundaries have been separately approved and proven.

## 2. Source facts verified at audited HEAD

### 2.1 Current Function surface

Inspected `backend/neon-function/index.mjs`, `auth-utils.mjs`, `authenticated-context.mjs`, `runtime-utils.mjs`, and `index.integration.test.mjs`.

- Exposed operational routes are `GET /health`, `GET /v1/me`, and `PATCH /v1/me`.
- No `/v1/orders`, order detail, cancel, Shop Owner transition, Admin dispatch, Rider delivery, COD receipt, or payment-confirmation route exists.
- Unknown route/method combinations return 404.
- JWT verification checks signature through JWKS, issuer, audience, EdDSA, expiry, and UUID subject.
- The transaction helper forwards verified claims into a transaction-local PostgreSQL custom GUC.
- The source explicitly documents that this GUC is not cryptographic proof to PostgreSQL and can be forged by any SQL-capable role. It must not be used as a trusted RLS identity boundary against arbitrary SQL.
- Runtime startup checks the database role is exactly `smh_api_runtime`.
- Existing Function integration tests mock Auth and PostgreSQL; they cover current health/profile/CORS/rate-limit behavior, not lifecycle endpoints or real Neon database authorization.

### 2.2 Roles and provisioning

Inspected `db/migrations/0001_core_schema.sql`, `0003_single_role_per_account.sql`, `0004_restrict_customer_role_helper.sql`, and `docs/ROLE_AUTHORIZATION_INTEGRATION_AUDIT.md`.

- Persisted roles are `customer`, `shop_owner`, `rider`, and `admin`.
- Migration 0003 enforces at most one role per account using a unique constraint on `user_roles.user_id`; it does not alone prove that every account has exactly one role at every lifecycle point.
- Public Customer bootstrap exists through `ensure_customer_role(uuid)`; the function accepts an arbitrary UUID argument, so API use must remain restricted to the verified JWT subject. The helper's execution grant is restricted in migration 0004.
- Shop Owner and Rider app contexts are read-only identity checks until trusted provisioning creates the profile and exact role.
- Admin review/provisioning, Shop Owner application approval + canonical shop ownership provisioning, and Rider record/user binding are not complete end-to-end.
- The source audit says operational shop/order/rider tables remain outside runtime grants and Development RLS is not enabled.
- Therefore the contract's role names are not sufficient authority by themselves. Each endpoint needs a verified persisted relationship: owning shop, canonical rider binding/current assignment, or internal Admin authorization.

### 2.3 Order schema and audit gaps

Inspected `db/migrations/0001_core_schema.sql` and the lifecycle ADR.

- `orders` has a unique `(customer_user_id, idempotency_key)` constraint, but no lifecycle command receipt table or request fingerprint for lifecycle commands.
- `order_status_events` stores order, status, time, actor UUID, and reason only. It does not persist event type, previous status, actor-role snapshot, assignment before/after, or a durable command reference.
- The event status CHECK includes legacy `unassigned`, which is not a canonical order state. Preserve historical rows; new lifecycle events need explicit event types.
- The current order status CHECK validates allowed values, not transition legality or actor authority.
- No demonstrated DB invariant makes status update + event insert inseparable for all write paths.
- The schema has mutable `orders.rider_id` assignment, but no demonstrated complete assignment episode history or rider eligibility/capacity enforcement.
- `order_rider_notes` lacks a composite FK proving its rider is currently assigned to its parent order; keep Rider note access disabled until the integrity issue is resolved.
- The COD delivered CHECK permits a non-empty `cod_note` as an alternative to full collection. A free-text note is not payment evidence.
- `cod_collected_mmk` and `cod_note` do not constitute an immutable receipt/financial ledger. KBZPay/Wave selection also does not establish settlement.
- `settlement_marks.entity_id` is polymorphic without a typed FK; it must not be repurposed as a payment or lifecycle receipt store.

### 2.4 Operational capability gate

Inspected `lib/neon-operational-capabilities.ts`.

- `shopManagement: false`
- `riderDelivery: false`

Keep both disabled until backend APIs, persisted ownership/assignment, trusted identity, tenant authorization, and adversarial integration tests pass.

## 3. Readiness matrix

| Gate | Current finding | Decision |
|---|---|---|
| API route foundation | Lifecycle routes absent | Blocked |
| JWT cryptographic verification | Implemented for existing profile routes | Partial prerequisite only |
| Trusted DB actor context | Custom GUC carrier explicitly forgeable by SQL-capable role | Critical blocker |
| Runtime least privilege | Restricted runtime identity check exists; operational grants are closed | Safe fail-closed; do not expand |
| RLS / tenant isolation | Operational RLS not enabled/proven | Critical blocker |
| Exactly-one role | At-most-one uniqueness exists; provisioning lifecycle incomplete | Partial |
| Shop Owner authorization | Shop ownership column exists; complete approval/provisioning and API checks absent | Blocked |
| Admin dispatch authorization | Internal Admin provisioning/authorization boundary incomplete | Blocked |
| Rider authorization | Rider identity/assignment workflow and active binding not proven | Blocked |
| Lifecycle state enforcement | Proposed graph only; no operational transition function/API | Blocked |
| Audit event integrity | Existing event schema insufficient for complete immutable audit | Blocked |
| Lifecycle command idempotency | No durable command-receipt implementation | Critical blocker |
| COD/payment evidence | Current COD note bypass and no verified payment ledger | Critical blocker |
| API integration tests | Current mocked tests cover profile/health only | Blocked |
| Real Neon/browser E2E | Not evidenced by this source audit | Not verified |
| Exact-HEAD CI | Not Green at audited HEAD; status/check runs were empty at last check | Not verified |

## 4. Contract corrections / implementation clarifications

The API contract must not be treated as permission to implement every route immediately. Before coding:

1. **Command receipt persistence:** design a dedicated additive lifecycle-command receipt model. Scope must prevent key reuse across actor/action/order and store a server fingerprint + stable response/result. Legacy commands have no fabricated receipts.
2. **Actor authorization:** do not use the custom GUC as proof. Select and independently review a DB-verifiable signed context or a narrower trusted DB write boundary. Prove that runtime SQL cannot forge or bypass it.
3. **Role provisioning:** implement and verify Admin provisioning and Shop Owner/Rider relationship creation before enabling their routes. A role row alone is insufficient.
4. **Audit model:** define append-only event types and before/after data, actor/role snapshot, command receipt FK, and immutable database permissions. Preserve legacy event rows.
5. **Rider assignment episodes:** model assignment/reassignment/unassignment history and ensure current assignment is checked under row lock. Resolve the existing rider-note relationship gap before exposing notes.
6. **Payment gate:** no Rider `delivered` command can be operational until COD receipt evidence and KBZPay/Wave verification are designed, persisted, idempotent, and reconciled. A note or client boolean must never satisfy the gate.
7. **Acceptance timeout:** do not auto-reject from UI timers. Define an auditable server worker/operation and its retry/locking semantics separately.
8. **Visibility contract:** confirm Rider historical visibility, Admin scope, customer-visible event filtering, and PII retention before finalizing list/detail projections.

## 5. Recommended safe implementation sequence

### Phase A — Design only
1. Approve trusted database actor-context architecture and threat model.
2. Finalize Shop Owner/Admin/Rider provisioning and authorization relationships.
3. Design lifecycle command receipt + immutable audit event schema.
4. Finalize assignment episode and rider-note integrity model.
5. Finalize COD/provider payment evidence and acceptance timeout policies.
6. Update the API contract to reference the approved models and decisions.

### Phase B — Isolated Development implementation (separate explicit approval required)
1. Capture Development snapshot and perform read-only migration/schema/grant/RLS preflight.
2. Implement additive migrations one at a time, with rollback/recovery plan.
3. Implement the trusted DB authorization/write boundary before operational routes.
4. Implement pure transition policy and command receipt logic.
5. Add read routes, then mutation routes in role-scoped increments.
6. Keep operational capability flags false until all backend and tenant tests pass.

### Phase C — Verification and release
1. Real Neon Auth API integration tests using separate Customer, Shop Owner, Admin, and Rider identities.
2. IDOR matrix: Customer A/B, Shop A/B, Rider A/B, forged IDs, stale/revoked assignments, and hidden resource enumeration.
3. Transaction rollback, duplicate command, concurrent cancel/accept, pickup/reassignment race, and payment duplicate tests.
4. Actual browser E2E through checkout → shop processing → dispatch → Rider delivery → customer history.
5. Verify persisted totals, item snapshots, audit/event cardinality, COD/provider settlement, and privacy.
6. Exact commit CI Green, full diff/security audit, then explicit merge approval.
7. Production preflight and migration apply remain separate operations requiring separate explicit approval.

## 6. Decision

**Implementation readiness: BLOCKED.**

Continue with the next documentation-only prerequisite: **Trusted Database Actor Context and Operational Write Boundary ADR v1**. It must compare the current forgeable GUC carrier, signed-context prototype, and a restricted database-owned write function approach; specify key custody/rotation, replay prevention, pool isolation, grants, RLS compatibility, and adversarial proof tests.

No lifecycle route, schema, grant, RLS, Auth, deployment, or Production change was made by this audit.
