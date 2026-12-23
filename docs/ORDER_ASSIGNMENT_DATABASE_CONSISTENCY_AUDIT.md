# Order / Assignment / Database Consistency Audit

**Status:** Read-only source and migration audit; documentation only. Reviewed on branch feat/neon-backend-foundation. No application code, database, permissions, RLS, or Production state was changed.

## 1. Executive result

**Result: NOT READY for operational API or schema migration.** The current TypeScript workflow, the committed core SQL schema, and the proposed assignment-episode/transaction design do not yet share a fully consistent domain model.

The largest blockers are:
1. `delivery_failed` combines pre-pickup and post-pickup failure. Existing logic still permits reassignment/unassign after either case.
2. Assignment history and food custody are not represented as separate facts. Ending a dispatch episode does not mean the food has left the failed Rider's custody.
3. Current order status/history semantics intentionally record an early assignment as an `assigned` history item even while the current order status remains `accepted` or `preparing`. The proposed normalized order-event contract says assignment events must be separate.
4. SQL has no assignment episode, custody/handover record, COD receipt ledger, or command-level idempotency record.
5. Current settlement logic attributes delivered work through mutable `orders.rider_id`, not an immutable delivery episode.
6. The SQL constraints do not enforce several cross-field invariants described by the design.

Operational order/rider endpoints must remain disabled until these conflicts are resolved and tested.

## 2. Source-of-truth comparison

| Concern | Current TypeScript | Current core SQL | Target design | Audit result |
|---|---|---|---|---|
| Order status | OrderStatus union | CHECK allowlist | Explicit order state machine | Mostly aligned; event semantics differ |
| Early assignment | Stores Rider while status remains accepted/preparing; appends assigned history item | rider_id/assigned_at plus status event can store assigned event | Assignment event separate from order transition | Compatibility mismatch |
| Assignment history | Current Rider fields only | Current Rider columns only | Immutable assignment episodes | Missing persistence |
| Reassignment | Allowed while status is assignable, including delivery_failed | No assignment relation constraint | Close old episode/create new episode atomically | Unsafe for ambiguous failure |
| Pickup | Sets order picked_up and pickedUpAt | Single picked_up_at on order | Pickup timestamp belongs to episode | No episode linkage |
| Delivery failure | One status from assigned or picked_up | One delivery_failed status/reason/time | Pre-pickup and in-custody outcomes distinct | Critical ambiguity |
| Unassign | Clears Rider pointer/snapshots and assignedAt; can run from delivery_failed | Nullable rider_id; no custody constraint | Pre-pickup release only; custody handover explicit | Unsafe after post-pickup failure |
| COD | Amount and note stored on Order | cod_collected_mmk and cod_note | Immutable collection linked to delivery episode | No receipt/episode link |
| Rider settlement | Uses current riderId on delivered order | Current rider_id remains on order | Immutable delivery episode attribution | Historical attribution risk |
| Notes | Embedded timestamp/text array in local Order | order_id + rider_id only | Note tied to assignment episode | No proven assignment relationship |
| Audit | In-memory history entries | order_status_events: status/time/optional actor/reason | Typed append-only order and assignment events | Insufficient structure |
| Idempotency | Order creation key only in SQL | unique(customer_user_id,idempotency_key) | Every mutation idempotent | Command ledger missing |
| Settlement mark | Shop/Rider summary marker | entity_kind + untyped entity_id | Typed, validated settlement scope | Polymorphic FK gap |

## 3. Critical behavioral findings

### C1 — Failed delivery can release a Rider despite prior pickup

In `lib/rider-logic.ts`:
- `failDelivery` accepts both `assigned` and `picked_up`, then writes the same `delivery_failed` status.
- `canAssignRider` includes `delivery_failed`.
- `assignRider` can therefore replace the Rider after a post-pickup failure.
- `unassignRider` can also run on `delivery_failed`, clears Rider identity and assignment time, but does not clear `pickedUpAt`.
- `adminCancelFailed` changes status to cancelled without resolving or recording custody.

