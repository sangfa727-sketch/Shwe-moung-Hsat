# COD and Settlement Ledger Schema Proposal

**Status:** Documentation-only schema proposal. It is not an adopted financial policy and is not executable migration SQL. No DDL, grants, RLS, backfill, financial calculation, API activation, Production change, or merge is authorized by this document.

**Depends on:** `POST_PICKUP_FAILURE_COD_SETTLEMENT_POLICY_PROPOSAL.md`, `CANONICAL_ORDER_ASSIGNMENT_CUSTODY_STATE_MACHINE.md`, `RIDER_ASSIGNMENT_HISTORY_MODEL.md`, and `DATABASE_INTEGRITY_RECONCILIATION.md`.

## 1. Design objectives and non-goals

The financial model must make the following independently auditable:

- what the customer owed;
- what was actually collected, by whom, and against which completed delivery episode;
- who currently holds collected cash;
- what cash was remitted and acknowledged by a named recipient;
- what amounts are owed to a shop, Rider, or platform;
- which fees, commissions, refunds, reversals, and adjustments were applied;
- what was reconciled and what was finally settled.

It must not infer financial completion from `orders.status`, `orders.cod_collected_mmk`, `orders.rider_id`, or a settlement mark. Existing columns remain compatibility/legacy data until a separately approved cutover.

This proposal does not decide commission rates, fee ownership, partial/over-collection, remittance deadlines, payout cadence, custody liability, or refund authority. Those remain product-owner decisions.

## 2. Existing schema constraints and migration implications

The current core schema has:

- `orders.cod_collected_mmk` (non-negative bigint) and `cod_note`, but no receipt identity, actor, collection timestamp, delivery-episode link, currency, or command idempotency record;
- `settlement_marks(settlement_date, entity_kind, entity_id, paid_at, marked_by)`, where `entity_id` is a polymorphic UUID without a FK to either `shops` or `riders`;
- no immutable delivery-episode financial attribution;
- no explicit Rider cash remittance, shop payout, refund, or adjustment ledger.

Therefore, do not grant the current runtime role access to `settlement_marks` or operational financial tables. Do not reinterpret historical `cod_collected_mmk` values as verified receipts. The existing polymorphic settlement table must not be the target of new writes.

## 3. Proposed logical model

The recommended direction is an append-only, MMK-minor-unit ledger with typed ownership references and balanced journal postings. Names below are logical names, not final SQL identifiers.

### 3.1 `financial_commands` — idempotency boundary

One row per accepted financial command.

| Field | Purpose / constraint |
|---|---|
| id | UUID primary key |
| actor_user_id | Verified actor; FK to profiles, immutable |
| command_type | Allowlisted command: COD collection, cash remittance, payout, refund, adjustment, reconciliation |
| resource_kind + resource_id | Typed command target; validate kind-specific target in service layer or normalized typed columns |
| idempotency_key | Client-generated UUID |
| request_fingerprint | Server-calculated hash of canonical validated payload |
| result_reference | Stable ID of resulting receipt, batch, or journal |
| created_at | Server timestamp |

Unique scope should be `(actor_user_id, command_type, idempotency_key)`. A retry with the same fingerprint returns the original result; a different fingerprint returns conflict. Do not accept a client-provided fingerprint or result reference.

### 3.2 `cod_receipts` — customer collection evidence

One immutable receipt per successful COD collection attempt.

| Field | Purpose / constraint |
|---|---|
| id | UUID primary key |
| order_id | FK to orders |
| delivery_assignment_id | FK to the canonical completed assignment episode; required |
| rider_id | FK to riders; must match the episode's Rider |
| collected_by_user_id | Verified user linked to that Rider |
| amount_minor | Positive bigint; currency-specific minor units |
| currency_code | Initially MMK only unless multi-currency is explicitly approved |
| collected_at | Server timestamp |
| customer_reference | Optional non-sensitive reference; never store payment secrets |
| command_id | Unique FK to financial_commands |
| status | Recorded / reversed; reversal is a separate linked record, not an in-place rewrite |

Constraints: unique successful receipt per completed delivery episode unless a separately authorized recovery workflow explicitly allows more; positive amount; no direct UPDATE/DELETE. A receipt must not itself set Rider remittance or shop settlement to complete.

The policy proposal recommends exact collection as the initial safe default, but this is not adopted. The schema must not hard-code partial/over-collection policy until the product owner decides.

### 3.3 `cash_remittances` — custody transfer of collected cash

A remittance records a physical or electronic transfer from a current holder to an identified recipient.

