# Canonical Order, Assignment, Food Custody State Machine

**Status:** Documentation-only domain contract. This document resolves the conceptual conflict identified by `ORDER_ASSIGNMENT_DATABASE_CONSISTENCY_AUDIT.md`. It supersedes conflicting assignment/custody assumptions in earlier design notes, while preserving legacy behavior explicitly described below. It does not authorize or perform code changes, DDL, grants, RLS, backfills, API activation, Production changes, or merge.

## 1. Canonical model: four independent but coordinated domains

Do not compress these facts into one `orders.status` or one `orders.rider_id` pointer.

1. **Order lifecycle** — customer/shop fulfillment state.
2. **Dispatch episode** — one Rider's assigned delivery attempt. Episodes are immutable historical units; a later attempt creates a new episode.
3. **Food custody** — the person or location physically holding the order now. Custody can outlive a failed/closed dispatch episode.
4. **Payment/COD collection** — amount due, collection result, variance/correction and settlement attribution.

The domains coordinate through atomic commands, but none is a substitute for another. In particular:
- `delivery_failed` does not tell us whether the food is still with the Rider, back at the shop, or handed to another party.
- Closing a dispatch episode does not automatically close custody.
- `orders.rider_id` is only a legacy/current compatibility projection, not immutable history or proof of custody.
- `delivered` is a terminal fulfillment result, not proof that COD was correctly recorded or settlement has been paid.

## 2. Canonical state vocabularies

### 2.1 Order lifecycle

| State | Meaning | Terminal |
|---|---|---|
| `pending` | Placed; awaiting shop decision | No |
| `accepted` | Shop accepted; preparation not started | No |
| `preparing` | Shop is preparing | No |
| `ready` | Prepared and ready; no effective dispatch assignment | No |
| `assigned` | Ready with an active dispatch episode | No |
| `picked_up` | Customer order physically picked up for delivery | No |
| `delivered` | Customer handoff confirmed | Yes |
| `delivery_failed` | Delivery attempt failed; recovery required | No |
| `rejected` | Shop rejected before acceptance | Yes |
| `cancelled` | Order cancelled under an authorized cancellation path | Yes |

The existing application may keep an early assignment while order state remains `accepted` or `preparing`. In that case the dispatch episode exists, but order state remains unchanged until the shop marks ready; the projected effective order state may then become `assigned`.

### 2.2 Dispatch episode

Each episode has its own lifecycle:

- `created`: Admin created an assignment for an eligible Rider.
- `active_pre_pickup`: assignment is active; pickup has not occurred.
- `picked_up`: this episode has pickup evidence and the Rider has taken custody.
- `failed_pre_pickup`: attempt ended before pickup; no food custody transferred.
- `failed_post_pickup`: delivery attempt ended but food custody may remain with this Rider.
- `completed`: this episode performed the successful customer handoff.
- `released`: assignment was explicitly withdrawn before pickup.
- `superseded`: a pre-pickup episode was replaced by another episode.

A failed post-pickup episode may be closed for dispatch purposes while its custody record remains open. Do not keep a dispatch episode falsely active just to represent physical custody.

### 2.3 Food custody

Custody is represented as a current state plus immutable transfer history:

| Custody state | Current holder | Meaning |
|---|---|---|
| `shop_held` | Shop | Shop retains the prepared order |
| `rider_held` | Exactly one Rider | Rider physically holds the food |
| `handover_pending` | Existing custodian remains authoritative | Transfer initiated but not yet acknowledged |
| `customer_handoff` | Customer | Order handed to customer; custody closed |
| `disposed` | Explicitly recorded disposition | Authorized spoilage/return/disposal outcome |

No holder may be inferred from `orders.status`, `assigned_at`, `picked_up_at`, or a mutable rider pointer alone. The current custodian is either exactly one canonical party or an explicitly recorded unresolved state that blocks further dispatch/cancellation/settlement.

**Custody invariants**
1. At most one current custodian per order.
2. A dispatch episode can end while custody remains with the Rider who picked up the order.
3. No new dispatch episode after pickup until custody is returned to the shop or transferred to a new Rider with an acknowledged, atomic handover.
4. A failed delivery while Rider-held does not release the Rider from custody.
5. No cancellation, completed-delivery settlement, or successful-delivery projection while custody is unresolved.
6. A new episode starts with no pickup timestamp/checklist inherited from an earlier episode.
7. Custody transfer records identify from-party, to-party, actor(s), time, reason, and related episode(s); an unacknowledged handover never silently changes the custodian.

### 2.4 Payment and COD

Keep payment lifecycle separate from delivery and custody:

- `not_due` / `due`: amount expected from customer.
- `collected`: collection confirmed and attributed to the completing delivery episode.
- `variance_recorded`: amount differs from amount due and has an explicit reason/approval path.
- `corrected`: a correction is appended with actor, reason and reference to the original receipt; never overwrite history.
- `settled`: a separate settlement process records transfer to the entitled party.

