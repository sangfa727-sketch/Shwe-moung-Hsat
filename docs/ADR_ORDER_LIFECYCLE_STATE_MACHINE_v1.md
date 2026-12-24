# ADR: Order Lifecycle State Machine and Transition Enforcement v1

**Status:** Proposed design — documentation only. No API, migration, grant, RLS, Auth, database, deployment, or merge changes are authorized by this document.
**Repository:** `sangfa727-sketch/Shwe-moung-Hsat`
**Branch:** `feat/neon-backend-foundation`
**Scope:** Existing Food Delivery order lifecycle. Preserve historical orders and existing status values; future marketplace fulfillment requires a separately versioned extension.

## 1. Executive decision

Treat order status as a server-controlled state machine, not a client-editable field. Every transition must be authorized against the verified actor, current persisted state, ownership, assignment, and business preconditions. The state update and its audit event must commit atomically.

The existing `orders.status` CHECK constraint validates only that a value belongs to an allowed list. It does not enforce a valid transition graph, actor permissions, or atomic event creation. The existing `order_status_events` table records status values but does not, by itself, prove that every status update has a corresponding event.

Recommended enforcement layers:

1. **API policy layer:** verify JWT, exactly-one active role, ownership, and transition-specific business rules.
2. **Database transaction layer:** lock the order row, re-check state and authorization context, update the order, and append the audit event in one transaction.
3. **Database invariant layer:** a narrowly scoped transition function/trigger or equivalent database-owned write path prevents direct status mutation from bypassing the transition graph. Do not enable until trusted actor identity and runtime grants are proven.
4. **Audit layer:** append-only lifecycle events with actor, role, previous/new status, action type, reason, timestamps, and relevant assignment/payment evidence.
5. **Client layer:** render allowed actions returned by the server, but never treat hidden buttons or client-side role checks as authorization.

No status mutation endpoint or database write is implemented in this ADR.

## 2. Current schema facts and gaps

The current `0001_core_schema.sql` defines these order statuses:

- `pending`
- `accepted`
- `preparing`
- `ready`
- `assigned`
- `picked_up`
- `delivered`
- `delivery_failed`
- `rejected`
- `cancelled`

The `order_status_events.status` CHECK additionally permits `unassigned`, although `unassigned` is not an order status. Current event fields are `order_id`, `status`, `occurred_at`, `actor_user_id`, and `reason`.

Other relevant fields include `rider_id`, `assigned_at`, `ready_at`, `picked_up_at`, `delivered_at`, `cod_collected_mmk`, `cod_note`, and `delivery_fail_reason`.

Gaps to resolve before operational APIs are enabled:

- No demonstrated database-enforced transition graph.
- No demonstrated guarantee that an order status update and its event insert are atomic.
- Event rows do not explicitly store previous status, action type, actor role snapshot, or structured before/after assignment details.
- `unassigned` is an event value rather than a canonical order state; its meaning is ambiguous.
- Existing COD delivered check permits a non-empty `cod_note` as an alternative to full COD collection. A note is not proof of payment.
- Rider assignment fields do not alone prove the assigned rider is active, eligible, or the actor performing pickup/delivery.
- No demonstrated immutable audit policy or privileged correction workflow.
- Current API does not expose order lifecycle endpoints. Do not describe lifecycle as production-operational until the API and database gates are implemented and tested.

## 3. Canonical state graph

Recommended v1 transitions:

| Current state | Next state | Authorized actor | Preconditions |
|---|---|---|---|
| `pending` | `accepted` | Owning Shop Owner | Shop owns order; order still pending; acceptance deadline policy checked. |
| `pending` | `rejected` | Owning Shop Owner | Shop owns order; non-empty rejection reason; still pending. |
| `pending` | `cancelled` | Owning Customer | Customer owns order; still pending; cancellation reason optional/normalized. |
| `accepted` | `preparing` | Owning Shop Owner | Order belongs to actor's shop. |
| `preparing` | `ready` | Owning Shop Owner | Order belongs to actor's shop; preparation completion confirmed. |
| `ready` | `assigned` | Authorized Admin/dispatch service | Rider is active, eligible, and not assigned incompatibly; assignment is recorded atomically. |
| `assigned` | `picked_up` | Currently assigned Rider | Verified rider identity maps to this order's current rider assignment; pickup confirmation recorded. |
| `picked_up` | `delivered` | Currently assigned Rider | Delivery completion verified; payment/COD requirements satisfied. |
| `picked_up` | `delivery_failed` | Currently assigned Rider | Non-empty standardized failure reason; failure evidence recorded. |

All other transitions are rejected by default. In particular:

