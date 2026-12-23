# Order and Assignment Transaction Design

**Status:** Documentation-only design. This reconciles the current TypeScript order/rider state machines, committed core schema, Rider authorization rules, and assignment-episode proposal. It does not authorize or perform schema changes, API activation, grants, RLS, backfills, Production changes, or merge.

## 1. Executive decisions and safety boundary

Order lifecycle and Rider assignment lifecycle are separate but coordinated state machines:

- **Order lifecycle** describes customer order and fulfillment progress.
- **Assignment episode lifecycle** describes one Rider's responsibility for one dispatch attempt.
- The order's current rider_id is a compatibility pointer, not the historical source of truth after assignment episodes exist.
- Every backend mutation must authorize the actor, lock canonical rows, validate current database state, write all related records atomically, and append immutable audit events.
- Never authorize from client-supplied user ID, rider ID, shop ID, status, timestamp, or role claim.
- Preserve current early assignment behavior (accepted/preparing) unless a separate product decision changes it.
- **Fail closed on delivery failure after pickup:** delivery_failed alone does not prove where the food is. Do not reassign, unassign, retry, or settle as complete until custody is explicitly resolved.
- Keep operational runtime grants closed until server authorization, RLS, tenant isolation, and negative tests are complete.

## 2. Existing implementation facts and gaps

### Order state machine in lib/order-logic.ts

| Action | Current source state | Result |
|---|---|---|
| Customer creates order | — | pending |
| Shop accepts | pending | accepted |
| Shop rejects | pending | rejected |
| Shop starts preparation | accepted | preparing |
| Shop marks ready | accepted or preparing | ready, or assigned if a Rider was assigned early |
| Customer cancels | pending | cancelled |
| System auto-cancels | pending after accept deadline | cancelled |

### Rider behavior in lib/rider-logic.ts

- Admin may assign an active, online Rider when order status is accepted, preparing, ready, assigned, or delivery_failed.
- Early assignment while accepted/preparing stores a Rider but leaves order status unchanged.
- Assignment on ready, assigned, or delivery_failed sets status to assigned.
- Reassignment is currently allowed before pickup; unassign is allowed while order is assignable and has a Rider.
- Pickup is allowed only from assigned; delivery only from picked_up.
- Rider may fail delivery from assigned or picked_up.
- Admin may retry/reassign or cancel a delivery_failed order.
- COD collection is stored on the order; a note is required if collected amount differs from total. Current pure logic validates finite non-negative amount but does not cap it at order total.

### Persistence and audit gaps

- orders has a UUID idempotency key unique per customer, but the core migration does not define idempotency keys for every command.
- order_status_events stores order/status/time/optional actor/reason, but no typed command, assignment episode, request idempotency key, or before/after state snapshot.
- orders.rider_id and one assigned_at hold only the current assignment.
- order_rider_notes has independent order and rider foreign keys; the database does not prove that the note's Rider was assigned to that order.
- settlement_marks.entity_id is polymorphic and has no FK to shops or riders.
- Current Rider day summary filters delivered orders by current orders.riderId; clearing/replacing that pointer can misattribute historical deliveries.
- delivery_failed permits pre-pickup and post-pickup failure, but status alone does not encode custody disposition.
- Current retry clears failure fields but does not explicitly clear previous pickedUpAt. A backend episode model must not inherit a previous episode's pickup evidence into a new Rider attempt.
- Current event history may include assigned as a future/effective state while an early-assigned order is still accepted/preparing. Backend events must distinguish assignment from actual order-status transition.

## 3. Order lifecycle contract

