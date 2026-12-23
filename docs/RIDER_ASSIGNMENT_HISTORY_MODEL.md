# Rider Assignment History Model

**Status:** Design-only proposal. It preserves the currently implemented workflow as the compatibility baseline. No schema, API, RLS, grants, backfill, or Production changes were made.

## 1. Existing behavior audited

Source: lib/rider-logic.ts and lib/types.ts, plus the prior Development schema audit.

- Admin assigns an active, online Rider while an order is accepted, preparing, or ready.
- Early assignment during accepted/preparing leaves the effective order status unchanged; when the shop marks it ready, effective status becomes assigned.
- Reassignment is allowed while the order is assigned and before pickup.
- Unassign is allowed before pickup and clears riderId, Rider snapshots and assignedAt. Assigned or delivery_failed returns to ready; early accepted/preparing assignment retains its prior status.
- Rider can pick up only from assigned; delivery requires picked_up.
- Rider can fail delivery from assigned or picked_up. Admin may reassign/retry or cancel a delivery_failed order.
- Order stores only current Rider fields and one assignedAt; there is no first-class assignment episode ID/history.
- Order history may store a Rider name in the assigned event reason, but does not reliably preserve immutable Rider IDs, assignment actor IDs, release reason, or episode boundaries.
- Rider contact notes are embedded on the order as timestamp/text entries, not linked to a specific assignment episode.
- Settlement summaries attribute delivered work using current order riderId. Clearing or overwriting it later can corrupt historical Rider attribution.

### Compatibility ambiguity

The current implementation permits delivery_failed → reassign/retry and delivery_failed → unassign. But delivery_failed can result before or after pickup. The status alone does not reveal whether food remains at the shop or is in Rider custody. Do not silently treat these cases as identical. Preserve current UI/business behavior until a product decision is made; backend must fail closed for ambiguous custody transitions.

## 2. Recommended data model

Use an immutable assignment episode per assignment, rather than storing only the latest Rider on orders.

### Proposed order_rider_assignments

| Field | Purpose |
|---|---|
| id UUID PK | Stable assignment episode ID |
| order_id UUID FK | Parent order |
| rider_id UUID FK | Canonical Rider row |
| assigned_by_user_id UUID FK | Verified Admin actor |
| assigned_at timestamptz | Assignment time |
| ended_at timestamptz nullable | Episode end time |
| end_reason | reassigned, unassigned, delivery_failed, delivered, admin_cancelled |
| pickup_at timestamptz nullable | Pickup in this episode |
| delivery_outcome | delivered, failed, transferred, cancelled |
| created_at timestamptz | Immutable creation timestamp |

Rules:
- Each episode has exactly one order and one Rider.
- An order can have many historical episodes but at most one active episode.
- Enforce one active assignment per order with a partial unique index or equivalent transaction-safe constraint.
- Assignment creation locks the order row and validates order state and Rider active/online status in the same transaction.
- Reassignment closes the previous episode and creates the next atomically.
- Never overwrite or delete an ended episode to represent reassignment.
- orders.rider_id may remain as a compatibility/current-assignment pointer during staged migration, updated atomically with the episode. It must not be the sole source for historical reporting.

### Proposed order_rider_notes relationship

Add required assignment_id FK to order_rider_assignments. Guarantee the assignment belongs to the same order, preferably with composite FK (assignment_id, order_id) to a unique parent key (id, order_id).

Note writer must be authenticated as the Rider attached to that episode, or as an explicitly authorized Admin. A Rider must not write to another Rider episode by substituting order or assignment IDs.

Keep legacy notes during migration. Do not silently assign old notes to the current Rider if the historical author cannot be proven. Quarantine ambiguous legacy notes for review.

### Assignment audit events

Keep order_status_events for order lifecycle transitions. Assignment episodes are authoritative for Rider assignment lifecycle. Record assign, reassign, unassign, pickup, fail, retry and completion with actor/action audit data and episode reference.

Do not overload OrderStatus with assignment-only states. Assignment episode state and order lifecycle state are related but distinct.

## 3. Lifecycle and transaction contract

| Action | Preconditions | Atomic effects |
|---|---|---|
| Assign | Admin authorized; order assignable; Rider active and online | Lock order; create episode; set current Rider pointer; append audit |
| Reassign before pickup | Active episode; order still pre-pickup | End old episode; create new episode; replace pointer; revoke old Rider access immediately |
| Unassign before pickup | Active episode; current state allows unassign | End episode with reason; clear pointer; apply existing order-state behavior |
| Pickup | Current episode belongs to authenticated Rider; order assigned | Set episode pickup time; transition order to picked_up; append event |
| Fail delivery | Current episode belongs to authenticated Rider; order assigned or picked_up | Mark episode failed; preserve pickup evidence; set delivery_failed; record reason |
| Retry/reassign after failure | Admin decision; failure disposition recorded | Close failed episode; create new episode; preserve prior Rider history |
| Deliver | Current episode belongs to authenticated Rider; order picked_up | Mark episode delivered; transition order delivered; preserve Rider attribution |

