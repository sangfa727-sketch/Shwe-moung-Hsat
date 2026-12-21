# RLS Implementation Blueprint — Security Boundaries and Testable Predicates

**Status:** Design only. No SQL, DDL, grants, RLS policies, backfill, runtime access expansion, or Production operation was performed.  
**Target for a future implementation:** Neon Development branch `br-cool-grass-bid0kcxw`, database `shwe_mong_hsat`.  
**Baseline audit:** `docs/RLS_POLICY_MATRIX_AND_MIGRATION_PREFLIGHT.md`  
**Related contract:** `docs/AUTHORIZATION_CONTRACT.md` and `docs/SHOP_MEMBERSHIP_SCHEMA_PROPOSAL.md`

## 1. Non-negotiable security boundary

The API must authenticate the Neon Auth JWT, derive the immutable user UUID from its verified `sub`, and authorize the requested action against current database state. A request body, URL parameter, header, localStorage value, JWT role claim, or frontend-selected shop is never sufficient proof of identity, membership, ownership, rider assignment, or permission.

Every business endpoint must:
1. Verify signature, issuer, expiry and UUID subject.
2. Resolve the target resource from the database; do not trust a client-supplied tenant key.
3. Resolve current global role and active shop membership/permissions from canonical tables.
4. Apply action-level authorization (not merely row visibility).
5. Execute all reads/writes in one bounded transaction using parameterized SQL.
6. Rely on RLS as a second database enforcement boundary.
7. Write required audit events atomically with the protected mutation.

Keep operational tables inaccessible to `smh_api_runtime` until the policy suite and API authorization suite pass. Do not enable operational endpoints incrementally without matching RLS coverage.

## 2. Transaction-local identity propagation: threat model

### Required connection behavior
- Begin a transaction for every authenticated database unit of work.
- Set the signed, short-lived identity envelope defined in `RLS_CONTEXT_INTEGRITY_DESIGN.md` with transaction-local semantics only (equivalent to `SET LOCAL` / `set_config(..., true)`); never use session-level settings on pooled connections.
- RLS predicates must consume only the subject returned by the database-side signature verifier. A raw subject GUC (including `app.user_id`) is untrusted and must never be used directly for authorization.
- Bind the verified subject and request correlation ID inside the signed envelope; overwrite transaction-local context on every protected transaction path.
- Commit/rollback before returning the connection to the pool.
- Add a pool-reuse test: request A as user A, then request B as user B on the same physical connection; B must never inherit A's context.
- Missing, empty, malformed, expired, invalidly signed, wrong-audience, or unknown-version context must deny access.

### Critical limitation — custom PostgreSQL settings are forgeable by the SQL role
A custom GUC is only a transport for the signed envelope; it is not itself proof of identity. A database role that can issue arbitrary SQL can generally set a custom setting to another value. Therefore:
- The database verifier must validate the envelope signature, expiry, audience, version, and subject before exposing identity to RLS predicates.
- The signing key must remain server-side and unavailable to `smh_api_runtime`; verifier key material and internals must be protected by narrow ownership and grants.
- Keep all SQL parameterized; never concatenate user-controlled SQL fragments.
- Expose no generic SQL execution endpoint.
- Restrict the Function runtime role to the minimum table/column/function privileges.
- Audit every SECURITY DEFINER function and revoke PUBLIC execution unless explicitly required.
- Test SQL-injection resistance separately; signed context does not make arbitrary SQL execution acceptable.

RLS is defense in depth, not a substitute for parameterized SQL, least privilege, or API action-level authorization.

## 3. Policy helper design constraints

Any helper used by policies must be:
- Small, deterministic, and limited to the exact predicate it implements.
- `SECURITY INVOKER` by default. Use `SECURITY DEFINER` only where policy recursion or narrowly scoped privilege access makes it unavoidable.
- Owned by a dedicated non-login, non-runtime owner where feasible; never by the Function runtime role.
- Configured with a fixed safe `search_path` (prefer schema-qualified object references).
- Explicitly revoked from PUBLIC and granted only to the required runtime role.
- Free of dynamic SQL and client-controlled object names.
- Tested for missing context, malformed UUID, revoked membership, suspended membership, and stale permission rows.
- Designed to avoid recursive policies (e.g. a policy on `shops` querying `shops` through the same policy). Use a carefully audited helper or a normalized membership relation instead.

Do not let a helper return broad role data or bypass row checks. Avoid caching effective permissions in long-lived JWT claims; resolve current membership status and permission grants for every sensitive request.