A delivered order does not itself prove COD collection or settlement. Collection submission must be idempotent and tied to the delivery episode and verified Rider actor. Do not impose an over-collection cap, partial-payment rule, variance tolerance, fee split, or commission policy until product/business approval defines it.

## 3. Canonical command transition matrix

All commands execute through the trusted backend. The actor identity comes from the verified Neon Auth subject; shop, Rider, order, role, membership, permissions and current state are resolved from canonical database rows. Client-provided IDs or statuses are selectors at most, never authorization evidence.

| Command | Actor | Preconditions | Atomic effects | Audit event |
|---|---|---|---|---|
| Place order | Customer | Authenticated owner; shop/menu/price/ward/address validated; idempotency key unused or exact retry | Create pending order and immutable item/price snapshots | `order_placed` |
| Cancel order | Customer | Own order; still pending | Set cancelled; close no dispatch/custody because none may exist | `order_cancelled_by_customer` |
| Accept | Shop Owner / authorized Staff | Active membership and accept permission; pending; not expired | pending → accepted | `order_accepted` |
| Reject | Shop Owner / authorized Staff | Active membership and reject permission; pending | pending → rejected; record reason | `order_rejected` |
| Start preparation | Shop Owner / authorized Staff | Preparation permission; accepted | accepted → preparing | `preparation_started` |
| Mark ready | Shop Owner / authorized Staff | Ready permission; accepted or preparing | Set ready time; state → ready, or assigned if a valid early episode exists | `order_ready` plus any distinct projection |
| Assign Rider | Admin / authorized dispatcher | Eligible Rider; order accepted/preparing/ready; no active episode; custody is shop-held or no pickup has occurred | Create episode; update compatibility pointer; preserve early assignment behavior | `assignment_created` |
| Reassign before pickup | Admin / authorized dispatcher | Current episode active_pre_pickup; no custody transfer; order lock held | Close old episode as superseded; create new episode; replace compatibility pointer | `assignment_superseded`, `assignment_created` |
| Unassign before pickup | Admin / authorized dispatcher | Active episode has no pickup; no rider-held custody | Release episode; clear compatibility pointer; order returns to ready where appropriate | `assignment_released` |
| Pickup | Assigned Rider | Verified Rider owns active episode; order ready/assigned; custody shop-held; episode has no pickup | Lock order + episode; record episode pickup evidence; atomically transfer custody shop → Rider; project order picked_up | `pickup_confirmed`, `custody_transferred` |
| Fail before pickup | Assigned Rider / authorized Admin | Active episode; no pickup evidence; custody remains shop-held | Close episode failed_pre_pickup; release assignment; order enters recovery state | `delivery_failed_pre_pickup`, `assignment_closed` |
| Fail after pickup | Current custodian Rider / authorized Admin | Episode has pickup; Rider is current custodian | Close dispatch episode failed_post_pickup; keep custody Rider-held; order delivery_failed | `delivery_failed_in_custody`, `assignment_closed` |
| Return food to shop | Current custodian Rider + authorized shop acknowledgement or trusted verified receipt workflow | Custody rider_held; destination shop is order's canonical shop | Record acknowledged return; transfer custody Rider → Shop; resolve failed episode; order remains recovery/ready according to policy | `custody_returned_to_shop` |
| Rider-to-Rider handover | Current custodian + receiving assigned Rider; authorized dispatcher oversight | Custody rider_held; destination Rider eligible; explicit acceptance; order locked | Record from/to and both acknowledgements; transfer custody; create/activate new dispatch episode only in same transaction | `custody_handover_initiated`, `custody_handover_completed`, `assignment_created` |
| Customer handoff failure | Current custodian Rider | Rider-held custody; customer handoff not confirmed | Keep custody with Rider; record failed attempt and reason; no delivered state | `customer_handoff_failed` |
| Deliver | Current assigned/custodian Rider | Same Rider has active episode and custody; order picked_up; handoff confirmation; COD rules satisfied | Close episode completed; transfer custody Rider → Customer; set delivered and timestamp; record COD receipt if applicable | `delivery_completed`, `custody_transferred`, `cod_collected` |
| Admin cancel failed order | Admin under explicit policy | Custody resolved to shop/customer/disposed; financial/refund and communication prerequisites met; reason recorded | Cancel order; preserve custody and payment history | `order_cancelled_by_admin` |
| Auto-expire | Trusted system job | Pending and server time strictly past deadline; re-read after row lock | Cancel pending order only | `order_expired` |
| Record COD | Completing Rider / trusted backend | COD order; delivery episode verified; delivery confirmation; idempotency key | Append one receipt result; duplicate exact retry returns original; conflicting retry rejected | `cod_collection_recorded` |
| Correct COD | Authorized Admin / finance role | Existing receipt; reason and permission; correction policy | Append compensating correction; preserve original receipt | `cod_collection_corrected` |
| Settle | Authorized finance/Admin process | Reconciled immutable delivery/receipt attribution; custody closed; no unresolved variance/dispute | Append settlement batch/line and mark paid without mutating source events | `settlement_recorded` |

