# RLS Policy Matrix and Development Migration Preflight

**Status:** Read-only audit and design artifact. No DDL, grants, RLS changes, backfill, or Production operation was performed.  
**Audit target:** Neon Development branch `br-cool-grass-bid0kcxw`, database `shwe_mong_hsat`.  
**Production branch:** `br-icy-hat-bipluov4` — not modified.

## 1. Evidence collected

Read-only inspection on 2026-12-20 established:

- Development branch is READY, non-default, and currently unprotected.
- Development contains the Neon Auth schema and 18 application tables:
  `app_settings`, `customer_addresses`, `customer_favourite_shops`, `menu_items`, `order_items`, `order_rider_notes`, `order_status_events`, `orders`, `profiles`, `riders`, `role_requests`, `schema_migrations`, `settlement_marks`, `shop_categories`, `shop_menu_categories`, `shops`, `user_roles`, `wards`.
- A read-only query as the privileged schema owner returned `shops = 0` and `shops.owner_user_id IS NULL = 0` in Development. This means there are currently no Development shop rows to backfill; it says nothing about future production or local browser data.
- A read-only query as `smh_api_runtime` against `public.shops` failed with PostgreSQL permission denied. This is the expected deny-by-default result, not an application bug.
- The schema comparison against the Production branch showed a large diff including the Development Auth schema, application schema, helper function and grants. Treat the Development branch as a separate implementation environment; do not assume Production has the Development schema or manually provisioned runtime grants.
- Existing runtime access remains intentionally narrow: profile and role-request columns plus read-only user_roles; operational shop/order tables remain inaccessible.
- Earlier security inspection found no application RLS policies in Development. The runtime role has no BYPASSRLS and is not an owner of protected application tables.

## 2. RLS policy principles

1. Enable RLS on each tenant-owned or user-owned table before granting runtime access.
2. Use `FORCE ROW LEVEL SECURITY` for protected tables where supported by the migration/ownership model, and ensure the runtime role is neither table owner nor BYPASSRLS.
3. Resolve the authenticated user from trusted Function code only. A client-supplied `user_id`, `shop_id`, `rider_id`, or role is never authorization evidence.
4. Set identity context transaction-locally inside the same database transaction as the queries; do not use session-level state with pooled connections.
5. Missing, malformed, or stale context means deny. Do not use permissive fallback values.
6. Apply API authorization and RLS together. RLS is a second enforcement boundary, not a substitute for action-level business rules.
7. Child tables inherit tenant authorization through their canonical parent row. Never trust a duplicated client-provided tenant key.
8. Keep role/permission resolution current on every sensitive request; do not put long-lived staff grants in JWT claims or cache them indefinitely.
9. Avoid policy recursion. If a SECURITY DEFINER helper is unavoidable, constrain owner, fixed search_path, SQL surface, EXECUTE grants, and returned information.
10. Public shop/menu reads, if later required, must be explicit narrowly-scoped policies for approved and published records; do not grant broad SELECT to anonymous clients.

## 3. Proposed table policy matrix

The table below describes the future policy intent. It is not an instruction to enable any policy now.

