# Post-Pickup Failure Recovery, COD and Settlement Policy Proposal

**Status:** Business-policy proposal for review; NOT an adopted policy. Documentation only. No application behavior, schema, database, RLS, API, financial calculation, or Production state is changed by this document.

This proposal follows the canonical four-domain model in `CANONICAL_ORDER_ASSIGNMENT_CUSTODY_STATE_MACHINE.md`: order lifecycle, dispatch episode, food custody, and payment/COD are independent but coordinated.

## 1. Decisions that must be explicit

The system must not silently infer business policy from the current TypeScript implementation or database columns. The following decisions affect customer refunds, food safety, Rider liability, cash handling, and shop settlement.

| Decision area | Proposed safe default | Why this is the safest baseline | Approval status |
|---|---|---|---|
| Post-pickup delivery failure | Keep current Rider as custodian; block reassignment | Prevents food/custody loss | Pending |
| Primary recovery route | Return food to originating shop, with shop acknowledgement | Creates a verifiable custody endpoint | Pending |
| Direct Rider-to-Rider handover | Allow only as an explicit, acknowledged handover under dispatcher oversight | Avoids unrecorded transfer | Pending |
| Customer reschedule | Allow only after customer consent and a new delivery plan; do not mark delivered | Avoids false completion | Pending |
| Cancellation after pickup | Block until custody is resolved and refund/charge decision is recorded | Prevents cancellation hiding an unresolved physical/financial obligation | Pending |
| Spoiled / unsafe food | Record an authorized disposal outcome and reason; never silently clear custody | Preserves accountability and food-safety traceability | Pending |
| COD partial collection | Reject partial collection by default until a defined policy exists | Avoids ambiguous remaining balances | Pending |
| COD over-collection | Reject over-collection by default until a defined policy exists | Avoids unapproved cash variance | Pending |
| COD exact collection | Record amount, currency, actor, episode, time, and idempotency key | Makes receipt auditable | Pending |
| COD variance | Require reason and authorized approval; preserve original receipt | Prevents silent edits | Pending |
| Rider cash remittance | Keep collected cash as outstanding until reconciled against a recorded handover/settlement | Separates customer collection from shop/platform settlement | Pending |
| Rider earnings / delivery fee | Calculate only from immutable completed delivery episodes under an approved rate card | Prevents pointer mutation changing history | Pending |
| Shop settlement | Reconcile order proceeds, refunds, COD, fees and adjustments in an immutable ledger | Makes net payout reproducible | Pending |
| Settlement corrections | Append reversal/adjustment entries; never edit a settled line in place | Preserves financial audit trail | Pending |

These are proposed defaults, not permission to implement or charge money.

## 2. Post-pickup failure recovery policy

### 2.1 Failure classification

Every failed attempt must be classified into one of these distinct outcomes:

1. **Before pickup:** Rider never took the food. Shop remains custodian.
2. **After pickup — Rider retains food:** Dispatch attempt ends, but the same Rider remains custodian.
3. **Returned to shop:** Shop or an authorized recipient confirms physical receipt; custody changes to shop.
4. **Handed to another Rider:** Receiving Rider explicitly acknowledges the order; custody changes atomically.
5. **Customer handoff failed:** Rider still holds food; no delivery completion.
6. **Disposed / unsafe:** Authorized actor records disposition, reason and evidence; custody closes as disposed, not delivered.

A generic `delivery_failed` status is insufficient to select a recovery route.

### 2.2 Proposed default recovery sequence

1. Rider reports failure with a structured reason and optional evidence.
2. Backend verifies the Rider is the current custodian and closes the dispatch episode as failed-after-pickup.
3. Custody remains Rider-held. The order enters a recovery-required state; no new dispatch episode is created.
4. Dispatcher contacts shop and customer and selects a policy-approved route.
5. Preferred default: Rider returns the food to the originating shop; an authorized shop recipient acknowledges the return.
6. Only after the return transaction commits may the order be re-prepared/rescheduled or cancelled/refunded according to the approved commercial policy.
7. If direct Rider-to-Rider handover is approved as an exception, both parties acknowledge the transfer and the new dispatch episode is created atomically with the custody transfer.
8. If food is unsafe, an authorized disposition workflow records reason, actor, time and evidence. No refund or liability outcome is inferred automatically.

### 2.3 Non-negotiable safety constraints

- No automatic reassignment after pickup.
- No ordinary unassign action after pickup.
- No clearing the old Rider identity while that Rider may still hold the food.
- No second pickup timestamp copied from the previous episode.
- No cancellation or completed-delivery settlement while custody is unresolved.
- A failed delivery must not be counted as a completed delivery for Rider earnings.
- Customer and shop communication outcomes must be recorded before final cancellation/refund.

## 3. COD collection policy proposal

### 3.1 Separate financial facts

Persist and report these as distinct concepts:

- Order amount due from customer.
- Amount actually received from customer.
- Amount held by the collecting Rider.
- Amount remitted by Rider and acknowledged by recipient.
- Shop gross proceeds.
- Platform/service/delivery fees and approved deductions.
- Refunds, reversals, disputes and adjustments.
- Net amount payable to shop or Rider.

Do not treat `delivered`, `cod_collected`, `rider_remitted`, and `shop_settled` as synonyms.

### 3.2 Proposed strict baseline until approved otherwise

