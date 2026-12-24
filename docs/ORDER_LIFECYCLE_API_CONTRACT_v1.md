# Order Lifecycle API Contract v1

**Status:** Proposed API contract — documentation only. No Function implementation, migration, grants, RLS, Auth, deployment, or merge changes are authorized by this document.
**Repository:** `sangfa727-sketch/Shwe-moung-Hsat`
**Branch:** `feat/neon-backend-foundation`
**Scope:** Existing Food Delivery orders only. This contract must be implemented consistently with `ADR_ORDER_IDEMPOTENCY_ATOMIC_CREATION_v1.md` and `ADR_ORDER_LIFECYCLE_STATE_MACHINE_v1.md`.

## 1. Purpose and non-goals

Define the HTTP boundary for customer order history, shop-owner processing, Admin dispatch, rider delivery, customer cancellation, and payment/collection evidence. The API is the authority for order state; clients never PATCH status or assignment fields directly.

This contract does not implement checkout, online payment-provider integration, refunds, inventory, merchandise fulfillment, or staff accounts. General marketplace products and fulfillment require a separately versioned contract.

## 2. Common conventions

- Base path: `/v1`; JSON UTF-8; bearer Neon Managed Auth JWT.
- Actor UUID and role are derived from verified JWT + server-side persisted role/resource relationships. Ignore and reject body fields such as `actorUserId`, `customerUserId`, `shopOwnerUserId`, `riderId`, `role`, `status`, `assignedRiderId`, and tenant IDs when they purport to establish authority.
- Exactly one active application role per account. No role switching, role combinations, or self-elevation.
- All IDs are canonical UUIDs. All money values are integer MMK, represented as decimal strings in JSON to avoid JavaScript integer precision loss.
- Timestamps are RFC 3339 UTC. Business-hour calculations use `Asia/Yangon`.
- Mutation commands require `Idempotency-Key: <UUID>`. The same key must be reused for retries of the same logical command. A new deliberate command requires a new key.
- Mutation responses are returned only after the database transaction commits.
- Never expose SQL, constraint names, stack traces, internal lock keys, other customers' order existence, or secrets.
- Every error body has a stable shape:
  ```json
  {
    "error": {
      "code": "ORDER_STATE_CONFLICT",
      "message": "The requested action is not available for this order.",
      "requestId": "opaque-request-id"
    }
  }
  ```
  Messages are safe for display; clients should branch on `code`, not message text.

## 3. Resource representation

Order summary:
```json
{
  "id": "uuid",
  "orderCode": "SMH-...",
  "status": "pending",
  "shop": { "id": "uuid", "name": "..." },
  "customer": { "displayName": "..." },
  "ward": { "id": "uuid", "name": "..." },
  "totalMmk": "12500",
  "paymentMethod": "cod",
  "paymentState": "unconfirmed",
  "createdAt": "2026-12-24T10:00:00Z",
  "updatedAt": "2026-12-24T10:00:00Z"
}
```

Detail adds immutable order-time snapshots, delivery address/landmark, customer note, item snapshots (`itemName`, `option`, `unitPriceMmk`, `quantity`, `lineTotalMmk`, `lineNote`), subtotal/fee/total, ETA snapshot, current assignment summary, permitted payment/collection summary, and visible event history. Do not expose private rider/customer contact fields to unrelated actors.

Event representation:
```json
{
  "id": "uuid",
  "eventType": "status_changed",
  "previousStatus": "pending",
  "newStatus": "accepted",
  "actor": { "role": "shop_owner", "displayName": "..." },
  "reason": null,
  "occurredAt": "2026-12-24T10:05:00Z"
}
```
Actor details are a safe snapshot; never reveal internal credentials or private profile fields. The legacy `unassigned` event value is historical/ambiguous and must not be emitted as an order status. New assignment history uses explicit event types.

## 4. Read endpoints

### 4.1 `GET /v1/orders`

Returns only orders visible to the authenticated actor:
- Customer: own orders only.
- Shop Owner: orders belonging to shops for which the actor has an approved, active ownership relationship.
- Rider: orders currently assigned to that rider, plus historical assigned orders only if a separately approved support policy permits it. Default v1: current and historical assignments to that rider, not all shop orders.
- Admin: all operational orders within the authorized Admin scope.