Concurrency: lock the order row before checking active assignment and changing it. The one-active-assignment constraint is the final race-condition guard. Concurrent Admin requests must not create two active episodes.

Authorization: derive identity from verified Neon Auth subject. Resolve canonical Rider row from riders.user_id; then resolve the assignment episode from DB. Never trust request-supplied Rider ID, user ID, assignment ownership, or order status as authorization evidence.

## 4. Failure-after-pickup decision gate

Before implementing retry/reassignment after delivery_failed, Admin workflow must capture one explicit disposition:

1. Food not picked up: Rider returns to shop queue; another Rider may be assigned.
2. Food picked up / still in Rider custody: require a handover/return process and record who currently has custody before assigning another Rider.
3. Delivery handoff failed: define whether Rider returns food, retries delivery, or Admin cancels/refunds. Do not treat this as normal pre-pickup reassignment.

This is a business-process decision, not something to infer from delivery_failed. Preserve existing UI behavior until an approved workflow change is ready; backend must fail closed for ambiguous custody transitions.

## 5. Settlement and history preservation

- Delivered-order settlement must use the assignment episode that performed delivery, not whichever Rider happens to be in orders.rider_id later.
- Rider delivery counts, COD-to-hand-in totals and delivery-fee reporting use completed assignment episode and immutable delivered attribution.
- Reassignment before pickup must not count a delivery for the previous Rider.
- Failed attempts remain auditable but are not completed deliveries unless accounting policy explicitly defines a separate failed-attempt metric.
- Do not decide delivery-fee ownership or commission allocation here; existing code explicitly leaves those business rules undecided.
- Preserve COD amount actually collected and explanatory note; do not recompute historical COD from current order total.

## 6. Migration and rollout sequence (future approval required)

1. Snapshot Development schema/data; enumerate orders with current Rider, assignedAt, pickedUpAt, deliveredAt, failedAt, riderNotes and history.
2. Add assignment-episode table additively; do not drop orders.rider_id or existing fields.
3. Backfill only provable assignments. For orders with current Rider and sufficient timestamps, create a legacy episode with source=legacy_backfill. Mark inferred/ambiguous timestamps explicitly; never invent assignment actors.
4. If historical reassignment occurred but only the last Rider survives, do not fabricate previous episodes from status text or Rider name snapshots. Record history as unavailable/unknown.
5. Link notes only where author/episode is provable; quarantine ambiguous notes.
6. Dual-write current pointer and episode in one transaction; compare consistency and report mismatches.
7. Switch reads, Rider authorization and settlement attribution to episodes only after parity tests pass.
8. Add/validate FK, uniqueness and RLS after all violations are resolved.
9. Retain compatibility columns until rollback window closes and all consumers are migrated.
10. Remove legacy columns only in a separately approved later migration after usage and backup verification.

## 7. Required tests

- Early assignment in accepted/preparing remains visible to assigned Rider and shop flow behaves exactly as current logic.
- Shop ready transition converts early assignment to effective assigned state without duplicate assignment episode.
- Reassignment before pickup closes old episode and old Rider loses access immediately.
- Unassign preserves existing accepted/preparing/ready state semantics.
- Rider A cannot view/update Rider B episode, notes, order or COD data.
- Rider cannot pickup/deliver/fail an order assigned to another Rider.
- Failure before pickup vs after pickup is distinguishable and requires correct custody disposition before reassignment.
- Concurrent assignments result in exactly one active episode.
- Delivered order retains correct delivery Rider attribution even if later Admin correction or account deactivation occurs.
- Settlement totals remain unchanged for existing valid delivered orders after migration.
- Legacy notes with unknown authors are preserved for review, not deleted or misattributed.
- Pool reuse, RLS CRUD/RETURNING, IDOR and tenant isolation are covered.

## 8. Explicit non-actions

This document does not implement or authorize DDL/migrations/indexes/triggers/functions, runtime grants or RLS changes, Rider assignment API activation, data backfill, note migration, settlement recalculation/cleanup, Production access/changes, or PR merge.

**Decision still needed:** how Admin handles a failed delivery after pickup (food custody and handover). The rest of the model preserves current assignment/reassignment/unassign behavior and adds auditable history without replacing the existing order state machine.