| Command | Actor | Preconditions | Order result | Forbidden cases |
|---|---|---|---|---|
| Place order | Authenticated Customer | Server validates shop, menu availability, price snapshots, ward, address, payment method, minimum and idempotency key | pending | Client-supplied totals/prices/owner IDs; duplicate order on retry |
| Accept | Shop Owner or Staff with order-accept permission | Order belongs to active shop membership; status pending; shop not suspended; request not expired under server-time rule | accepted | Other shop; unauthorized staff; stale transition |
| Reject | Shop Owner or Staff with order-reject permission | Same shop scope; pending; bounded reason if required | rejected | Reject after acceptance; cross-shop order |
| Start preparation | Shop Owner or Staff with preparation permission | Same shop scope; accepted | preparing | Pending, ready, assigned, or terminal order |
| Mark ready | Shop Owner or Staff with ready permission | Same shop scope; accepted or preparing | ready, or assigned if an active early assignment exists | Rider or Customer invoking shop transition |
| Customer cancel | Order-owning Customer | Verified subject matches customer_user_id; status pending | cancelled | Another customer's order; accepted or later state |
| Admin cancel failed order | Admin | delivery_failed; failure/custody disposition resolved; reason recorded; financial handling policy satisfied | cancelled | Cancel while food custody is unknown |
| Auto-expire | Trusted system job | Status pending and server time strictly past accept deadline; row still pending after lock | cancelled | Client-triggered expiry; cancel if shop accepted concurrently |
| Mark delivered | Assigned Rider | Current episode belongs to verified Rider; order picked_up; COD fields validated | delivered | Rider mismatch; not picked up; duplicate delivery |

**Time boundary:** existing local logic uses now > acceptDeadline, not >=. Backend must use one documented boundary consistently (compatibility choice: strictly greater than deadline) and database/server time, never browser time. Accept and auto-expire serialize on the same order row so only one wins.

## 4. Assignment episode lifecycle contract

An assignment episode is one dispatch attempt. Suggested states are:

- active_pre_pickup: Rider assigned; food not recorded as picked up.
- active_in_custody: Rider has recorded pickup.
- ended_reassigned: pre-pickup episode replaced by another Rider.
- ended_unassigned: pre-pickup episode released without replacement.
- ended_failed_pre_pickup: attempt failed before pickup.
- ended_failed_in_custody: Rider failed after pickup; custody disposition is still required.
- ended_delivered: this episode completed delivery.
- ended_cancelled: episode ended after authorized cancellation.

These are design labels, not proposed SQL enum literals. Preserve timestamps and terminal reason; never rewrite an ended episode.

| Command | Actor | Preconditions | Atomic assignment effects |
|---|---|---|---|
| Initial assign | Admin | Order accepted/preparing/ready under current policy; Rider active and online; no active episode | Lock order then Rider; create episode; update compatibility pointer/snapshots; append typed audit event. If order ready, status becomes assigned; if accepted/preparing, retain order status. |
| Reassign before pickup | Admin | Active pre-pickup episode; order accepted/preparing/ready/assigned; new Rider active and online | Lock order, then both Rider rows in stable ID order; close old episode; create new episode; update pointer; revoke old Rider access in same commit. |
| Unassign before pickup | Admin | Active pre-pickup episode; no pickup evidence | Close episode with reason; clear compatibility pointer/snapshots/assignedAt; assigned order returns to ready; early accepted/preparing order retains state. |
| Pickup | Assigned Rider | Active episode belongs to verified Rider; order assigned; checklist keys resolve to canonical order items | Lock order and episode; record pickup on this episode; transition order to picked_up; append order and assignment audit events atomically. |
| Fail before pickup | Assigned Rider | Active pre-pickup episode; status assigned; bounded reason | End episode as failed-before-pickup; order becomes delivery_failed; preserve attempt. Admin may resolve and reassign after confirming no food custody transfer. |
| Fail after pickup | Assigned Rider | Active in-custody episode; status picked_up; bounded reason | End attempt as failed-in-custody; record Rider custody; order becomes delivery_failed. No normal reassignment/unassign until explicit custody disposition and handover. |
| Retry after pre-pickup failure | Admin | Failure proven pre-pickup; order not cancelled/delivered; Rider eligible | Close prior episode permanently; create new episode; reset only current-attempt fields; retain prior episode and failure history. |
| Recover after post-pickup failure | Admin plus required custody actors | Custody disposition chosen and verified (return to shop, handover to another Rider, or approved alternate resolution) | Record custody transfer/return and actor/time; only then create new episode or complete cancellation. Never silently overwrite current Rider. |
| Deliver | Assigned Rider | Active in-custody episode; order picked_up; COD/payment data valid | End episode as delivered; set order delivered and delivery timestamp; preserve immutable delivery Rider attribution; store actual COD collected and note atomically. |