- Customer cannot cancel after acceptance.
- Shop Owner cannot accept/reject an order belonging to another shop.
- Rider cannot pick up or deliver an order assigned to another rider.
- A client cannot submit arbitrary `status`, `rider_id`, `actor_user_id`, timestamps, or payment-collection values.
- `delivered`, `rejected`, and `cancelled` are terminal in v1.
- `delivery_failed` is operationally terminal pending Admin resolution; do not silently reset it to `assigned`. A future retry/re-dispatch workflow must be an explicit, audited transition with its own policy.
- Admin override is not a general bypass. Any exceptional correction must use a separate privileged operation, require a reason, record before/after values, and be auditable.

### Assignment and unassignment are actions, not hidden status transitions

Rider assignment changes need their own action/event semantics:

- Assign a rider only while the order is `ready`; the transaction changes status to `assigned` and records the selected rider.
- Reassign while `assigned` only through authorized Admin/dispatch action. Keep status `assigned`, but append a distinct `rider_reassigned` event with old and new rider IDs, actor, reason, and timestamp.
- Unassign while `assigned` only through authorized Admin/dispatch action. Return the order to `ready`, clear the active rider assignment fields, and append a distinct `rider_unassigned` event with the previous rider and reason.
- Do not allow unassignment after `picked_up`; custody has transferred. Recovery requires a separately defined Admin incident workflow and must preserve the original rider/custody history.
- A rider going offline or inactive must not silently rewrite an order. Dispatch must explicitly reassign or escalate.

## 4. Actor and tenant authorization

Authorization is based on verified server identity and persisted relationships, never on request-body IDs.

### Customer

- May read only own orders.
- May cancel only own `pending` orders.
- Cannot change shop, ward, item, price, rider, payment, or status fields.
- Cannot use a second account's order UUID or idempotency key to inspect records.

### Shop Owner

- May read only orders belonging to a shop whose `owner_user_id` matches the verified actor.
- May accept, reject, start preparation, and mark ready only for that owned shop.
- Cannot assign riders, mark pickup/delivery, alter COD collection, or act as Admin.
- Must not gain access by submitting a different `shop_id` in the request.

### Rider

- May read only operational details required for currently assigned orders.
- May mark pickup or delivery failure/success only when the order's current `rider_id` maps to the verified rider account.
- Cannot self-assign, reassign, unassign, alter customer/order totals, or act on another rider's order.
- Re-check assignment inside the same locked transaction as the transition.

### Admin / dispatch

- May perform only explicitly defined dispatch and administrative operations.
- Rider assignment/reassignment/unassignment requires an active rider and auditable reason.
- Admin cannot silently rewrite history or impersonate the customer/shop/rider actor.
- Exceptional corrections must be represented as correction events with the actual Admin actor and a reason; never forge an earlier actor or timestamp.

The project policy remains exactly one active application role per account. Do not add multi-role accounts or role-switching to make lifecycle actions work.

## 5. Atomic transition transaction

Every state-changing operation must follow this transaction pattern:

1. Verify JWT cryptographically and derive actor UUID from its subject.
2. Verify exactly one active role and resolve canonical Customer/Shop Owner/Rider/Admin relationship from trusted database records.
3. Validate request shape, action allowlist, reason length, and idempotency/request key before mutation.
4. Begin transaction.
5. Select the target order by ID with a row lock (`SELECT ... FOR UPDATE`). Do not first authorize using stale client state.
6. Re-read current order status, ownership, current rider assignment, payment state, and relevant shop/rider records under appropriate locks.
7. Evaluate the transition graph and actor-specific preconditions against the locked rows.
8. Apply only the fields permitted for that action; never mass-assign the request body into the order row.
9. Append one audit event recording previous status, resulting status, action type, actual actor, role, reason, timestamp, and structured relevant details.
10. Commit once. Return the persisted order and event only after commit succeeds.
11. On any failure, roll back both state and event. A failed event insert must never leave a status change committed.
12. For retriable commands, use action idempotency so a network retry cannot create duplicate transitions or duplicate COD collection.

Use a consistent lock order for order, rider, and related rows to reduce deadlocks. Keep transactions short and do not call payment providers, messaging services, or external APIs while holding locks. External side effects should use an outbox written in the same transaction and delivered after commit.

## 6. Audit event model

Recommended additive event capabilities (exact schema to be designed in a migration ADR):