Query parameters:
- `status` optional allowlisted status filter; repeated values allowed up to 10.
- `from`, `to` optional RFC 3339 date bounds; maximum range 90 days.
- `limit` default 20, maximum 50.
- `cursor` opaque server-generated pagination cursor.

Stable ordering: `created_at DESC, id DESC`; cursor binds the authenticated actor scope and filter set. Reject malformed/expired cursor rather than silently restarting. Do not accept arbitrary SQL sort fields or user IDs.

Response:
```json
{
  "data": [{ "id": "uuid", "orderCode": "SMH-...", "status": "pending" }],
  "page": { "nextCursor": "opaque-or-null", "hasMore": false }
}
```

### 4.2 `GET /v1/orders/:orderId`

Returns the order detail only if the actor is authorized under the visibility rules above. For unauthorized or nonexistent resources, return the same `404 ORDER_NOT_FOUND` response to prevent IDOR enumeration. Event history is returned in chronological order with pagination or a bounded recent-event list; do not allow clients to request arbitrary actor scopes.

## 5. Mutation command envelope

All lifecycle mutations use:
```http
POST /v1/orders/{orderId}/{action}
Authorization: Bearer <token>
Idempotency-Key: <uuid>
Content-Type: application/json
```

Each command is authenticated, authorized, validated, serialized against the order row, checked against the current state and relationship, then committed with its audit event in one transaction. Repeated same-key/same-command requests return the original command result. Same key with different action or semantic payload returns `409 IDEMPOTENCY_CONFLICT`. Reusing a key for a different order is also a conflict.

The existing schema does not yet provide a demonstrated durable lifecycle-command idempotency ledger. Before implementation, add a separately reviewed additive command-receipt design (unique actor + key namespace, request fingerprint, order/action reference, persisted response/result) or prove an equivalent transactionally safe design. Do not claim exactly-once behavior from an in-memory lock or the order status alone.

Success response for a command:
```json
{
  "data": {
    "order": { "id": "uuid", "status": "accepted" },
    "command": { "id": "uuid", "replayed": false },
    "event": { "id": "uuid", "eventType": "status_changed" }
  }
}
```
On an exact retry, return the persisted original result with `replayed: true`; do not append a second event or repeat external side effects.

## 6. Customer commands

### `POST /v1/orders/:id/cancel`

- Actor: owning Customer only.
- Allowed state: `pending` only.
- Body: `{ "reason": "..." }`; reason optional, maximum 500 characters.
- Result: status becomes `cancelled`; append one audit event.
- If already accepted or later, return `409 ORDER_STATE_CONFLICT`. Do not permit customer cancellation after shop acceptance.

## 7. Shop Owner commands

All require the authenticated Shop Owner to own the order's shop through a persisted, approved relationship. A client-supplied shop ID is never proof of ownership.

### `POST /v1/orders/:id/accept`

- Allowed state: `pending`.
- Body: `{}`.
- Transition: `pending → accepted`.

### `POST /v1/orders/:id/reject`

- Allowed state: `pending`.
- Body: `{ "reason": "..." }`; required, 1–500 characters.
- Transition: `pending → rejected`.

### `POST /v1/orders/:id/start-preparing`

- Allowed state: `accepted`.
- Body: `{}`.
- Transition: `accepted → preparing`.

### `POST /v1/orders/:id/ready`

- Allowed state: `preparing`.
- Body: `{}`.
- Transition: `preparing → ready`.

Shop Owner cannot assign riders, change customer/order snapshots, edit totals, mark delivery, or confirm payment collection.

## 8. Admin dispatch commands

Admin access is internal-only and must be proven by a persisted Admin authorization boundary. Do not create an Admin self-registration or role-switching flow.

### `POST /v1/admin/orders/:id/assign-rider`