## 4. Canonical predicate catalogue

The following is a specification, not executable SQL. All `current_user_id` references mean the verified subject propagated by the trusted Function transaction.

| Resource | SELECT predicate | Write predicate / invariants |
|---|---|---|
| `profiles` | `user_id = current_user_id` | Own row only; immutable `user_id`; display name/phone allowlist only |
| `user_roles` | Own roles only where needed | No ordinary user writes; controlled provisioning API only |
| `role_requests` | Own request rows; Admin review through dedicated audited API | User may submit/update allowed draft fields only; user cannot set status, reviewer, or granted role |
| `customer_addresses` | `user_id = current_user_id` | Own rows only; immutable owner on update |
| `customer_favourite_shops` | `user_id = current_user_id` | Own rows only; target shop must satisfy allowed visibility |
| `shops` | Active owner/staff membership for private fields; separately defined published public projection | Owner membership + action permission; owner identity transfer only through controlled workflow |
| `menu_items` | Published public projection OR active membership on canonical `shop_id` | Membership + menu action permission; shop_id immutable except controlled move |
| `shop_menu_categories` | Same tenant rule as menu items | Membership + menu action permission; validate category/shop relationship |
| `orders` | Customer owns order OR active shop membership with `orders.read` OR exact assigned rider projection | Customer create binds customer to verified subject; shop status mutations require action grant; rider mutations limited to assigned delivery transitions |
| `order_items` | Through authorized parent order; child `shop_id` must match parent | Parent order must be writable for the actor; do not authorize from child row alone |
| `order_status_events` | Through authorized parent order and actor-specific safe projection | Append-only through controlled transition API; actor derived from verified subject |
| `order_rider_notes` | Exact assigned rider and parent order relationship; shop access only if explicitly allowed | Require order's current `rider_id` to equal note's rider and verified rider binding; no arbitrary note reassignment |
| `riders` | Rider's own record only when `riders.user_id = current_user_id`; shop access only to limited operational fields when needed | Linking/unlinking user identity only through controlled Admin provisioning; unlinked rider has no self-service access |
| `settlement_marks` | Deny by default | Deny runtime CRUD until polymorphic target is normalized or a strictly validated, audited database/API operation exists |
| `app_settings` | Explicit public-safe keys only | Platform-controlled settings API; no general user writes |
| `wards`, `shop_categories` | Public read if these are intentionally public reference data | Controlled maintenance only |
| `schema_migrations` | No application runtime access | Deployment/migration principal only |

Admin access must be action-specific and audited. Super Admin must use separate out-of-band governance and must not be granted access by a broad `is_admin()` predicate.

## 5. Table-specific integrity blockers

### 5.1 Shop ownership and memberships
- Preserve the existing capability for one owner to own multiple shops.
- A shop's `owner_user_id` must agree with its canonical active owner membership.
- Serialize ownership transfer and enforce the chosen single-active-owner invariant in one transaction.
- Staff permissions are per membership and per shop; no global `shop_staff` role.
- Revocation/suspension must take effect on the next request; do not rely on cached grants.
- Invitation tokens must be high entropy, single use, hashed at rest, expire, and be bound to the intended shop and invitee.

### 5.2 Orders and child resources
- Customer visibility is based on `orders.customer_user_id`, not email/phone.
- Shop visibility is based on active membership for `orders.shop_id`.
- Rider visibility requires both `orders.rider_id` to match the canonical rider row and `riders.user_id` to match the verified subject.
- `order_items` access always derives through its parent order; retain the composite `(order_id, shop_id)` integrity relationship.
- `order_status_events` access derives through the parent order; event actor identity is audit metadata, not tenant authority.
- State transitions must be enforced by the API/domain layer. RLS row visibility alone does not validate legal order-state transitions.

### 5.3 Rider notes
Current schema stores `order_id` and `rider_id` without a composite relationship proving that the rider is assigned to that order. Before enabling this resource:
- Add a validated composite relationship or equivalent transactional invariant in an approved schema change.
- Validate assignment at both read and write time.
- Prevent stale notes from remaining visible after rider reassignment unless an explicit audit policy allows historical access.

### 5.4 Settlement marks
Current `entity_kind/entity_id` polymorphism has no FK and can point to unrelated entities. Runtime access remains denied until a safer design is chosen:
- Preferred: normalize to typed nullable FKs (shop_id/rider_id) with a CHECK enforcing exactly one valid target, plus corresponding FKs; or
- Alternative: a narrow audited database function that validates entity kind, target existence, caller scope, and immutable audit fields in one transaction.
Do not write a generic policy that compares only `entity_id` to a caller-supplied UUID.