**Business decision gate:** whether a post-pickup failure returns food to shop, triggers direct Rider handover, customer reschedule, cancellation/refund, or disposal must be explicitly decided. Until then, the backend must preserve the known custodian and block automatic reassignment/cancellation/settlement.

## 4. Transition rules and concurrency contract

### 4.1 Common transaction protocol

For every mutation:

1. Verify bearer JWT and derive immutable user UUID from verified `sub`.
2. Resolve the canonical order and tenant/shop scope from the database.
3. Begin transaction and lock the order row (`FOR UPDATE`).
4. Lock affected assignment/custody rows and Rider rows in stable UUID order.
5. Re-read state, membership, permission, Rider active/online status, current assignment and custodian after locks.
6. Validate transition preconditions; reject stale or unauthorized requests.
7. Validate idempotency key and request payload hash.
8. Apply order, episode, custody, payment and compatibility projection changes atomically.
9. Append immutable typed events and audit metadata.
10. Commit; return the canonical resulting projection.

A failed step rolls back all related writes. Use transaction-scoped identity context only through the separately specified verified-context design; raw client-settable GUC values are not authorization proof.

### 4.2 Idempotency

Use a command ledger scoped to actor + command + resource + idempotency key. Store a canonical request hash and result reference.

- Same key + same payload: return the original result.
- Same key + different payload: conflict; do not mutate.
- Concurrent duplicate requests: one transaction wins; the other reads the committed result.
- Idempotency records and domain events commit in the same transaction as the mutation.
- Do not treat order-creation idempotency as sufficient for later workflow commands.

### 4.3 Concurrency invariants

- Assignment vs pickup: exactly one valid transition wins under the order lock.
- Two Admin assignments: at most one active episode.
- Pickup vs unassign/reassign: if pickup commits first, pre-pickup release/reassignment must fail.
- Handover vs Rider action: current custodian remains authoritative until the receiving party acknowledges and transaction commits.
- Two handovers: only one can consume the current custody version.
- Delivery vs COD retry: one delivery completion and one receipt result.
- Cancellation vs shop acceptance/expiry: lock and re-read; exactly one legal transition wins.
- Revoked membership, disabled Rider or reassigned episode must be checked on every command; no stale client cache grants access.

## 5. Event dictionary and timeline projection

### 5.1 Separate event streams

Use typed domain events (or equivalent discriminated event kinds) for:
- Order: `order_placed`, `order_accepted`, `order_rejected`, `preparation_started`, `order_ready`, `order_cancelled_by_customer`, `order_cancelled_by_admin`, `order_expired`, `delivery_completed`.
- Assignment: `assignment_created`, `assignment_superseded`, `assignment_released`, `assignment_closed`.
- Custody: `custody_transferred`, `delivery_failed_in_custody`, `custody_returned_to_shop`, `custody_handover_initiated`, `custody_handover_completed`, `customer_handoff_failed`, `custody_disposed`.
- Payment: `cod_collection_recorded`, `cod_collection_corrected`, `settlement_recorded`.

Every event should carry stable event ID, order ID, event type, occurred/recorded times, verified actor or trusted system actor, reason/reference, command ID/idempotency key, and relevant episode/custody/payment IDs. Before/after state or version references should make audit reconstruction deterministic. Append-only behavior must be enforced by DB privileges/policy/trigger design, not just UI convention.

### 5.2 Legacy compatibility

Existing local TypeScript `OrderStatusEvent` explicitly allows an `assigned` history item when current order state is still `accepted` or `preparing`, because early assignment is effective after readiness. Existing SQL `order_status_events.status` also allows `assigned` and `unassigned`.

Migration/read-model rules:
1. Preserve all legacy events verbatim; never rewrite, delete or relabel historical records in place.
2. Treat legacy `assigned` events in accepted/preparing context as **legacy assignment projection/history**, not proof that the order actually entered order state `assigned`.
3. Treat legacy `unassigned` as a historical assignment-related event, not a new order lifecycle state.
4. New writes use typed assignment events distinct from order lifecycle transitions.
5. A timeline projection may display legacy and new events together, but must label legacy semantics and never fabricate a missing episode/custody event.
6. Current `orders.rider_id`, Rider name/phone snapshots and timestamps remain compatibility fields during staged migration only. They are not authoritative for custody or immutable history after cutover.

