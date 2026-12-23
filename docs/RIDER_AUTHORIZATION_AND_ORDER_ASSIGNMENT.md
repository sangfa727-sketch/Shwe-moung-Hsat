# Rider Authorization and Order Assignment — Final Design Baseline

**Status:** Design only. No DDL, grants, RLS, backfill, API activation, or Production changes.  
**Scope:** Rider identity, order assignment, delivery transitions, pickup checklist, rider notes, and privacy boundaries.  
**Inputs reviewed:** `RLS_IMPLEMENTATION_BLUEPRINT.md`, `RLS_CONTEXT_INTEGRITY_DESIGN.md`, `SHOP_MEMBERSHIP_PERMISSION_MODEL.md`, `lib/types.ts`, `lib/order-logic.ts`, and the current Neon Function routes.

## 1. Core decisions

1. Rider authority is a global operational role attached to one verified Neon Auth user through exactly one canonical `riders.user_id` mapping. It is not Shop Staff membership.
2. A role request with status pending, approved-but-not-provisioned, or rejected grants no Rider API access. Provisioning must atomically create/activate the rider record, bind its user UUID, grant the `rider` role, and append an audit event.
3. Rider identity is derived only from verified JWT subject and a current database lookup of `riders.user_id`. Never trust client `riderId`, rider name/phone snapshots, localStorage, URL, or JWT role claims as proof.
4. A Rider may read and mutate only an order whose current canonical `orders.rider_id` equals that Rider's canonical `riders.id`, with the Rider record active and linked to the authenticated user.
5. Assignment is a controlled Admin operation, not a Rider or Shop Staff action. Owner/Staff cannot assign, reassign, or unlink a Rider through shop permissions.
6. Every delivery mutation is validated against a server-owned state machine and current assignment within one transaction. RLS row visibility alone is insufficient.
7. Rider access is independent from shop membership. A user may be Customer + Rider + Shop Staff, but each request is authorized against its exact resource and action.
8. Old JWTs do not preserve assignment authority. Every request rechecks active rider binding and current order assignment.

## 2. Canonical rider identity and lifecycle

### Identity invariants

- `riders.user_id` must be non-null and unique for an authenticated Rider.
- An unlinked legacy rider row has no self-service access.
- A user UUID may map to at most one rider row; a rider row may map to at most one user.
- Name, phone, vehicle note, online status, and rider ID supplied by the browser are display/input data only, never identity proof.
- Link, unlink, replacement, suspension, and reactivation are controlled Admin workflows with append-only audit events.
- Do not auto-link using matching phone number, name, or email. These are not stable identity keys.
- If mapping is duplicated, null, inactive, or inconsistent, fail closed and raise an integrity alert.

### Lifecycle

| State | Rider self-service |
|---|---|
| Application pending | No |
| Approved but not provisioned | No |
| Active + linked | Yes, only assigned delivery work |
| Offline | No new assignments; existing assigned delivery work remains visible unless separately suspended |
| Suspended/inactive | No operational access; no new assignment |
| Unlinked | No access |

Online/offline is dispatch availability, not an authorization role. Going offline must not silently discard an active delivery. Admin may reassign only through the explicit reassignment procedure below.

## 3. Order assignment model

- The canonical assignment is `orders.rider_id` referencing the rider row. `riderName` and `riderPhone` snapshots are historical display fields only.
- Assignment is permitted only for an eligible order under the dispatch policy, an active Rider record, and a valid authenticated binding.
- Initial dispatch policy: assign only orders in `ready` state. If product operations intentionally retain early assignment while `accepted` or `preparing`, that must be a separately approved policy with matching tests; the current domain code contains a comment describing early assignment, so implementation must preserve and explicitly test that behavior rather than silently removing it.
- Assignment transaction must lock the order and rider rows, verify order state and rider availability, enforce one current rider per order, set `rider_id`, assignment timestamp and safe snapshots, append status/audit event, and commit atomically.
- Prevent a Rider from assigning an order to themselves, changing `rider_id`, or editing assignment timestamps.
- Admin reassignment is allowed only before pickup, unless a separate emergency workflow is designed. It must atomically revoke old rider access, bind the new rider, update snapshots/timestamp, and append an immutable event identifying old/new rider and reason.
- After pickup, normal reassignment is denied. Emergency recovery requires an explicit Admin override with reason, dual audit, and a controlled custody handoff; never silently overwrite assignment.
- Unassigning an order before pickup clears the canonical assignment and records an `unassigned` history event. Previous rider immediately loses current-order access. Historical note access follows the separate note-retention policy and must not expose active customer details.
- Concurrent assignments to the same order must serialize; only one succeeds. Concurrent assignments of the same rider beyond dispatch capacity must be bounded by an explicit capacity policy. Until capacity is defined, do not invent a numeric limit; enforce active/online state and atomic assignment consistency.