### 5.5 Rider identity
A nullable `riders.user_id` is not an identity. Only an exact, non-null mapping to the verified subject grants rider self-service. Duplicate mappings must remain impossible; unlinking/relinking requires controlled provisioning and audit.

## 6. API action matrix (must be enforced before SQL writes)

- Customer: create own order; read own order and customer-safe status projection; manage own addresses/favourites.
- Shop Owner: manage only shops with active owner membership; invite/revoke staff; manage explicit staff permissions; manage menu and shop orders within permitted actions.
- Shop Staff: only the exact shop memberships and permission keys granted to that membership; no cross-shop inference.
- Rider: read only assigned delivery work and safe order projection; update only allowed delivery transitions; add notes only for currently assigned orders.
- Admin: only explicit platform operations (e.g. role-request review) with audit trail; no implicit access to all customer/shop/rider PII.
- Super Admin: protected out-of-band provisioning and emergency controls; never public signup or self-elevation.

A pending or approved role request is not itself an operational grant. Approval must atomically provision the required role/resource/membership and audit event, or leave the request pending/failed without partial privilege.

## 7. Mandatory negative and positive test matrix

| Scenario | Expected result |
|---|---|
| No identity context | Deny all protected rows/writes |
| Malformed subject | Reject request before SQL |
| User A reads User B profile/address/favourites | Zero rows / denied write |
| Shop A owner or staff reads Shop B private data | Zero rows / denied write |
| Staff without `menu.write` modifies menu | Denied |
| Staff with permission on Shop A attempts Shop B action | Denied |
| Suspended/revoked membership reuses old session | Denied on next request |
| Pending role request attempts owner/rider API | Denied |
| Customer changes request status or role grant | Denied |
| Customer reads another customer's order | Zero rows |
| Rider reads unassigned order | Zero rows |
| Rider record has null `user_id` | No self-service access |
| Rider A adds note to order assigned to Rider B | Denied |
| Order child references a different shop | Constraint failure / denied |
| Caller guesses UUID for another tenant's child row | Denied through parent relationship |
| Caller forges custom GUC using arbitrary SQL | Must be treated as outside the GUC trust guarantee; SQL injection must be prevented and context-integrity mitigation documented |
| Reused pooled connection switches A → B | B sees only B-authorized rows |
| `RETURNING`, joins, aggregates, counts, exports, search and pagination | Same tenant boundary as direct SELECT |
| Admin calls an unapproved platform action | Denied and audited where appropriate |
| Runtime attempts DDL, role changes, policy changes, or privileged helper execution | Permission denied |

For each table, test SELECT, INSERT, UPDATE, DELETE and UPDATE/DELETE `USING` versus `WITH CHECK` behavior. Include `RETURNING`, nested joins, aggregate counts, bulk operations, conflict upserts, and error paths. Verify zero-row behavior does not leak whether a foreign UUID exists.

## 8. Rollout gates

1. Resolve the custom-GUC threat model and document the chosen context integrity boundary.
2. Finalize membership and permission schema; resolve ownership transfer and active-owner invariants.
3. Resolve `order_rider_notes` integrity and `settlement_marks` normalization/validation.
4. Create a disposable Development child branch or verified restorable snapshot.
5. Implement additive schema changes only after separate explicit approval.
6. Apply RLS and grants on the disposable branch; inspect owners, privileges, policies, function ACLs and FORCE RLS state.
7. Run database policy tests and API authorization/IDOR tests with at least two users, two shops, two staff memberships, and two riders.
8. Verify pooled connection reuse and role revocation immediately.
9. Verify real Neon Auth JWT integration and browser workflows.
10. Require CI Green for the exact implementation SHA and a complete diff/security review before any merge request is considered.
11. Keep Production untouched until a separate explicit Production approval.

## 9. Explicit non-actions

This blueprint does not authorize or perform:
- Any DDL/schema migration, including new tables, columns, constraints, indexes or functions.
- Any role/grant/revoke change or RLS enablement.
- Any backfill, data mutation, or operational API activation.
- Any Production branch operation.
- PR #14 merge or conversion out of Draft.

Obtain fresh, explicit approval before any Development schema or privilege mutation. Merge still requires the user's explicit approval command after exact-head CI Green and full diff audit.