- `event_type`: e.g. `status_transition`, `rider_assigned`, `rider_reassigned`, `rider_unassigned`, `cod_collection_recorded`, `admin_correction`.
- `previous_status` and `new_status` (nullable only for explicitly non-status events where appropriate).
- `actor_user_id` and immutable `actor_role_snapshot`.
- `reason_code` and human-readable `reason`.
- `occurred_at` assigned by database/server, not client.
- Structured JSON metadata with strict allowlist and size limit (old/new rider IDs, payment reference, discrepancy data); never store access tokens or unnecessary sensitive data.
- Unique command/action idempotency key where needed to prevent duplicate event application.

Audit events should be append-only for application roles. Corrections must append a new compensating event rather than editing/deleting the original history. Retention, privacy, and privileged maintenance policies must be defined before production.

The existing `unassigned` event status should be migrated only through a compatibility-reviewed plan. Do not reinterpret old rows or remove the value until historical usage has been inspected.

## 7. COD and online payment controls

### Cash on Delivery

- Rider collection amount is server-validated integer MMK, not a client-calculated total.
- Collection must be recorded as a separate authorized action/event with amount, actor, timestamp, and reconciliation reference/note.
- For a fully paid COD delivery, cumulative confirmed collection must equal the immutable order total before the order can transition to `delivered`.
- A free-text `cod_note` must not substitute for proof that the full amount was collected.
- If partial collection, refusal, short payment, or overpayment is a real business requirement, define explicit states and reconciliation/incident rules first. Do not mark the order fully paid/delivered by merely adding a note.
- Prevent duplicate collection commands with an idempotency key and a database uniqueness/ledger rule.
- Do not let a rider change the order total or erase previously recorded collections.

The current schema's `cod_collected_mmk` and `cod_note` fields are not, by themselves, a complete immutable payment ledger. A separate payment/COD ledger design is required before claiming financial-grade collection auditability.

### KBZPay / Wave

- Selecting `kbzpay` or `wave` at checkout does not prove payment.
- Delivery status must not infer online payment from the selected method.
- Define a separate verified provider callback/reconciliation contract, signed callback validation, duplicate callback handling, and immutable payment events before enabling paid-online delivery rules.
- Do not accept client-supplied `paid=true`, transaction reference, or collected amount as authoritative evidence.

## 8. Deadlines, stale actions, and race conditions

- Acceptance deadline is evaluated against server/database time captured once per transaction.
- Define an explicit timeout worker/service before auto-rejecting or cancelling expired pending orders. A UI countdown is not an enforcement mechanism.
- If a Customer cancel and Shop Owner accept race, row locking serializes them: exactly one valid transition wins; the loser receives a stable conflict reflecting the persisted state.
- If two Shop Owner actions race, only the first permitted transition commits.
- If two riders attempt pickup/delivery, only the currently assigned rider can win; the second action fails after re-checking the locked assignment.
- Reassignment racing with pickup must serialize. If pickup commits first, reassignment is rejected; if reassignment commits first, the former rider's pickup is rejected.
- Duplicate action retries return the original action result and do not append another event.
- Deadlock/serialization failures may be retried a bounded number of times with the same action key; never retry non-idempotent external side effects inside the transaction.

## 9. Database enforcement options and rollout recommendation

Preferred implementation is a restricted database-owned transition function or trigger that enforces the graph and audit coupling, called only by the trusted API transaction. The final mechanism must align with the verified Neon identity contract and least-privilege role model.

Do not rely on a custom PostgreSQL session GUC alone as cryptographic identity. The prior audit explicitly found that a caller with arbitrary SQL capability could forge ordinary custom GUC values. Do not expose direct table UPDATE privileges to the runtime if a database function can provide a narrower operation surface.

Before selecting function/trigger mechanics, prove:

- the database can reliably identify the authenticated actor through a non-forgeable trusted context or a narrowly scoped signed context verified by database-owned logic;
- the runtime role cannot bypass the transition function with direct table writes;
- function ownership, SECURITY DEFINER search_path, grants, and execute privileges are least-privilege and reproducible on clean install;
- event insertion and state mutation are in one transaction;
- RLS and function behavior remain correct under cross-customer, cross-shop, and cross-rider adversarial tests.

Roll out additively:

1. Inventory current status values, event rows, rider assignment fields, COD values, and any inconsistent historical records in Development and Production using read-only queries.
2. Draft a migration adding audit metadata without destructive rewrites; preserve historical events.
3. Implement and test pure transition policy and API contracts.
4. Implement the trusted database enforcement path in an isolated Development branch.
5. Add least-privilege grants and tenant policies only after the trusted identity boundary is proven.
6. Run transition, race, rollback, and IDOR tests.
7. Run actual authenticated browser E2E across Customer → Shop Owner → dispatch/Rider → Customer order history.
8. Require exact-SHA CI Green, full diff/security audit, and explicit merge approval.
9. For any Production migration, run environment-specific read-only preflight and obtain separate explicit approval before apply.