### 5.3 Historical attribution and quarantine

- Backfill a historical delivery episode only when order, Rider identity, delivery state and relevant timestamps are sufficiently provable from existing data.
- Do not infer pickup/return/handover from `delivery_failed`, `rider_id`, free-text notes or status alone.
- If delivered Rider attribution conflicts between pointer and snapshots, or is missing/ambiguous, quarantine the record for manual reconciliation; do not guess.
- Legacy Rider notes without a provable assignment remain legacy/unattributed; do not attach them to a newly invented episode.
- Legacy COD values may be migrated as historical order-level totals, but must not be presented as a verified episode-attributed receipt unless actor/time evidence proves it.
- Settlement totals must not be recalculated from mutable current Rider pointers. Establish parity and reconciliation before cutover.

## 6. Required invariants for implementation and database design

1. One order has at most one active dispatch episode.
2. One order has at most one current custodian.
3. An active dispatch episode and current custodian may be different facts only in explicitly modelled recovery states; after pickup, no new episode until custody transfer/return is acknowledged.
4. Each episode has its own nullable pickup/delivery timestamps; no timestamp inheritance across episodes.
5. `picked_up` requires an episode-scoped pickup event and Rider-held custody.
6. `delivered` requires customer custody handoff and a completed episode.
7. `delivery_failed` requires a typed failure phase and a recorded custody outcome/current holder.
8. `cancelled` requires no unresolved custody and an authorized cancellation path.
9. COD collection is unique/idempotent per successful delivery episode; corrections are append-only.
10. Rider earnings/settlement attribution comes from completed immutable episodes and validated receipts.
11. Rider notes are linked to a valid order + episode + assigned Rider; legacy unmatched notes remain unattributed.
12. Settlement targets use typed/validated shop or Rider identity; polymorphic unvalidated IDs are not exposed to runtime.
13. All authorization and state validation occurs server-side inside the same transaction as writes.
14. Tenant isolation and old-Rider access revocation are enforced by API + RLS; this document alone grants no access.

## 7. Minimum test matrix

| Scenario | Expected result |
|---|---|
| Early assignment during accepted/preparing | Episode created; order state remains accepted/preparing; legacy timeline remains readable |
| Mark ready with early episode | Effective order projection becomes assigned; no duplicate episode |
| Fail before pickup | Episode closes; shop remains custodian; eligible reassignment follows explicit policy |
| Fail after pickup | Episode closes as failed_post_pickup; same Rider remains custodian; reassignment blocked |
| Attempt unassign after pickup | Denied until return/handover is acknowledged |
| Return to shop | Custody atomically becomes shop-held; episode history remains immutable |
| Rider-to-Rider handover | Old Rider loses custody only after new Rider acknowledgement and commit |
| Handover acknowledgement missing | Old custodian remains current; no new active delivery episode |
| New episode after return/handover | Pickup timestamp/checklist starts empty |
| Customer handoff fails | Custody remains Rider-held; order not delivered |
| Cancel while custody unresolved | Denied |
| Duplicate command retry | Same result returned; no duplicate event/receipt |
| Same idempotency key, different payload | Conflict; no mutation |
| Concurrent assignment/pickup/handover | At most one legal transition commits |
| Delivered order after pointer mutation | Historical completed Rider attribution remains unchanged |
| Ambiguous legacy delivery/notes/COD | Quarantined or explicitly legacy; never guessed |
| Legacy assigned history during preparing | Shown as legacy assignment event, not false order transition |
| Cross-shop/other-Rider IDOR | Denied; no data leakage |
| Runtime role attempts direct operational SQL | Denied until explicit RLS/runtime authorization stage |

## 8. Implementation sequence and approval gates

1. Treat this document as the canonical domain contract; reconcile older design docs against it before coding.
2. Obtain explicit product decisions for post-pickup failure recovery, custody return/handover, cancellation/refund, customer reschedule, COD partial/over-collection and settlement ownership.
3. Produce a schema proposal with exact tables, keys, uniqueness/exclusion constraints, foreign keys, append-only controls and legacy backfill classifications.
4. Obtain fresh explicit approval before any Development DDL or migration. Production requires a separate approval and recovery plan.
5. Implement domain services and transaction boundaries; keep operational APIs disabled until authorization + RLS + negative tenant tests pass.
6. Add deterministic unit/integration/concurrency tests and real Neon Auth end-to-end tests.
7. Reconcile legacy local data and settlement reports with a reviewed quarantine workflow.
8. Only after full diff audit and CI Green for the exact latest commit may a merge be considered; merge still requires explicit user approval.

## 9. Explicit non-actions

This document changes no application behavior and no database state. No DDL, migration, grants, RLS, backfill, operational runtime access, API activation, Production changes, settlement recalculation, deployment, or merge was performed.