### One-active-episode invariant

1. At most one assignment episode per order may be active.
2. orders.rider_id must match the active episode's Rider while an active episode exists.
3. No active episode means compatibility pointer is null, except during a documented, monitored, time-bounded dual-write/backfill transition.
4. Ended episode Rider, actor, assignment time, pickup time, end time and outcome are immutable.
5. Rider can mutate only the active episode whose canonical rider row maps to verified JWT subject.
6. Rider going offline prevents new dispatch but does not erase existing assignment. Suspension/inactivation requires explicit Admin recovery/custody handling.

## 5. Actor and permission boundary

| Actor | Allowed commands | Explicitly denied |
|---|---|---|
| Customer | Place own order; read own order; cancel own pending order | Shop status transitions; Rider assignment; another customer's order; edit server-calculated prices/totals |
| Shop Owner | Read/manage orders for owned shops; accept/reject/prepare/ready subject to shop state and policy | Assign/reassign/unassign Rider; Rider pickup/delivery; edit customer/payment totals after placement |
| Shop Staff | Same shop-scoped actions only when membership has the specific permission | Global shop access; another shop; Rider dispatch; client-side permission escalation |
| Rider | Read assigned delivery projection; pickup; report failure; deliver and submit COD collection for own active episode | Shop accept/prepare/ready; customer cancellation; assignment changes; editing order items, prices, totals, customer, shop, or payment method |
| Admin | Provision/link/suspend Riders; assign/reassign/unassign under custody rules; resolve failures; authorized cancellation and settlement marking | Unlogged changes; bypassing custody evidence; public self-registration as Admin |
| System | Idempotent pending-order expiry and explicitly defined background maintenance | Impersonate Customer/Shop/Rider; cancel accepted or in-delivery order by timeout |

All list, detail, search, count, export, notification, realtime and background paths must apply the same actor/resource predicate. Frontend hiding is not authorization.

## 6. Transaction protocol and lock ordering

### Common mutation protocol

1. Authenticate; verify JWT signature, issuer, expiry and UUID subject.
2. Derive actor identity only from verified subject; resolve current role, membership, permission and resource from canonical DB state.
3. Validate request shape, bounded reason/note lengths, numeric ranges, and required command idempotency key.
4. Begin transaction.
5. Lock canonical order row using SELECT FOR UPDATE.
6. Lock related rows in globally consistent order (order first; then Rider rows sorted by UUID; then assignment episode/dependent rows). Multi-order operations lock order UUIDs in sorted order.
7. Re-read state after locks. Never rely on pre-transaction reads for authorization or transition validity.
8. Validate status, active episode, membership, Rider state, deadline and invariants.
9. Apply order, assignment, COD/custody and audit writes in the same transaction.
10. Store idempotency result and commit. Return committed canonical representation only after commit.

Use READ COMMITTED with explicit row locks and uniqueness constraints for ordinary single-order transitions, or SERIALIZABLE where a multi-row invariant cannot be protected by deterministic locks/constraints. Retry serialization failures/deadlocks only with the same idempotency key and a bounded retry policy. Isolation level is not a substitute for constraints.

### Command-specific transaction boundaries

