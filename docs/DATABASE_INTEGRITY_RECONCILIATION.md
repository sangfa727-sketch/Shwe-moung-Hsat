# Database Integrity Reconciliation — Rider, Order, Settlement

**Status:** Read-only audit and design proposal. No DDL, grants, RLS, data repair, API activation, Production access, or merge was performed.

**Audited refs**
- Repository branch: `feat/neon-backend-foundation`
- Migration files: `db/migrations/0001_core_schema.sql`, `db/migrations/0002_role_registration_requests.sql`
- Development Neon branch: `br-cool-grass-bid0kcxw`
- Database: `shwe_mong_hsat`
- Project: `steep-hill-42532956`
- Production branch was not queried for application data or changed.

## 1. Scope and evidence boundary

The two committed SQL migration files were fetched from the feature branch. The corresponding Development tables were inspected using PostgreSQL catalog-backed table descriptions. The table definitions below are therefore confirmed for the inspected Development branch and are consistent with the committed core migration for the listed objects.

At inspection time, the listed operational tables reported **0 bytes of table data** (their indexes still occupy space). This is only a Development-branch observation at that time; it says nothing about Production data, browser LocalStorage, backups, or later writes.

This is a schema/constraint audit, not a full application-data reconciliation. No Production schema or Production rows were inspected.

## 2. Table-by-table baseline

| Table | Confirmed current integrity | Risk |
|---|---|---|
| `shops` | `owner_user_id` is NOT NULL and FK → `profiles(user_id)`; indexed but not unique. Multiple shops per owner are allowed. | Low for referential integrity; authorization still requires canonical shop membership/owner checks. |
| `riders` | `user_id` is nullable, UNIQUE, FK → profiles with ON DELETE RESTRICT. Multiple unlinked rider rows are allowed; one user cannot link to multiple rider rows. | High: NULL/unlinked, inactive, or stale rider rows must never authenticate as a Rider. |
| `orders` | `rider_id` nullable FK → `riders(id)` ON DELETE RESTRICT; status has an allowlist CHECK. There is no CHECK tying status to rider_id or assignment timestamps. | High: assignment state can become internally inconsistent even though the referenced rider exists. |
| `order_items` | Composite FK `(order_id, shop_id)` → `orders(id, shop_id)`; composite menu FK `(menu_item_id, shop_id)` → `menu_items(id, shop_id)`. Quantity and unit price checks exist. | Lower cross-shop mismatch risk. Keep parent-derived tenant authorization; do not trust child-supplied shop IDs. |
| `order_status_events` | FK `order_id` → orders; nullable `actor_user_id` FK → profiles; status allowlist includes `unassigned`. No constraint proves event actor was authorized for that transition; no DB-level append-only protection. | High for audit integrity if direct writes are later enabled. |
| `order_rider_notes` | Independent FKs: `order_id` → orders and `rider_id` → riders. No constraint ties that rider to that order or an assignment episode. | Critical: a valid rider can be paired with an unrelated order. Keep this API/table unavailable to runtime until resolved. |
| `settlement_marks` | `entity_kind` CHECK is shop/rider; `entity_id` UUID has no FK; `marked_by` FK → profiles. Composite PK is (date, kind, entity). | Critical: a mark can reference a nonexistent or wrong-kind entity. Keep runtime access unavailable. |

### Additional confirmed details

- `orders` status CHECK permits: pending, accepted, preparing, ready, assigned, picked_up, delivered, delivery_failed, rejected, cancelled.
- The SQL does not constrain `assigned`/ `picked_up` to a non-null `rider_id`, nor does it require `rider_id` to be null for all non-assigned states. These invariants need explicit lifecycle rules before schema/API activation.
- `orders.rider_id` references a rider row, not a user identity. Authentication must resolve the verified Neon Auth subject to exactly one active, linked rider row; never accept a rider ID from the client as identity.
- Existing application logic permits early Rider assignment while an order is accepted/preparing. When the shop later marks the order ready, the effective order status becomes assigned. Do not introduce a ready-only assignment restriction without a product decision and regression tests.
- Current application order transitions include shop actions pending→accepted/rejected, accepted→preparing, accepted/preparing→ready; cancellation is customer-only while pending. Rider delivery transitions are separate and must not be granted to shop staff.
- `order_items` composite keys already prevent a child order item from claiming a different shop than its parent order.
- `order_status_events.actor_user_id` uses ON DELETE SET NULL. This preserves the event but can remove actor attribution; account-deletion/audit-retention policy must explicitly accept or replace that behavior.