## 4. Delivery state machine and action authorization

The current `OrderStatus` type includes `assigned`, `picked_up`, `delivered`, and `delivery_failed`. The Rider API must use explicit allowed transitions; it must not accept an arbitrary status string.

| Current state | Rider action | Next state | Conditions |
|---|---|---|---|
| `assigned` | Confirm pickup | `picked_up` | Current assignment matches; required pickup checks pass |
| `picked_up` | Confirm delivery | `delivered` | Current assignment matches; delivery confirmation required |
| `assigned` or `picked_up` | Report delivery failure | `delivery_failed` | Current assignment matches; reason required |
| `delivery_failed` | Retry / resume | Not self-selected | Admin-controlled resolution/reassignment policy |
| Any terminal/unassigned/other shop state | Any Rider mutation | Deny | No implicit transition |

Additional rules:

- Rider cannot accept/reject/prep/mark-ready a shop order.
- Rider cannot cancel a customer order or alter payment method, item prices, order total, shop, customer, or address.
- Rider cannot mark delivered directly from `assigned`; pickup must first be recorded.
- Rider cannot change a terminal order or reopen a failed/delivered/rejected/cancelled order.
- `deliveredAt`, `pickedUpAt`, `failedAt`, `deliveryFailReason`, and status history are server-authored.
- Each transition locks and re-reads the order, checks current assignment and current status, validates required fields, updates order and appends `order_status_events` in one transaction.
- Idempotency keys should make retrying the same request safe; duplicate transition attempts must not create duplicate events or regress status.
- Admin-only recovery from `delivery_failed` must be an explicit state transition with actor/reason audit.

## 5. Pickup checklist and item integrity

The current client model has `pickedItemKeys` and item snapshots. Treat these as workflow evidence, not authority.

- Define a stable item key from canonical order-item identity; do not trust arbitrary client-provided item names, prices, quantities, or a client-supplied order ID without resolving the parent.
- Rider may mark only items belonging to the currently assigned order as checked.
- A checklist update cannot change order items, quantities, price snapshots, or customer notes.
- If partial pickup is supported later, define per-item quantity and custody semantics explicitly. Until then, checklist completion is a prerequisite for pickup confirmation, not a way to reduce quantities.
- Validate all submitted item keys against the canonical order items; reject unknown, duplicate, or foreign-order keys.
- Checklist writes and pickup transition must be serialized to prevent a race where pickup succeeds with an incomplete or stale checklist.
- Preserve audit evidence of who confirmed pickup and when.

## 6. Rider notes and order_rider_notes integrity blocker

The current database audit identified that `order_rider_notes` stores `order_id` and `rider_id` without a composite constraint proving that the rider is assigned to that order. This is a critical integrity gap.

Before enabling Rider notes:
1. Every note read/write must join through the canonical parent order and verify `orders.rider_id = note.rider_id = current_rider.id`.
2. The note must be created only for an order currently assigned to the authenticated Rider.
3. The API must ignore/reject client-supplied rider identity and derive it from the verified user mapping.
4. Reassignment/unassignment must immediately revoke active access for the old Rider.
5. Historical note retention must be explicit. Default: old Rider cannot read customer contact/address or continue adding notes after reassignment; Admin audit access is separately controlled.
6. Schema implementation must add a validated composite relationship or equivalent database-enforced invariant after existing rows are audited and reconciled. Do not add a constraint blindly.
7. Note text is bounded, plain text, escaped on output, and must not contain secrets or payment credentials. Apply request-size limits and rate limits.
8. Note create and audit event commit atomically; runtime cannot update/delete historical notes.

Until the integrity fix and tests are complete, Rider note endpoints and runtime table access remain disabled.

## 7. Data projection and privacy

Rider receives only the minimum information needed to complete the currently assigned delivery:
- Order code and delivery status.
- Customer delivery name and address/landmark while assignment is active.
- Contact phone only when required by the delivery workflow.
- Delivery instructions that are safe for the Rider.
- Shop pickup location/contact fields needed for collection.
- Order item names and quantities needed for pickup, excluding internal shop cost, margin, settlement, and unrelated customer history.