- **Place order:** calculate totals on server; insert order, items, initial status event and idempotency record atomically.
- **Shop transition:** lock order; verify shop membership and exact permission; derive shop ID from order; transition + append event. Client shop ID is not proof of scope.
- **Assign/reassign/unassign:** lock order first; lock affected Rider rows in stable UUID order; validate active/online state and current episode; close/create episode and update compatibility pointer + audit atomically.
- **Pickup/failure/delivery:** lock order then active episode; re-check verified Rider binding and exact episode ownership; update episode + order + event + COD fields atomically.
- **Customer cancellation:** lock order; verify owner and pending status; update order + event atomically.
- **Auto-expiry:** select candidates, then lock/re-read each order; update only if still pending and database time is past deadline; append system event in same transaction.
- **Settlement mark:** derive amounts from immutable delivered episodes and actual COD records; record Admin actor and exact period/scope. Never infer Rider attribution from mutable current pointer.

### Idempotency and retry behavior

- Every mutating command has a unique idempotency key scoped to actor + command + resource (and tenant/shop where relevant).
- Persist request hash and final result/status in the same transaction as the mutation.
- Same key + same request returns original result without duplicate events or money movement.
- Same key + different request returns conflict and does not mutate.
- Concurrent identical requests serialize; exactly one performs the transition.
- A new key does not make an invalid transition valid.
- Event IDs and timestamps are server-generated; ignore client timestamps.
- Future external payment gateway calls require outbox/inbox and provider idempotency; never hold a DB transaction open during a network call.

## 7. Event ordering and audit requirements

Keep two related event streams:

1. **Order status events:** actual order status changes only. Do not append an assigned order-status event for early assignment while order remains accepted/preparing; record that as an assignment event.
2. **Assignment events:** assigned, reassigned, unassigned, pickup recorded, failed pre-pickup, failed in custody, custody returned, custody handed over, retry created, delivered, cancelled.

Each event should include immutable event ID, order ID, assignment episode ID where applicable, actor type, verified actor user ID (nullable only for system), action, from/to state, server timestamp, bounded reason, request ID, idempotency key reference, and relevant before/after version. Events are append-only; corrections are compensating events, not edits/deletes.

Ordering is determined by transaction commit sequence and per-order version/lock, not browser clock. If event append fails, state mutation rolls back.

## 8. COD, payment and settlement integrity

- COD amount actually collected is recorded once on successful delivery, tied to the delivery episode and immutable Rider.
- For KBZPay/Wave, Rider cash collection remains zero under current manual-payment model.
- If COD collected differs from order total, preserve bounded explanatory note and exact collected amount; never silently replace it with expected total.
- Current pure logic accepts any finite non-negative COD amount and requires a note when different. Whether to prohibit over-collection, permit partial collection, or require reason codes is a product/accounting decision; do not tighten without approval.
- Retry or reassignment must not duplicate COD collection or delivery count.
- Rider settlement reports attribute completed delivery and COD hand-in to the episode that actually delivered, not orders.rider_id after later changes.
- Settlement marks must not be enabled against existing polymorphic entity_id until shop-vs-Rider target integrity is enforced.
- Delivery-fee ownership, commission allocation, failed-attempt compensation and refund rules remain undecided. This design does not invent them.
- Settlement day boundaries require an explicit business timezone and immutable period definition; do not mix browser-local dates with server UTC.

## 9. Concurrency, race and failure matrix

| Race / failure | Required result |
|---|---|
| Shop accepts vs auto-expiry | Exactly one transition wins after row lock and re-check |
| Two Admins assign different Riders | One active episode only; second request sees current assignment and must explicitly reassign or conflict |
| Admin reassign vs Rider pickup | Serialized on order lock; if pickup commits first, normal reassignment is denied; if reassignment commits first, old Rider pickup is denied |
| Rider pickup vs Rider failure | One valid transition wins; no contradictory events |
| Duplicate delivery requests | One delivered transition, one COD record and one completed episode |
| Rider A reassigned to Rider B with old session/JWT | A loses access on next request because current episode is re-read |
| Rider goes offline during active delivery | Existing assignment remains visible; no new assignment; no silent release |
| Rider suspended during active delivery | Explicit recovery workflow; no automatic pointer overwrite |
| Failure after pickup | No retry/reassignment until custody disposition and handover are recorded |
| Event insert or COD write fails | Entire transaction rolls back |
| Network drops after commit | Same idempotency key returns committed result |
| Deadlock/serialization error | Bounded retry with same key; no duplicate events |
| Pooled connection reused by another actor | Transaction-local validated identity is reset; no cross-request context leakage |
| Stale UI sends old status | Server re-reads canonical state and rejects stale command with conflict |