- Allowed state: `ready`.
- Body: `{ "riderUserId": "uuid", "reason": "..." }`; rider ID required; reason required, 1–500 characters.
- Target must be an Admin-provisioned, active Rider eligible for dispatch and service area. Verify eligibility again while holding the relevant transaction locks.
- Transition: `ready → assigned`; set current rider and append assignment + status audit events atomically.

### `POST /v1/admin/orders/:id/reassign-rider`

- Allowed state: `assigned`; not allowed after pickup.
- Body: `{ "riderUserId": "uuid", "reason": "..." }`.
- New rider must be eligible. Preserve prior assignment history; atomically change current assignment and append an explicit reassignment event. Status remains `assigned`.

### `POST /v1/admin/orders/:id/unassign-rider`

- Allowed state: `assigned`; not allowed after pickup.
- Body: `{ "reason": "..." }`; required.
- Clear current assignment, preserve history, transition `assigned → ready`, append one explicit unassignment event and status event atomically.

No generic `PATCH /orders/:id` endpoint is permitted for status or rider assignment.

## 9. Rider commands

The authenticated Rider must be the currently assigned rider at the time the order row is locked. A rider cannot self-assign, accept an unassigned order, or act on a previous assignment after reassignment.

### `POST /v1/rider/orders/:id/pick-up`

- Allowed state: `assigned`.
- Body: `{}`.
- Transition: `assigned → picked_up`.

### `POST /v1/rider/orders/:id/delivery-failed`

- Allowed state: `picked_up`.
- Body: `{ "reason": "..." }`; required, 1–500 characters.
- Transition: `picked_up → delivery_failed`.
- This is terminal for v1 pending an explicit Admin resolution policy. Do not silently put it back into dispatch.

### `POST /v1/rider/orders/:id/delivered`

- Allowed state: `picked_up`.
- Body contains no status, amount, or payment assertion. Delivery can be finalized only after the applicable payment/collection evidence has been confirmed by a separately authorized payment operation.
- Transition: `picked_up → delivered` only when payment gate passes.

## 10. Payment and COD boundary

Order `paymentMethod` is a customer selection, not proof of settlement.

- COD: delivered requires a persisted, authorized collection confirmation whose amount equals the order total in v1. A rider free-text note, photo URL, or client boolean is not sufficient evidence. Partial collection, short collection, overpayment, cash handoff, and dispute handling remain blocked pending a separately approved ledger/evidence contract.
- KBZPay/Wave: selection alone never marks paid. A future provider integration must verify signed provider callbacks, amount, currency, merchant/order reference, replay protection, and reconciliation before payment state changes.
- This v1 API contract does not define a production payment-confirmation endpoint until the evidence model, actor authority, and financial audit requirements are approved. Therefore `delivered` must fail with `422 PAYMENT_NOT_SETTLED` if no valid confirmed payment record exists.
- Never let a rider directly set `paymentState=paid` or arbitrary `collectedAmount`.

## 11. Error contract

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `INVALID_REQUEST` | Invalid JSON, path UUID, body field, reason, or idempotency key. |
| 401 | `UNAUTHENTICATED` | Missing, invalid, expired, wrong-issuer, or wrong-audience JWT. |
| 403 | `ROLE_REQUIRED` | Actor lacks the required single role or authorized relationship. |
| 404 | `ORDER_NOT_FOUND` | Order does not exist or is not visible to this actor. |
| 409 | `ORDER_STATE_CONFLICT` | Current state does not allow this command. |
| 409 | `IDEMPOTENCY_CONFLICT` | Command key reused with a different order/action/payload. |
| 409 | `RIDER_ASSIGNMENT_CONFLICT` | Rider assignment changed or actor is not the current rider. |
| 409 | `ACTION_ALREADY_APPLIED` | Legacy/non-replayable duplicate action; no second mutation is performed. |
| 422 | `REASON_REQUIRED` | Required reason is missing or invalid. |
| 422 | `PAYMENT_NOT_SETTLED` | Required verified payment/collection evidence is absent or insufficient. |
| 429 | `RATE_LIMITED` | Actor or endpoint rate limit exceeded. |
| 503 | `SERVICE_UNAVAILABLE` | Transient dependency failure; retry with the same command key. |