| Table | Customer | Shop Owner | Shop Staff | Rider | Platform Admin |
|---|---|---|---|---|---|
| profiles | Own row | Own row | Own row | Own row | Audited, narrow support only |
| user_roles | Own read if needed; no writes | Same | Same | Same | Controlled provisioning only |
| role_requests | Own read/create/update draft fields | Same | Same | Same | Review through dedicated audited API |
| customer_addresses | Own rows only | Own rows only | Own rows only | Own rows only | Audited support only |
| customer_favourite_shops | Own rows only | Own rows only | Own rows only | Own rows only | Audited support only |
| shops | Approved public fields only | Active owner membership for that shop | Explicit shop permission | No private access | Explicit audited platform policy |
| menu_items | Approved published items only | Own active shop | Per-shop menu permission | No private access | Explicit audited platform policy |
| shop_menu_categories | Approved public subset only | Own active shop | Per-shop menu permission | No private access | Explicit audited platform policy |
| orders | Own customer orders | Own active shop | `orders.read` plus action grants | Assigned rider orders only | Explicit audited platform policy |
| order_items | Through own order | Through owner-authorized shop order | Through staff-authorized shop order | Only assigned delivery-safe subset | Explicit audited platform policy |
| order_status_events | Own order, customer-safe event projection | Own shop order | Own shop order + action permission | Assigned order, rider-safe events | Explicit audited platform policy |
| order_rider_notes | No access unless customer-safe projection exists | Only if business policy permits | Only if business policy permits | Own assigned order notes | Explicit audited platform policy |
| riders | Public/limited profile only if needed | No general rider PII | No general rider PII | Own rider record | Explicit audited platform policy |
| settlement_marks | No | No direct table access | No | No | No direct table access; future financial operations only through a separately authorized, audited workflow after typed target validation |
| app_settings | Public-safe subset only | No | No | No | Controlled admin policy |
| wards | Public read if needed | Public read | Public read | Public read | Controlled maintenance |
| shop_categories | Public read | Public read | Public read | Public read | Controlled maintenance |
| schema_migrations | No | No | No | No | Deployment role only |

**Important:** Admin and Super Admin must not receive blanket implicit access through a catch-all policy. Define individual platform actions, audited access, and emergency break-glass controls separately. Super Admin should require stronger out-of-band governance than ordinary Admin.

## 4. Tenant relationship coverage

RLS must cover the full relationship chain, not just the parent table:

- `shops`: owner/membership relationship.
- `menu_items`, `shop_menu_categories`: canonical `shop_id` → `shops`.
- `orders`: customer ownership OR active shop membership OR rider assignment, according to action.
- `order_items`: `order_id` and `shop_id` must agree with the parent order; current composite FK helps maintain parent consistency.
- `order_status_events`: derive access through `order_id` → `orders`; actor identity alone is not sufficient.
- `order_rider_notes`: derive access through both assigned order and rider identity; do not rely only on note.rider_id.
- `settlement_marks`: legacy-only and denied to all application runtime roles. Its `entity_kind/entity_id` is polymorphic and `entity_id` has no FK; `marked_by` alone is not a tenant boundary. Do not grant direct CRUD to Owner, Staff, Rider, Customer, or ordinary Admin. Any future financial operation must use a separate narrowly scoped, audited workflow after typed target validation/normalization; see `RLS_IMPLEMENTATION_BLUEPRINT.md` and the financial ledger proposal.
- `customer_addresses` and `customer_favourite_shops`: enforce `user_id = verified subject` for all CRUD operations.
- `riders`: enforce `riders.user_id = verified subject` for rider self-service and assignment-specific access for delivery data.

## 5. Migration preflight checklist

### Schema and ownership
- [x] Confirm Development branch ID and database.
- [x] Enumerate Development application tables.
- [x] Confirm no Development shop rows exist at audit time.
- [x] Confirm runtime role cannot SELECT operational shops.
- [ ] Capture exact columns, checks, indexes, FK and trigger definitions for every table in the RLS rollout.
- [ ] Verify table owners, sequences, function owners, default privileges and grants after each proposed migration.
- [ ] Inspect all `shops.owner_user_id` references in application code and existing browser-state migration paths.
- [ ] Define whether one active owner per shop is an enforceable invariant and how transfer is serialized.

### Data integrity
- [x] Development shops count = 0 at audit time; no shop-owner backfill can be validated against actual shop rows yet.
- [ ] Before any future backfill, count null owners, orphaned owner references, duplicate owners, pending/rejected shop states and owner-role mismatches.
- [ ] Identify and quarantine ambiguous records; never infer ownership from localStorage, demo fixtures, names, phone numbers, or role requests.
- [ ] Verify profile and Neon Auth UUID referential integrity.
- [ ] Verify order children agree with parent shop/order and rider assignments.
- [ ] Use a real, explicitly designated Development test account only after safe account creation; do not expose real customer data in tests.