- For COD, require an explicit amount and currency at customer handoff.
- Default to exact amount due; reject partial and over-collection until a written policy is approved.
- Require a unique idempotency key per collection command and bind the receipt to the completed delivery episode and verified Rider.
- Same key and same payload returns the original receipt; same key with different amount or payload is rejected.
- Corrections are append-only compensating entries with reason and authorized actor.
- Do not allow a second collection receipt for the same successful delivery episode without a separately authorized correction/recovery workflow.
- A COD collection receipt does not itself mark Rider remittance or shop settlement complete.

This strict baseline is a recommendation for risk containment, not an implemented product rule.

## 4. Settlement and reconciliation model

### 4.1 Proposed ledger lifecycle

1. **Collection recorded:** Rider has confirmed receipt from customer.
2. **Remittance pending:** Cash is still held by Rider or transfer is not yet acknowledged.
3. **Remittance acknowledged:** Shop/platform recipient confirms receipt; include amount, time, recipient and reference.
4. **Reconciled:** Order-level collections, refunds, fees and adjustments match the batch.
5. **Settled:** Authorized finance actor confirms net payout/transfer.
6. **Adjusted / reversed:** Append a linked correction; preserve original batch and settlement line.

Each ledger line must have a stable ID, typed entity reference, order ID, delivery episode ID where applicable, amount in MMK (or explicit supported currency), direction, reason, actor, timestamp, idempotency/command reference and reconciliation status.

### 4.2 Rider earnings

- Count only completed delivery episodes under an approved rate card.
- Failed pre-pickup attempts, failed post-pickup attempts, returns and handovers do not automatically earn a completed-delivery fee.
- Any compensation for failed attempts, waiting time, return trips or special recovery must be a separately approved earning type.
- Reassignment must never rewrite the historical Rider who completed an earlier episode.
- Earnings are not payable merely because an order's mutable `rider_id` currently points to that Rider.

### 4.3 Shop settlement

Net shop payout must be derived from immutable ledger entries, not a mutable order status or a single COD field. Formula components and fee ownership must be explicitly approved before implementation. No fee rate, commission, delivery charge ownership, payout timing or deduction is assumed in this proposal.

### 4.4 Polymorphic settlement target risk

The current `settlement_marks.entity_kind + entity_id` design has no typed foreign key. Do not expose it to operational runtime access as an authorization or settlement boundary. A future schema must use typed references or a narrowly controlled validated function and must preserve append-only financial history.

## 5. Required exception handling

| Exception | Required behavior |
|---|---|
| Rider loses network after pickup | Retry-safe command; current custody remains Rider-held |
| Duplicate failure report | Return original command result; no duplicate episode/event |
| Rider disabled while holding food | Revoke application access but keep custody record; dispatcher arranges verified physical recovery |
| Rider account/session revoked | No new mutation from old session; custody is not erased |
| Shop closed at return | Custody remains Rider-held until an authorized recipient accepts or approved alternate storage is recorded |
| Customer unreachable | Rider remains custodian; no auto-delivery or auto-cancel |
| Customer refuses order after pickup | Record refusal; preserve custody; route to shop return/disposition policy |
| Cash amount disputed | Mark variance/dispute; block settlement of disputed line; preserve original receipt |
| Remittance amount mismatch | Reconciliation exception; append adjustment only after authorization |
| Settlement batch partially fails | Atomic batch or explicit per-line status; retries cannot double-pay |
| Rider reassigned after handover | Old Rider loses order access only after committed handover; old episode remains immutable |

## 6. Decisions requiring product-owner approval

Before schema/API implementation, the product owner must explicitly decide:

1. Is return-to-origin-shop the mandatory default after post-pickup failure?
2. Is direct Rider-to-Rider handover permitted, and who can authorize it?
3. Can the customer reschedule after a failed attempt? What happens to delivery fees?
4. Under what exact conditions can an order be cancelled/refunded after pickup?
5. Who bears food loss/spoilage cost, and what evidence is required?
6. Are partial COD payments allowed?
7. Are over-collections allowed, and how are refunds/change handled?
8. Who holds COD cash, who acknowledges remittance, and what is the remittance deadline?
9. Who owns delivery fees and service commissions, and what is the approved rate card?
10. How often are Rider and Shop settlements reconciled and paid?
11. Who may approve COD corrections, refunds, settlement adjustments and write-offs?
12. What is the dispute and chargeback escalation process?

Until these are decided, keep operational order/rider APIs disabled and do not create financial migrations or settlement automation.

## 7. Implementation gates after approval

1. Record approved decisions in a versioned policy document with effective date and approver.
2. Convert approved rules into a precise transition table and acceptance tests.
3. Prepare a Development-only additive schema proposal with typed keys, unique constraints, append-only ledger controls and legacy quarantine plan.
4. Obtain separate explicit approval before Development DDL.
5. Implement server-side transaction services and idempotency.
6. Add RLS + API tenant authorization and negative IDOR tests before exposing operational endpoints.
7. Run COD replay, duplicate-payment, refund, remittance mismatch, settlement rollback and concurrency tests.
8. Reconcile historical Rider earnings and settlement data; quarantine ambiguous records.
9. Keep Production untouched until separately approved and recovery-tested.

## 8. Explicit non-actions

This proposal does not adopt business policy, alter prices/fees, authorize refunds, change Rider earnings, calculate settlements, create schema, modify application code, grant runtime permissions, enable APIs, or touch Production. No merge is requested or performed.