No Production write, migration, grant, RLS change, deployment, or merge is part of this ADR.

## 10. Stable error contract

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `INVALID_TRANSITION_REQUEST` | Invalid action, reason, or request fields. |
| 401 | `UNAUTHENTICATED` | Missing/invalid/expired JWT. |
| 403 | `ROLE_NOT_ALLOWED` / `ORDER_OWNERSHIP_REQUIRED` | Actor lacks the role or ownership relationship. |
| 404 | `ORDER_NOT_FOUND` | Order absent or intentionally concealed to prevent IDOR disclosure. |
| 409 | `ORDER_STATE_CONFLICT` | Current state does not permit the requested action. |
| 409 | `RIDER_ASSIGNMENT_CONFLICT` | Actor is not the currently assigned rider or assignment changed. |
| 409 | `ACTION_ALREADY_APPLIED` | Duplicate command; return the original result only when the command key and semantic payload match. |
| 422 | `PAYMENT_NOT_SETTLED` | Delivery cannot be finalized under payment rules. |
| 422 | `REASON_REQUIRED` | Required rejection/failure/correction reason is absent. |
| 503 | `SERVICE_UNAVAILABLE` | Transient backend failure; retry only with the same action key. |

Do not expose SQL errors, other tenants' data, or internal authorization details.

## 11. Verification matrix

### State graph and role tests

- Every listed valid transition succeeds only for the permitted role and relationship.
- Every unlisted transition is rejected.
- Customer A cannot cancel/read Customer B's order.
- Shop Owner A cannot accept/reject/update Shop B's order.
- Rider A cannot pick up/deliver Rider B's order.
- Rider cannot self-assign; Shop Owner cannot assign riders; Customer cannot mutate status.
- Admin dispatch operations require Admin authorization and auditable reasons.
- Exactly-one-role policy remains enforced; no role switching or role combination.

### Atomicity and integrity tests

- Inject failure after order update but before event insert; assert both roll back.
- Inject failure after event insert but before commit; assert both roll back.
- Every committed status transition has exactly one matching audit event.
- Event previous status equals the actual pre-transition state.
- Event actor is derived from verified identity, never body fields.
- Historical events remain unchanged after additive migration.
- Direct runtime table updates cannot bypass the approved transition mechanism.

### Concurrency tests

- Customer cancel versus Shop Owner accept: exactly one wins.
- Duplicate Shop Owner accept/start-preparing commands: one transition/event only.
- Rider pickup versus Admin reassignment: serialized and only current assigned rider can pick up.
- Two concurrent rider assignments: one valid assignment wins.
- Duplicate delivery command: one delivered transition and one action result.
- Duplicate COD collection command: amount is recorded once.
- Deadlock/serialization retry does not duplicate events or side effects.

### Payment and operations tests

- COD delivered requires confirmed full collection; a note alone is insufficient.
- Partial/short/overpayment paths cannot silently mark full settlement.
- KBZPay/Wave selection alone never marks payment confirmed.
- Invalid or duplicate provider callbacks cannot change payment state.
- Acceptance timeout uses server time and an auditable worker action.
- Delivery failure records reason and cannot silently re-enter dispatch.
- Rider deactivation/offline does not erase assignment history.

### Regression and release tests

- Existing order display/history and frontend lifecycle tests remain correct.
- Existing order statuses and legacy event rows remain readable.
- Actual authenticated browser journey passes from order creation through delivery/failure.
- Neon integration tests run against isolated Development data.
- Exact commit CI is Green; full diff/security audit is complete; explicit merge approval is obtained.
- Production migration preflight and apply remain separate, individually approved operations.

## 12. Open decisions before implementation

1. Confirm whether Admin can reopen a `delivery_failed` order or whether it must be cancelled/recreated; default v1 is no automatic retry.
2. Define accepted evidence for COD collection and whether partial collection is ever allowed.
3. Define signed provider callback and reconciliation requirements for KBZPay/Wave.
4. Define acceptance timeout worker ownership, schedule, and event semantics.
5. Finalize trusted database actor context and restricted transition function design.
6. Define audit retention, privileged correction access, and operational incident procedure.

## 13. Future marketplace boundary

This state graph is for food delivery only. General merchandise may require shipment, pickup, split fulfillment, returns, refunds, and inventory reservation states. Do not force those flows into the food-delivery graph. Design a versioned shared fulfillment model later, preserving the current food-order state machine and historical records.