| Field | Purpose / constraint |
|---|---|
| id | UUID primary key |
| receipt_id | FK to cod_receipts, or a separately modelled collection pool if batching is approved |
| from_holder_kind | Allowlist: rider, shop, platform, authorized finance custodian |
| from_rider_id / from_shop_id | Typed nullable FKs; exactly the field matching holder kind is populated |
| to_holder_kind | Same allowlist |
| to_rider_id / to_shop_id / to_finance_user_id | Typed nullable FKs; exactly one valid recipient reference |
| amount_minor + currency_code | Positive amount and explicit currency |
| initiated_by_user_id | Verified actor |
| acknowledged_by_user_id | Recipient/authorized actor; required to complete |
| initiated_at / acknowledged_at | Separate timestamps |
| external_reference | Optional transfer/bank reference |
| command_id | Unique FK to financial_commands |

A remittance is not complete until recipient acknowledgement is recorded. Enforce holder-kind/reference consistency with CHECK constraints and FKs; do not use an unchecked generic `entity_id`. Partial remittances, pooled cash, and multi-receipt batches require explicit policy and allocation semantics before they are supported.

### 3.4 `financial_accounts` — typed ledger ownership

A ledger account represents a controlled balance, not a user-editable wallet.

| Field | Purpose / constraint |
|---|---|
| id | UUID primary key |
| account_code | Stable allowlisted account type |
| owner_kind | shop, rider, platform, customer-clearing, cash-clearing, fee-revenue, refund-clearing |
| shop_id / rider_id / owner_user_id | Typed nullable FKs according to owner_kind |
| currency_code | Currency for the account |
| is_active | Controlled lifecycle flag |
| created_at | Server timestamp |

Use a CHECK requiring exactly the appropriate typed owner reference for each owner_kind. Add uniqueness for the canonical account identity, e.g. account code + owner + currency. Do not permit a client to create arbitrary accounts or choose another tenant's account.

### 3.5 `financial_journals` and `financial_postings` — immutable double-entry ledger

`financial_journals` is the immutable business event header:

- id, journal_type, effective_at, recorded_at;
- source_kind/source_id with typed source constraints (receipt, remittance, payout, refund, adjustment, approved fee assessment);
- order_id and delivery_assignment_id where relevant;
- command_id (unique where one command creates one journal);
- actor_user_id, reason, and reversal_of_journal_id where applicable.

`financial_postings` contains the balanced lines:

- id, journal_id, account_id;
- direction (debit or credit);
- amount_minor > 0;
- currency_code;
- created_at.

For each journal and currency, total debits must equal total credits. Because a normal row CHECK cannot enforce a cross-row aggregate, balance validation must occur inside one trusted transaction boundary (or a narrowly scoped database posting routine) before commit. Posted journals and postings are immutable; corrections use a new reversing/adjusting journal linked to the original. Never edit a posted amount in place.

The account chart and posting templates must be approved before activation. Do not assume which party owns delivery fees, commissions, taxes, or other charges.

### 3.6 `settlement_batches` and `settlement_batch_lines`

A batch groups a reviewed payout/remittance reconciliation; it is not itself proof that money moved.

Batch fields: id, batch_kind, typed beneficiary reference (shop or rider), currency_code, period_start/end, status (draft, reviewing, approved, paid, reconciled, void), totals, created_by, approved_by, paid_by, timestamps, and command reference.

Line fields: id, batch_id, source_journal_id, source_posting_id, amount_minor, line_kind, and reversal/adjustment link. A source posting must not be included in multiple active payout batches unless an explicit split-allocation model is approved. Batch totals must be reproducible from lines. Approval, payment evidence, and reconciliation are separate transitions with role separation.

Avoid a polymorphic beneficiary UUID without typed FK enforcement. Prefer separate shop/rider beneficiary FK columns with an exactly-one CHECK, or separate typed batch tables if that is simpler to secure.

### 3.7 `financial_adjustments` — controlled correction requests

An adjustment request records proposed correction metadata: id, source journal/receipt, reason code, explanatory note, requested amount, requested_by, status, reviewed_by, reviewed_at, and resulting journal ID. Approval must create a compensating journal; it must not mutate the source receipt or posting. Requester and approver should be distinct for material financial adjustments, subject to an approved threshold policy.

## 4. Key relationships

- Order → completed assignment episode → COD receipt → collection journal.
- COD receipt → remittance records → cash-clearing / holder accounts.
- Shop proceeds, Rider earnings, platform fees and refunds → separate journal postings under approved posting templates.
- Journal → one or more settlement batch lines; source amounts remain immutable.
- Adjustment → original receipt/journal and a new compensating journal.
- Every command → one idempotency record → stable result reference.