Rider must not receive:
- Other orders, unassigned orders, other Riders' queues, shop financials, settlement marks, platform settings, customer saved addresses/favourites, full customer profile, or cross-shop reports.
- Historical customer PII after delivery/reassignment beyond a separately defined retention/support policy.
- Arbitrary customer or shop records by guessing UUIDs.

All list/detail/search/count/export/notification/realtime/background paths must enforce the same assignment predicate. Do not rely on frontend filtering.

## 8. RLS and API enforcement

For every Rider endpoint:
1. Verify Neon Auth JWT signature, issuer, expiry, and UUID subject.
2. Resolve exactly one active `riders` row with `user_id = verified_sub`.
3. Resolve the target order from the database; derive its current `rider_id`.
4. Require exact equality between canonical order assignment and canonical rider row.
5. Validate action permission and state transition in the API/domain layer.
6. Execute mutation and append-only event in one transaction.
7. Enforce the equivalent row boundary in RLS using the validated signed transaction context design; raw GUC, client rider ID, or JWT role claim is not an authorization source.
8. Keep runtime operational table grants closed until API + RLS tests pass.

RLS predicates for `orders` and child records must derive through the parent order. `order_items` remain parent-order scoped. `order_status_events` are append-only and visible only through the authorized parent order. `order_rider_notes` remain denied until the integrity blocker is resolved. `riders` self-read is restricted to the row whose non-null `user_id` equals the validated subject; Admin operations use a separate audited policy.

## 9. Required test matrix

### Positive tests
- Active linked Rider reads only currently assigned order projection.
- Rider completes assigned order through legal pickup then delivery sequence.
- Rider can submit bounded note only while currently assigned, after note integrity fix.
- Admin assignment creates canonical rider binding and audit event atomically.
- Admin pre-pickup reassignment revokes old Rider and grants new Rider access atomically.
- Retry of same idempotent transition does not duplicate history or regress status.

### Negative and concurrency tests
- Pending/approved-unprovisioned role request calls Rider endpoint: 403.
- Null, duplicate, inactive, suspended, or unlinked rider mapping: deny.
- Rider changes `riderId`, `orderId`, path, query, body, or nested item key to target another Rider/order: deny.
- Rider A requests Rider B's assigned order: zero rows/404-or-403 without confirming existence.
- Rider uses old JWT after assignment revoked/reassigned: deny on next request.
- Rider changes order status to arbitrary value or skips pickup: deny.
- Rider tries to change shop/customer/payment/total/items/rider assignment: deny.
- Rider tries to read another order through child item, note, status event, aggregate, search, count, export, or notification: deny.
- Rider adds note using another Rider ID or order ID: deny.
- Concurrent Admin assignment to same order: exactly one succeeds.
- Concurrent Rider pickup and Admin reassignment: serialize; no dual custody.
- Concurrent duplicate delivery/failure requests: one legal transition and one audit event.
- Pooled DB connection reused Rider A → Rider B: B never inherits A's validated identity.
- SQL injection attempts cannot forge signed context or bypass parameterized queries.
- RLS SELECT/INSERT/UPDATE/DELETE, RETURNING, joins, aggregates and parent-child traversal all respect exact assignment.

## 10. Implementation blockers and sequence (not executed)

1. Inspect and document the actual current Development table DDL and constraints for `riders`, `orders`, `order_items`, `order_status_events`, and `order_rider_notes`; compare with Production separately without mutation.
2. Confirm delivery operational policy: early assignment during `accepted/preparing` versus ready-only dispatch; current code comments indicate early assignment exists and must not be accidentally broken.
3. Define dispatch capacity, online/offline behavior, delivery proof requirements, and failed-delivery recovery with product owner.
4. Reconcile existing rider rows and any orphan/mismatched notes before proposing constraints.
5. Design additive Development-only schema changes and obtain explicit approval before DDL.
6. Implement controlled Admin provisioning/assignment APIs and server-owned transition functions while operational runtime grants remain closed.
7. Implement RLS using signed context verifier only after independent cryptographic review and key-custody plan.
8. Add API + RLS + concurrency + IDOR + privacy tests.
9. Complete real Neon Auth and browser E2E; exact-head CI Green and full diff/security audit.
10. Production rollout requires a separate explicit approval.

## 11. Explicit non-actions

This document does not authorize or perform DDL, schema migrations, grants/revokes, RLS enablement, backfills, runtime access expansion, API activation, Production changes, or PR merge. Existing Rider, order, and user data must be preserved. No Rider account is linked based on name, phone, demo data, or localStorage.