**Impact:** the system can lose the current custodian identity while the food may still be with that Rider. A subsequent Rider can be assigned without a recorded handover. A cancelled order can retain a pickup timestamp and Rider pointer without an explicit custody outcome.

**Target:** distinguish failure phase and current custody holder. A post-pickup failed delivery must not use the ordinary pre-pickup reassign/unassign path. No cancellation/settlement until custody disposition is recorded.

### C2 — Assignment episode and custody are not the same lifecycle

The prior assignment-history proposal treats an episode as one dispatch attempt and includes failed-in-custody as an ended episode. However, the transaction design's one-active-episode invariant equates the active episode's Rider with `orders.rider_id`.

That is insufficient after failure while food remains in Rider custody: dispatch may have failed, but the Rider can remain the custodian.

**Required model correction:**
- Assignment episode answers: who was assigned to perform this delivery attempt?
- Custody record answers: who physically holds the order/food now, and from whom/when it was transferred?
- A failed episode can be closed while a separate open custody record still names the current custodian.
- Reassignment after pickup requires a recorded custody handover/return before the next episode becomes operational.
- Never infer custody from the order status or current assignment pointer alone.

This is a design requirement, not a schema prescription or authorization to create tables.

### C3 — Early assignment history is semantically mixed

Current `OrderStatusEvent` comments explicitly allow `assigned` to be a history item even when the current order status remains `accepted` or `preparing`, because assignment is anticipated to become effective once ready. The transaction design instead says order-status events represent actual order status changes only.

**Required migration interpretation:** preserve legacy history as legacy events; do not rewrite or silently discard it. New normalized records should distinguish `assignment_created` from an actual order transition to `assigned`. Define a deterministic read-model projection so old and new timelines remain understandable.

### C4 — Rider summaries and settlement use mutable current Rider pointer

`riderDaySummary`, `riderStats`, `riderEarningsByDay`, and `settlementForDay` filter delivered orders using `orders.riderId`. If an order's Rider pointer is overwritten or cleared, historical delivered work can disappear or be attributed incorrectly.

**Target:** delivered Rider attribution must be immutable and derived from the assignment episode that completed delivery. During migration, compare legacy delivered order Rider snapshots/pointers with new episode attribution and quarantine ambiguous records rather than guessing.

### C5 — COD is attached to order, not a collection event

Current logic permits any finite non-negative COD amount, rounds it, and requires a note when different from order total. SQL only enforces non-negative amount, non-COD amount zero, and a note when delivered COD differs from total. There is no unique collection receipt or assignment-episode reference.

**Impact:** duplicate or corrected collection submissions cannot be distinguished cleanly as separate audited events; a new Rider episode has no direct proof of who collected the cash.

**Target:** one idempotent COD collection result per completed delivery, attributed to the completing episode and actor. Preserve variance and correction history. Do not decide over-collection/partial-collection policy without business approval.

## 4. Database constraint and persistence gaps

Current `db/migrations/0001_core_schema.sql` defines:

- `orders`: current rider_id, rider snapshots, assigned_at, ready_at, picked_up_at, delivered_at, COD amount/note and failure reason/time.
- `order_status_events`: order_id, status, occurred_at, optional actor_user_id, reason.
- `order_rider_notes`: order_id and rider_id independent foreign keys; no composite relation to a particular assignment.
- `settlement_marks`: entity_kind + entity_id without a typed foreign key.