## 3. Integrity remediation design — not implemented

### 3.1 Rider identity and lifecycle

1. Resolve Rider identity only from the verified JWT subject → profile → one canonical `riders.user_id` row.
2. Require `user_id IS NOT NULL`, exactly one matching rider, `is_active = true`, and any required operational status. Online/offline is assignment eligibility, not proof of identity.
3. Keep unlinked/inactive/suspended riders denied. Do not match by name or phone.
4. Admin provisioning and account linking must be atomic, audited, and protected from public registration.
5. Keep the unique user mapping. Before any future NOT NULL decision, determine whether the business needs pre-provisioned/unlinked rider records; do not remove nullable support without that decision.

### 3.2 Order assignment consistency

Define the business invariant before writing a migration. Candidate invariant:
- `rider_id IS NOT NULL` only while an assignment is active or retained as an explicit delivery outcome/history.
- `assigned_at` is set atomically with assignment and cleared/retained according to a documented unassignment policy.
- `picked_up_at` is set only on the assigned→picked_up transition.
- Delivered/failed/cancelled/rejected outcomes have consistent terminal timestamps and rider attribution.
- Reassignment locks the order row, validates the current status and rider eligibility, revokes the previous rider's access immediately, assigns the new rider, and appends an audit event in one transaction.

Do not add a simple CHECK until the exact semantics of `rider_id` after delivered, delivery_failed, and unassigned are settled. A lifecycle trigger or transaction-controlled API may be more appropriate than an over-restrictive CHECK.

### 3.3 Rider notes — blocking integrity decision

Two valid product models exist; choose one before DDL:

- **Current-assignment-only notes:** enforce a composite relationship from notes `(order_id, rider_id)` to the order's `(id, rider_id)`, with a corresponding unique key on the parent. This means changing the order's rider may be blocked while notes exist unless history is migrated or modeled separately.
- **Assignment-episode notes (recommended if reassignment/history is required):** introduce a canonical assignment record with its own ID, order ID, rider ID, assigned/unassigned timestamps and actor. Notes reference that assignment ID, not a free pair of IDs. Each assignment episode remains attributable after reassignment.

In either model, API authorization must confirm the verified rider owns the relevant active/eligible assignment episode. Notes are not enabled merely because both independent FKs pass.

### 3.4 Status event audit integrity

- Insert the event and update the order in the same transaction.
- Derive actor identity from the verified request context; never accept `actor_user_id` from request JSON.
- Validate actor role, shop membership, rider assignment, and allowed transition at the server boundary.
- Restrict direct UPDATE/DELETE of historical events; use append-only insert through a narrow API/database routine.
- Decide whether system events use a dedicated actor kind/system principal rather than nullable actor IDs.
- Ensure event status records the actual resulting order status. Current in-memory early assignment behavior records the ready transition in history while effective status becomes assigned; the persistence mapping must deliberately preserve or correct this semantic without creating misleading event history.

### 3.5 Settlement target integrity

Do not enable `settlement_marks` for the runtime role while `entity_id` remains an unchecked polymorphic UUID.

Preferred future model: replace the polymorphic target with typed, FK-backed shop and rider settlement references (or separate shop/rider settlement tables), preserving the date uniqueness rule and audit actor. If a compatibility view is needed, make it read-only and derive its union from the normalized tables.

Alternative only if normalization is not feasible: a narrow SECURITY DEFINER routine with fixed search_path, strict entity-kind-specific existence/eligibility checks, transaction-scoped authorization, no dynamic SQL, revoked PUBLIC execute, and immutable audit. This is weaker and requires dedicated adversarial tests. Do not expose generic direct INSERT/UPDATE to the runtime role.

## 4. Safe migration and reconciliation sequence