### Runtime and RLS
- [x] Confirm runtime role is denied access to operational shops by current grants.
- [ ] Verify role attributes and grants on the exact Development branch immediately before migration.
- [ ] Design transaction-local identity propagation and test pooled-connection reuse across two different users.
- [ ] Build policy tests for no-context, invalid-context, cross-user, cross-shop, inactive membership, revoked membership, staff permission absent/present, customer order ownership, rider assignment and platform-admin action allowlists.
- [ ] Test direct SELECT, INSERT, UPDATE, DELETE, RETURNING, nested joins, count, aggregate, search, export and child-resource IDOR paths.
- [ ] Verify runtime role cannot bypass RLS, alter policies, create objects, assume privileged roles, or execute unapproved SECURITY DEFINER functions.
- [ ] Ensure audit rows are written atomically with membership and permission mutations.

### Recovery and rollout
- [ ] Create a separate disposable Development child branch or verified restorable snapshot before DDL.
- [ ] Test migration apply and rollback on the disposable branch first.
- [ ] Capture before/after schema, grants, policies, row counts and representative workflow results.
- [ ] Keep operational API endpoints disabled until API and RLS checks both pass.
- [ ] Require CI Green on the exact implementation SHA and browser E2E before enabling a resource family.
- [ ] Production changes require a separate explicit approval.

## 6. Current blockers and decisions

1. No Development shop records exist at this audit time, so owner membership backfill and real shop-tenant tests need controlled test fixtures or a designated test account.
2. Current runtime cannot access operational tables. This is a safe boundary and must remain until complete RLS + API authorization is ready.
3. Development schema and runtime grants are not fully reproducible from committed migrations. Provisioning documentation/setup must be reconciled before repeatable environments can be trusted.
4. Current role request flow does not provision shops or memberships. Approval and provisioning must be atomic and audited.
5. The proposal's initial “exactly one active owner” invariant needs an explicit product decision if co-ownership is ever required.
6. `settlement_marks` tenant relationship requires detailed schema inspection before a final policy can be authored.

## 7. Approval boundary

This document authorizes no schema change, role/grant change, RLS enablement, data backfill, runtime access expansion, API endpoint activation, Production operation, or PR merge. It is a read-only policy and preflight design record. Obtain separate explicit approval before any Development DDL or privilege mutation.


## 8. Additional table-level findings from read-only schema inspection

The following findings refine the RLS implementation plan:

- `shops.owner_user_id` is NOT NULL and references `profiles(user_id)`; there is an index but no uniqueness constraint, so the current schema permits one owner to own multiple shops. The proposed membership design must preserve that multi-shop capability.
- `orders` has canonical `shop_id`, `customer_user_id`, and nullable `rider_id`. Its `(id, shop_id)` unique key supports the composite child FK in `order_items`. Customer, shop-member and rider access must be separate policy predicates.
- `order_items` has a composite FK to `orders(id, shop_id)`, which prevents a child item from claiming a different shop from its order. RLS must still authorize through the parent order.
- `order_rider_notes` stores both `order_id` and `rider_id`, but those columns are not constrained together. A future migration should consider a composite relationship or a transactional integrity check so a note cannot pair an order with an unrelated rider.
- `order_status_events` links only to `order_id`; derive tenant access through the order. The actor column is nullable and must not be treated as the tenant key.
- `riders.user_id` is nullable and unique. Rider self-service must require a non-null exact user binding; unlinked rider records must not authenticate or inherit access.
- `settlement_marks` is polymorphic: `entity_kind` is shop/rider and `entity_id` has no FK. This is a high-risk authorization edge. Do not enable runtime access until a safe shop/rider-specific validation path is implemented, preferably normalized typed foreign keys or a tightly controlled SECURITY DEFINER function with strict validation and audit.
- `customer_addresses` and `customer_favourite_shops` have explicit user ownership columns and can use straightforward verified-subject equality policies, with public shop visibility handled separately.
- The inspected Development operational tables report 0-byte table data at the time of inspection. The earlier shop count query returned zero. These are Development-only observations, not evidence about Production or users' browser-local data.

These constraints must be reflected in the final SQL policy design and tests. No schema change is proposed or applied by this supplemental inspection.