## 10. Required invariants and verification

### Domain invariants

- Legal order transitions only; no arbitrary status patch endpoint.
- Exactly one active assignment episode per order.
- Current pointer and active episode agree.
- Rider pickup/delivery/failure requires exact active episode ownership.
- No assignment change after pickup except explicit custody handover recovery.
- picked_up_at belongs to current episode; a new episode never inherits previous episode pickup timestamp.
- Delivered order has exactly one completed delivery episode and one immutable delivery Rider attribution.
- Rejected/cancelled orders cannot have an active assignment episode.
- Customer can mutate only own pending order.
- Shop Owner/Staff can mutate only orders for their shop and only with required permission.
- Shop Staff permissions are shop-scoped and revocation is effective on next request.
- COD is recorded once; non-COD Rider cash collection is zero.
- Status and assignment audit events are append-only and transactionally consistent.

### Test suites required before operational enablement

1. Unit tests for every transition, invalid transition and early-assignment compatibility.
2. API integration tests for every actor/action/resource combination.
3. Two-shop tenant isolation and cross-shop IDOR tests for list/detail/search/count/export/realtime paths.
4. Two-Rider isolation, immediate reassignment revocation and old-session tests.
5. Concurrency tests for every race in Section 9 using separate DB connections.
6. Idempotency tests for same-key replay, same-key/different-payload conflict, concurrent duplicate request and network-timeout-after-commit.
7. Pool reuse tests proving actor context never leaks between transactions.
8. RLS CRUD/RETURNING/joins/aggregates tests with least-privilege runtime role.
9. COD partial/over/under collection tests, duplicate delivery tests and settlement parity tests.
10. Migration/backfill parity tests preserving legacy orders, notes, Rider attribution and COD history.
11. Real Neon Auth Development account tests and browser reload/login/logout E2E.
12. CI Green on exact PR head SHA, followed by full diff and security audit before merge.

## 11. Decision gates and implementation sequence

### Business decisions required

1. **Failed delivery custody:** distinguish failure before pickup, after pickup with Rider custody, returned to shop, and customer handoff failure. Define return/handover/retry/cancel path.
2. **COD variance:** confirm whether over-collection is prohibited, partial collection is allowed, and which reason codes are required.
3. **Dispatch policy:** current early assignment in accepted/preparing is preserved as compatibility behavior; confirm whether it remains production policy.
4. **Settlement policy:** delivery-fee ownership, commission, failed-attempt compensation, refund treatment and business timezone.
5. **Suspended Rider recovery:** define custody-safe process when Rider is suspended while holding an order.

### Safe implementation sequence

1. Complete and approve business decisions above.
2. Reconcile current code, Development DDL and legacy local data; take verified backups.
3. Obtain separate explicit approval for additive Development schema migration only.
4. Implement episode and typed audit persistence while retaining compatibility fields.
5. Implement transaction services and idempotency storage; keep operational grants closed.
6. Implement server authorization and RLS; validate tenant boundaries and signed transaction context independently.
7. Run full unit/API/concurrency/IDOR/real-auth/browser tests and settlement parity.
8. Review full PR diff and exact-head CI Green; obtain explicit merge approval.
9. Production migration/rollout requires separate explicit approval and recovery plan.

## 12. Explicit non-actions

No DDL, migration, index, trigger, function, grant/revoke, RLS policy, backfill, operational runtime access, API activation, Production operation, data cleanup, settlement recalculation, or PR merge was performed or authorized by this document.