All episode references must use the canonical assignment-history model. Do not use mutable `orders.rider_id` as historical attribution. Do not create financial receipts for failed or unresolved custody episodes.

## 5. Integrity and security requirements

1. All amounts use integer minor units; no floating-point money. MMK integer units are the initial supported currency only if confirmed by product policy.
2. Amounts are positive at receipt/posting level; zero-value business events need a separately defined event type, not a fake zero posting.
3. Currency must match across journal postings; cross-currency conversion requires a separately approved FX model.
4. Journal balance is checked atomically before commit.
5. Every write derives actor identity from verified Neon Auth subject; client actor, owner, Rider, shop, account, and beneficiary IDs are never authorization evidence.
6. Resolve shop/Rider membership and resource scope from canonical DB state in the same transaction.
7. Financial records are append-only; corrections are compensating events.
8. Enforce unique command idempotency and payload fingerprint conflict detection.
9. Use row locks for receipt consumption, remittance allocation, batch inclusion, and payout approval; define stable lock order and test concurrency.
10. Separate initiator, approver, recipient acknowledgement, and payer roles where required; no self-approval for sensitive payout/adjustment actions.
11. Tenant-scoped shop and Rider data must be isolated through API authorization and RLS. RLS must not trust raw client-settable GUC identity.
12. Runtime access remains denied until the full API + RLS model, least-privilege grants, and negative tenant tests are verified.
13. Never expose full financial ledger rows to customers; provide scoped receipt/status projections.
14. Do not store card credentials, bank passwords, OTPs, or other payment secrets in ledger metadata.

## 6. Legacy compatibility and backfill

- Keep `orders.cod_collected_mmk` read-only for legacy display/reconciliation during transition; do not dual-write it as a second source of truth.
- Preserve `settlement_marks` as legacy history until a reviewed replacement is available; do not automatically map each mark to a paid journal.
- Historical COD totals lacking actor, timestamp, episode, or receipt evidence remain explicitly legacy/unverified.
- Historical settlement marks with missing/wrong-kind targets are quarantined for manual review.
- Do not synthesize Rider earnings from current `orders.rider_id`, status, or mutable snapshots.
- Backfill only records with provable order, episode, actor, amount, currency, and timestamp relationships. Ambiguous records remain quarantined.
- Run read-only preflight and produce counts/samples before any write. Require a backup/snapshot and a reversible staged cutover plan.

## 7. Required tests before any operational activation

| Area | Required cases |
|---|---|
| Money correctness | Negative/zero/overflow amounts, integer boundaries, currency mismatch, balanced/unbalanced journal |
| Idempotency | Same key/same payload returns same receipt; same key/different payload conflicts; concurrent duplicate requests create one result |
| COD | Wrong order/episode/Rider, incomplete or failed episode, duplicate receipt, unauthorized amount, correction/reversal |
| Remittance | Wrong holder/recipient, missing acknowledgement, partial transfer policy, duplicate acknowledgement, concurrent remittance |
| Ledger | Posting immutability, balanced journal per currency, reversal links, no cross-tenant account use |
| Settlement | Duplicate batch inclusion, wrong beneficiary kind, changed source amount, approval separation, payment vs reconciliation state |
| Authorization | Customer cannot create receipts; Rider cannot remit to self without approved workflow; Shop A cannot view Shop B; old Rider loses access after reassignment |
| Concurrency | Receipt + remittance races, batch line double inclusion, two approvers/payers, retries after timeout |
| Legacy | Unverified COD and settlement marks never become verified ledger facts |
| Pool/RLS | Identity context cleared between pooled requests; SELECT/INSERT/UPDATE/DELETE/RETURNING/upsert/join paths fail closed |

Real Neon Auth E2E, database integration, concurrency tests, and migration rehearsal are required. Unit tests alone are insufficient.

## 8. Unresolved product-owner decisions

No implementation may assume answers to these:

1. Is partial COD collection allowed? If yes, how is the remaining balance recovered?
2. Is over-collection ever allowed, and who approves the refund/variance?
3. Who physically holds COD after collection: Rider, shop, platform cashier, or a configurable path?
4. Who is the remittance recipient and what acknowledgement evidence is required?
5. Can one remittance cover multiple orders/receipts? Can one receipt be split across remittances?
6. What are the delivery fee, shop commission, Rider earning, tax, and platform revenue rules?
7. When and how are shop/Rider settlements paid and reconciled?
8. Who may initiate, approve, pay, reverse, and dispute each financial operation?
9. What is the refund/cancellation treatment after pickup, return, spoilage, or failed customer handoff?
10. Is multi-currency required, or MMK only?
11. What retention, export, and audit-access rules apply to financial records?
12. What thresholds require dual approval or out-of-band review?