Missing database-level enforcement includes:
1. No assignment episode table or unique active episode per order.
2. No custody state, custodian, return or handover record.
3. No assignment_episode_id on Rider notes or assignment-related events.
4. No command idempotency ledger for accept/reject/prepare/ready/assign/reassign/unassign/pickup/fail/deliver/COD/cancel/settlement.
5. No constraint that assigned/picked_up status requires a Rider pointer.
6. No constraint that rejected/cancelled/delivered orders have no active assignment.
7. No constraint that picked_up_at belongs to the current assignment attempt.
8. No constraint that delivered_at is present only for delivered state, or that delivered state has a delivery timestamp.
9. No explicit consistency constraint for failure reason/time with delivery_failed.
10. No append-only protection for order_status_events at the database permission/trigger layer.
11. No integrity constraint tying an order_rider_notes.rider_id to the Rider assigned to that order.
12. No typed FK for settlement_marks target.

The absence of these constraints is not a reason to add them immediately. First settle the corrected domain model, migration/backfill strategy, compatibility rules and required approvals.

## 5. Additional transaction-design corrections required

Before treating ORDER_AND_ASSIGNMENT_TRANSACTION_DESIGN.md as implementation-ready, amend its contract to clarify:

- **Failure phases:** distinguish failure before pickup, failure after pickup while Rider holds food, food returned to shop, handover to another Rider, and customer handoff failure.
- **Custody invariant:** at most one current custodian per order; custody can remain open after an assignment episode ends.
- **Active assignment invariant:** at most one active dispatch episode. Do not require an active dispatch episode to be identical to current food custodian in every failure/recovery state.
- **Cancellation:** failed order cannot be cancelled merely because status is delivery_failed; custody, financial/refund and customer communication preconditions must be satisfied.
- **Reassignment:** normal reassignment allowed only before pickup or after verified custody handover/return.
- **Pickup evidence:** episode-scoped pickup timestamp and checklist; a new episode cannot inherit old pickup evidence.
- **Event model:** legacy assigned history item is not necessarily an actual status transition; new assignment events must be distinct.
- **COD:** exactly-once completion record tied to the delivery episode; variance policy remains a business decision.
- **Settlement:** derive Rider delivery and COD attribution from immutable completed episode/receipt, not current orders.rider_id.
- **Rider notes:** legacy notes without provable assignment association remain legacy/unattributed; do not invent an episode link.

## 6. Required test cases

1. Fail from assigned before pickup → release/reassign permitted only after recording pre-pickup outcome.
2. Fail from picked_up → old Rider remains recorded as custodian; ordinary unassign/reassign denied.
3. Post-pickup failure → explicit return-to-shop or Rider-to-Rider handover; custody changes atomically and auditably.
4. Cancel failed order while custody unresolved → denied.
5. Reassign races with pickup → exactly one wins under order lock.
6. Reassign after handover → old Rider loses access; new Rider sees the order only after committed handover/new episode.
7. New episode pickup timestamp starts empty; prior episode timestamp remains immutable.
8. Duplicate COD submit/retry → one receipt/result; same idempotency key returns original result.
9. Delivered order's Rider summary remains attributed correctly after pointer changes or legacy migration.
10. Legacy assigned history item while accepted/preparing remains readable without being misreported as actual order status.
11. Rider note from unrelated Rider/order combination → denied.
12. Event/COD/custody write failure → entire command rolls back.
13. Two concurrent Admin assignments → at most one active episode and one canonical current assignment.
14. Tenant isolation and old-session Rider access revocation after reassignment.

## 7. Recommended next sequence

1. Correct the assignment design to separate dispatch episode from custody lifecycle.
2. Confirm business handling for post-pickup failure, return, handover, cancellation/refund and COD variance.
3. Write a canonical transition matrix and event dictionary, including legacy compatibility semantics.
4. Only then prepare a Development-only additive schema proposal with exact constraints and backfill classification.
5. Obtain fresh explicit approval before any DDL/migration.
6. Implement server transaction services, authorization, RLS and tests in a separate reviewed stage.
7. Keep Production untouched until separate approval and verified recovery plan.

## 8. Explicit non-actions

This audit did not modify source code or database state. No DDL, migration, grants, RLS, backfill, operational API activation, Production operation, settlement recalculation, or PR merge was performed.