No migration SQL is authorized by this document. A future implementation must be a separately approved Development-only change and follow this order:

1. **Freeze baseline:** capture current Development schema, migration ledger, row counts, constraints, indexes, and backup/snapshot recovery point.
2. **Preflight:** read-only checks for orphaned references, duplicate rider-user mappings, null rider links, status/timestamp inconsistencies, notes whose rider does not match the order assignment, settlement targets missing from the correct entity table, and events with missing/invalid actor attribution.
3. **Choose semantics:** approve Rider assignment history, note assignment-episode model, terminal-order rider retention, event actor model, and typed settlement target design.
4. **Additive schema first:** introduce new assignment/settlement structures and supporting unique keys/indexes without dropping old columns/tables.
5. **Backfill:** only after reviewed deterministic mapping; ambiguous or mismatched rows go to a quarantine/review report, never auto-guess.
6. **Dual-read/controlled write:** validate new records and compare old/new representations before cutover.
7. **Enforce constraints:** add validated FKs/checks only after preflight returns zero unresolved violations.
8. **Authorization/RLS:** implement API and RLS together; do not grant runtime operational table access ahead of complete tenant isolation.
9. **Verification:** test concurrent assignment/reassignment, revocation, order state transitions, notes across reassignment, settlement wrong-kind IDs, and connection-pool identity isolation.
10. **Rollback:** preserve old data and compatibility path until verification passes; rollback must not silently delete events, notes, settlement history, or user-created records.

### Read-only preflight query concepts

The eventual migration review should include queries equivalent to:
- Riders: linked rows with missing profiles; duplicate `user_id` groups (expected zero under the unique index); null-linked row count.
- Orders: assigned/picked-up states with NULL rider; rider IDs whose rider is inactive or unlinked; assignment timestamps inconsistent with status; terminal statuses with unexpected assignment state.
- Notes: join notes→orders and identify rider mismatch; also identify notes for unassigned orders.
- Events: compare event history with order state/timestamps; identify actor IDs lacking valid profiles (FK should prevent this absent disabled constraints).
- Settlements: left join `entity_kind='shop'` to shops and `entity_kind='rider'` to riders; report missing targets and kind/target mismatch.
- Shop ownership: verify every shop owner profile exists; do not assume owner_user_id is unique.

These are audit queries only; do not execute repair UPDATE/DELETE statements as part of preflight.

## 5. Required security and regression tests

- Rider A cannot read or mutate Rider B's order, notes, or assignment history by changing IDs.
- A Rider with NULL/unlinked/inactive mapping is denied.
- A valid rider row cannot be paired with an order outside its assignment episode.
- Reassignment revokes old Rider access in the same transaction and immediately on subsequent requests.
- Two concurrent Admin assignment requests cannot leave two active assignments.
- Shop Staff can only access orders for shops where current membership and the specific permission allow it; Staff cannot perform Rider delivery transitions or customer cancellation.
- Customer can only read/cancel their own eligible orders; customer-supplied rider/shop/user IDs never widen access.
- Order item parent/shop composite integrity remains enforced.
- Notes retain correct attribution across reassignment and deletion attempts.
- Event actor/status cannot be forged by clients; history is append-only.
- Settlement marks reject nonexistent shops, nonexistent riders, wrong-kind IDs, duplicate date/entity entries, and unauthorized actors.
- Connection pool reuse does not leak identity or shop context between requests.
- RLS tests cover SELECT, INSERT, UPDATE, DELETE, RETURNING, joins, aggregates, bulk operations, and upserts.
- Legacy localStorage and existing order workflow regressions are tested before frontend cutover.

## 6. Explicit non-actions and blockers

- No SQL DDL, migration, constraint, index, trigger, function, grant, RLS policy, backfill, or data repair was executed.
- No runtime operational-table access was expanded.
- No Production branch/schema/data was modified or used as evidence.
- No business API was activated.
- No PR merge was performed.

**Blocking decisions before implementation:** assignment-history model; whether notes are current-assignment-only or assignment-episode records; Rider retention on terminal orders; event actor/system principal semantics; normalized settlement table design.