Use `ORDER_STATE_CONFLICT` for stale UI actions. Do not leak whether a hidden order exists. Rate limits must be actor- and endpoint-aware; Admin and Rider commands require stricter abuse monitoring.

## 12. Transaction and audit requirements

For every command:
1. Verify JWT and exact single role.
2. Resolve resource visibility/ownership from persisted relationships.
3. Validate command body and idempotency key.
4. Begin transaction; acquire command idempotency lock/receipt and lock the order row.
5. Re-check order state, current owner/assignment, rider eligibility, and payment preconditions under lock.
6. Apply only the allowlisted transition/assignment fields.
7. Append immutable audit event(s), including previous/new state, event type, actor/role snapshot, reason, timestamp, and structured assignment/payment metadata.
8. Persist the command receipt/result in the same transaction.
9. Commit, then return the stored result.

No email, push, SMS, payment-provider call, or other external side effect runs inside the DB transaction. Use a transactional outbox in a separately designed implementation so notifications are dispatched only after commit and can be retried safely. Runtime roles must not be able to rewrite/delete audit history or bypass the approved transition mechanism.

## 13. Verification matrix — required before marking endpoints complete

### Functional and role coverage
- Every allowed transition succeeds only for the specified role and relationship.
- Every unlisted transition is rejected.
- Customer A cannot list, read, cancel, or infer Customer B's orders.
- Shop Owner A cannot read or mutate Shop B orders.
- Rider A cannot access or mutate Rider B's assigned orders.
- Rider cannot self-assign; Shop Owner cannot dispatch; Customer cannot mutate status.
- Admin dispatch actions require internal Admin authorization and reason.
- One active role per account remains enforced; no role combinations or role switching.

### Idempotency, concurrency, and atomicity
- Same command key + same semantic payload returns the original response with one state transition/event.
- Same key + different order/action/payload returns 409.
- 10–20 concurrent duplicate commands create one command receipt and one transition/event.
- Customer cancel vs Shop Owner accept: exactly one wins.
- Rider pickup vs Admin reassignment: serialized; only current assigned rider can pick up.
- Concurrent Admin assignments: one valid assignment wins.
- Inject failure after order update, after event insert, and before commit; both state and events roll back.
- Simulate connection loss around commit; retry resolves to one persisted command result.
- Duplicate COD confirmation cannot record collection twice once a payment evidence contract is implemented.

### Data and privacy
- Order totals and item snapshots remain immutable after creation.
- List filters/cursors cannot cross actor scopes or leak other tenants.
- Unauthorized and nonexistent order IDs produce indistinguishable 404 responses.
- Event visibility does not expose private contact data or internal Admin notes.
- Historical `unassigned` events remain readable but are not treated as new order statuses.
- Legacy orders without lifecycle command receipts fail safely; do not fabricate historical command hashes.

### End-to-end and release gates
- Browser E2E covers Customer order history/cancel, Shop Owner accept→prepare→ready, Admin dispatch, Rider pickup→delivery/failure, and payment gate.
- API integration tests run against an isolated Neon Development branch with adversarial cross-account/shop/rider tests.
- Existing frontend order/cart flows pass regression tests.
- Exact HEAD CI is Green; full diff/security audit passes; explicit user approval is obtained before merge.
- Any schema/grant/RLS/payment change is separately reviewed, preflighted, and explicitly approved. Production DB migration is not implied by this contract.

## 14. Explicit open decisions

1. Finalize persisted Shop Owner ownership and Admin authorization models before enabling role gates.
2. Design and approve lifecycle command-receipt storage and audit-event schema additively.
3. Define rider active/online/service-area eligibility and reassignment notification policy.
4. Approve COD evidence capture and cash reconciliation; default is full confirmed collection only.
5. Define KBZPay/Wave provider verification and reconciliation; no client-side paid flag.
6. Define Admin resolution for `delivery_failed`; default is terminal, no automatic re-dispatch.
7. Define event retention, customer-visible event filtering, and operational support access.
8. Confirm list endpoint Admin scope and Rider historical visibility before implementation.

**This document defines a proposed contract only. It does not mean any lifecycle endpoint exists today.**