## 9. Additional integrity clarifications before physical schema design

The first logical model is a baseline, not yet sufficient to generate production DDL. The following gaps must be resolved in the physical design:

### 9.1 Non-COD payment evidence

The current order schema also permits `kbzpay` and `wave`. A COD-only receipt model cannot reconcile all customer payments or determine shop proceeds for those methods.

Before financial activation, choose one of these designs:

- Generalize collection evidence into a typed `payment_receipts` model with payment method (cod, kbzpay, wave), amount, currency, order, actor/provider, evidence/reference, verification state and idempotency; or
- Keep `cod_receipts` for cash and add separate provider-payment receipt tables with equivalent immutable evidence and journal integration.

For KBZPay/Wave, a client-supplied success flag or reference string is not proof of payment. Define the authoritative verification source (provider callback/API, trusted operator reconciliation, or explicitly labelled manual verification) and idempotent callback handling. Never store OTPs, PINs, passwords, or payment credentials. An order must not be financially marked paid solely because the browser says payment succeeded.

### 9.2 Remove unchecked polymorphic financial references

The proposed `financial_commands.resource_kind/resource_id` and `financial_journals.source_kind/source_id` pairs repeat the same unchecked-polymorphic-ID risk found in `settlement_marks`.

Prefer typed nullable FK columns for each supported resource/source and a CHECK enforcing exactly one valid target for the relevant command/journal type. If a single generic reference is retained for audit display, it must not be the only integrity or authorization relationship. A service-layer existence check alone is not a substitute for referential integrity under concurrent writes.

### 9.3 Remittance allocation and outstanding cash

Multiple remittance rows can point to one receipt. The physical schema must define whether a receipt may be remitted in parts. Until partial remittance is explicitly approved, require one full-amount acknowledged remittance per receipt. If partial remittance is later approved, use an allocation/locking model that guarantees cumulative acknowledged remittances never exceed the receipt amount and makes the remaining holder/balance explicit. A remittance row marked initiated but not acknowledged must not reduce outstanding cash.

### 9.4 Journal posting lifecycle

Separate draft construction from posting:

- Draft journal and draft lines may be edited only by the trusted posting service before posting.
- Posting validates account/currency compatibility, balanced debit/credit totals, source uniqueness, and all authorization/approval requirements in one transaction.
- A posted journal and its lines are immutable; only a linked reversal/adjustment journal may correct it.
- Add explicit journal state and `posted_at`; batch inclusion must reference posted journals only.

A row-level CHECK cannot guarantee a cross-row balance. The final implementation must serialize posting per journal and prevent concurrent line mutation during validation/posting.

### 9.5 Settlement line allocation and beneficiary ownership

A batch line must identify the typed beneficiary/account being settled, not only the source posting. Enforce that the source posting belongs to the same beneficiary/currency as the batch, or use an explicit allocation table with amount and typed destination account. Prevent the same posting amount from being paid twice across active or paid batches; if split settlement is approved, enforce cumulative allocation not greater than the source posting's unsettled balance under row locks.

### 9.6 Account chart and actor separation

Define which account owners are actual entities (shop, rider, platform legal entity) and which are internal clearing/revenue accounts with no user owner. Avoid forcing a fake `owner_user_id` on platform/clearing accounts. Define exact account identity uniqueness, allowed account codes, debit/credit normal balance and who may create/disable accounts. Require distinct initiator/approver/payer/recipient where policy demands it, with server-derived actor IDs and immutable audit.

## 10. Implementation gates

1. Product owner resolves the financial and custody policy decisions.
2. Review this logical schema against the final assignment/custody schema and existing order lifecycle.
3. Produce a table-by-table migration plan with exact FK, CHECK, uniqueness, append-only, and RLS definitions.
4. Obtain fresh explicit approval for Development DDL/migration. This document and command `6` do not authorize DDL.
5. Capture a Development snapshot and run read-only preflight; Production requires separate approval.
6. Implement server-side posting services and authorization before exposing any financial endpoint.
7. Verify CI on the exact commit, security tests, concurrency tests, ledger reconciliation, and browser/E2E workflows.
8. Merge only after full diff audit, exact-head CI Green, and explicit user approval.

## 11. Explicit non-actions

This proposal creates no database objects and changes no application behavior. No SQL, DDL, migration, grant, RLS policy, backfill, data repair, runtime privilege expansion, API activation, financial calculation, settlement, Production change, deployment, or merge was performed.
