# Shop Membership and Permission Model — Single-Role Compatible Design Baseline

**Status:** Design baseline only. No DDL, grants, RLS, backfill, API activation, or Production operation.  
**Scope:** Shop Owner and Shop Staff authorization inside the single Shop App.  
**Prerequisites:** `AUTHORIZATION_CONTRACT.md`, `SHOP_MEMBERSHIP_SCHEMA_PROPOSAL.md`, `RLS_IMPLEMENTATION_BLUEPRINT.md`, `RLS_CONTEXT_INTEGRITY_DESIGN.md`.

## 1. Decisions that remove ambiguity

1. One account has exactly one active global application role. Customer, Shop Owner, Rider, Admin, and Super Admin are mutually exclusive. No account may combine Customer + Shop Owner, Customer + Rider, or any other pair of global roles.
2. A Shop Owner is externally recruited, signs up with their own email after Admin provides Shop App access, and receives the single Shop Owner role only after explicit Admin approval. Until then, the account has no Shop operational access.
3. Shop Staff are hired outside the app. Staff are not a public/global application role; any future Staff access is a separately approved shop-scoped membership with least-privilege grants, not a role combination.
4. Shop Owner authority is always scoped to a specific `shop_id` through one active owner membership. A global `shop_owner` role alone is never sufficient to authorize a shop request.
5. Shop Staff is not a global `user_roles` role. If staff access is later enabled, a staff user can have different permission grants in each shop, after a controlled invitation/approval process.
6. Each shop has exactly one active owner in the initial release. One Shop Owner account may own multiple shops. Co-ownership is explicitly out of scope until separately designed.
7. Owner capabilities are a fixed server-side policy, not editable rows in the staff permission table.
8. Staff start with zero permissions. If staff access is later enabled, the controlled process grants individual allowlisted actions; there are no wildcard, inherited, or implicit grants.
9. Admin and Super Admin are platform roles, never shop membership roles. Shop ownership never grants platform authority.
10. Every authorization decision uses current database membership and grant state. No long-lived JWT role claims or indefinite permission cache.
11. Unknown permission keys, membership states, role values, missing context, or inconsistent owner records deny access.

## 2. Membership lifecycle and invariants

### Membership roles and states

| Membership role | Meaning |
|---|---|
| `owner` | Single active owner authority for one shop, fixed by server policy |
| `staff` | Shop-scoped employee/member, authorized only by explicit grants |

| State | May access shop operations? | Transition authority |
|---|---:|---|
| `invited` | No | Owner creates invitation; intended user accepts |
| `active` | Yes, subject to role/grants | Authenticated acceptance or controlled owner/admin workflow |
| `suspended` | No | Owner or authorized platform operation |
| `revoked` | No | Owner or authorized platform operation |

- Unique `(shop_id,user_id)`; re-invitation reuses the row, while append-only events preserve prior lifecycle history.
- Membership user and shop IDs are immutable after creation. A wrong invite is revoked and a new invitation is created.
- A suspended/revoked user cannot reactivate their own membership.
- An owner cannot revoke or demote themselves through the ordinary staff-management path.
- Owner transfer is a separate atomic workflow: validate the target, lock the shop and both membership rows, deactivate old owner, activate new owner, update `shops.owner_user_id`, append audit events, commit. Any failure rolls back all changes.
- During compatibility, `shops.owner_user_id` must equal the one active owner membership's `user_id`. Mismatch denies owner-only operations and raises an integrity alert; never guess which value is correct.
- There is no public Shop Owner role request. Admin selects/recruits the candidate outside the app, provides Shop App access, and the candidate signs up using their own email. Admin approves the exact authenticated account UUID and approved shop; the transaction replaces the account's sole Customer role with Shop Owner and provisions the matching active owner membership. Before approval, the account has no Shop operational access.
- Shop approval is a separate transaction: lock and validate the pending shop and owner's eligibility, approve the shop, create exactly one active owner membership matching `shops.owner_user_id`, append audit events, then commit. Any failure rolls back both approval and membership. A shop must never become operational without its matching active owner membership.
- Approval of a Shop Owner request alone grants no access. Approval must atomically create/attach the shop and active owner membership under an audited workflow.

## 3. Canonical permission catalogue

Permission keys are stable API/domain actions, not UI tabs. The API owns this allowlist. Unknown keys are rejected at grant creation and authorization time.

### Shop profile and operating settings

| Permission | Effect |
|---|---|
| `shop.profile.read` | Read non-secret shop profile fields |
| `shop.profile.update` | Update allowlisted public/contact/profile fields |
| `shop.hours.update` | Change operating hours and temporary availability |
| `shop.status.update` | Pause/resume shop ordering, subject to platform restrictions |

### Menu and catalogue

| Permission | Effect |
|---|---|
| `menu.read` | Read private/draft menu data for this shop |
| `menu.create` | Create menu items/categories within this shop |
| `menu.update` | Update allowed fields of existing items |
| `menu.archive` | Archive/unpublish items; no hard delete of order-referenced records |

### Orders

| Permission | Effect |
|---|---|
| `orders.read` | Read shop orders and shop-safe customer/order fields |
| `orders.accept` | Accept an eligible incoming order |
| `orders.reject` | Reject an eligible order with a reason |
| `orders.prepare` | Move an accepted order into preparation |
| `orders.mark_ready` | Mark a prepared order ready for pickup |


Staff must not receive rider-only delivery transitions, settlement operations, or unrestricted customer PII access through `orders.read`. API projections must minimize phone/address exposure by workflow necessity. The current domain state machine defines `cancel` as customer-only while an order is still `pending`; it is not a Shop Staff or Shop Owner action and must not be granted through this catalogue.

### Staff administration

| Permission | Effect |
|---|---|
| `staff.read` | View limited staff list and membership status |
| `staff.invite` | Invite a staff member with zero initial grants |
| `staff.permissions.manage` | Grant/revoke allowlisted staff permissions within delegation rules |
| `staff.suspend` | Temporarily suspend a staff membership |
| `staff.revoke` | Revoke a staff membership |

Staff cannot manage their own grants, invite staff, suspend/revoke others, or transfer ownership, regardless of other grants. Only an owner may delegate the staff-management permissions; a staff user cannot delegate permissions to another staff user.

### Reports

| Permission | Effect |
|---|---|
| `reports.read` | Read shop-scoped operational summaries, excluding platform-wide data |

Report endpoints must apply the same shop scope to aggregates, counts, exports, and date filters. Financial settlement reports are not included in this permission.

### Explicitly excluded from staff grants

- Settlement close/mark/reconciliation, payout/bank details, platform billing, refunds/payment capture, tax configuration, platform settings, user role grants, Admin/Super Admin operations, ownership transfer, cross-shop access, and unrestricted customer PII export.
- These actions require separate domain workflows and/or platform-controlled authorization. Do not add a permission key merely to expose a UI control.

## 4. Owner fixed policy

An active owner membership receives the fixed shop-operating policy for that exact shop:
- Read/update shop profile and hours; pause/resume subject to platform rules.
- Full shop menu management.
- Accept/reject eligible pending orders and move accepted orders through preparation and ready states, subject to the existing order state machine. The current `cancel` transition is customer-only; rider delivery transitions belong to the Rider authorization model.
- Invite, inspect, grant/revoke permissions for, suspend, and revoke staff in that shop.
- Read shop-scoped operational reports.

Owner authority does **not** include:
- Platform Admin or Super Admin actions.
- Other shops unless the user has a separate active owner membership there.
- Rider identity reassignment or delivery assignment outside the controlled rider workflow.
- Settlement/payout mutation, platform billing, unrestricted refunds, or platform-wide customer data.
- Bypassing API business rules or database constraints.

Owner policy is implemented server-side as a fixed allowlist and is not represented as editable staff grant rows. A permission change by staff cannot reduce or elevate the owner's fixed policy.

## 5. Default staff profiles (optional UI presets, not authorization roles)

The product may offer convenience presets during invitation, but the database stores explicit permission rows and the API checks each permission individually.

| Preset label | Initial grants |
|---|---|
| Order Operator | `orders.read`, `orders.accept`, `orders.reject`, `orders.prepare`, `orders.mark_ready` |
| Menu Editor | `menu.read`, `menu.create`, `menu.update`, `menu.archive` |
| Shop Assistant | `shop.profile.read`, `menu.read`, `orders.read` |
| Report Viewer | `reports.read` |

- Presets are opt-in; default remains no grants.
- Preset selection expands into explicit grant rows at invite/update time.
- Owner can remove individual grants after selecting a preset.
- Preset names never appear in JWT claims and never bypass per-action authorization.
- Do not include staff-management, settlement, payment, or customer-export permissions in presets.

## 6. Delegation and mutation rules

- Only an active owner of the target shop may invite, grant/revoke staff permissions, suspend/revoke memberships, or transfer ownership.
- The API derives the actor from the verified identity context and derives the shop from the target membership/resource.
- Permission keys must be a subset of the server-owned catalogue and the actor's delegation allowlist.
- Owner cannot grant platform permissions or permissions excluded from the catalogue.
- Staff cannot modify their own grants or membership state.
- Grant/revoke operation and corresponding append-only audit event occur in one transaction.
- Concurrent grant/revoke and membership-state changes lock the membership row and use a version check to prevent lost updates.
- Revocation/suspension takes effect on the next request. Authorization is read from current DB state; do not accept stale client permission snapshots.
- Bulk changes must validate every target membership and every key before any mutation; all-or-nothing transaction.

## 7. Resource and data projection boundaries

### Existing order-state machine compatibility (code-reviewed)

The current `lib/order-logic.ts` defines shop-side transitions as `pending → accepted` (accept), `pending → rejected` (reject), `accepted → preparing`, and `accepted|preparing → ready`. If a rider has already been assigned, marking ready moves the effective status to `assigned`. The `cancel` action is currently valid only from `pending` and is documented as customer cancellation; it must not be exposed as a staff/owner permission. Rider delivery states (`assigned`, `picked_up`, `delivery_failed`, `delivered`) require a separate Rider policy and assignment validation. Auto-cancel of expired pending orders is a system process, not a staff permission.

The permission names `orders.prepare` and `orders.mark_ready` map to the existing `preparing` and `ready` domain transitions respectively. Any future change to this state machine requires a matching authorization and regression-test update.

## 7. Resource and data projection boundaries

- Resolve canonical `shop_id` from the database using the target resource. Never trust request body/query shop ID alone.
- A membership in Shop A cannot authorize Shop B even if the user owns both; each request is evaluated against the resolved target shop.
- `orders.read` grants only shop-safe order projection. Customer contact/address fields are revealed only when necessary for fulfillment and only to the roles/actions that need them.
- Child resources (`order_items`, status events, rider notes) inherit access through the canonical parent order and its shop.
- Menu and shop profile public projections are separate from private staff/owner projections.
- Staff permission grants do not create rider access, platform admin access, or settlement access.
- Counts, search, pagination, exports, notifications, realtime subscriptions, and background jobs must apply the same tenant and permission checks.

## 8. Audit requirements

Append-only audit events are required for:
- Invitation created, accepted, expired, revoked.
- Permission grant/revoke (include exact keys, never tokens).
- Membership suspended/reactivated/revoked.
- Owner transfer initiated/completed/failed.
- Shop ownership/profile status changes that affect ordering.
- Admin override or emergency access.

Each event records actor, target, shop, membership, event type, timestamp, request ID, outcome, and reason where appropriate. Do not store raw invitation tokens, passwords, access tokens, signing keys, or unnecessary customer PII. Audit event and protected mutation commit atomically. Runtime cannot update/delete historical audit events.

## 9. Required test cases

### Positive
- Owner A can manage Shop A; same owner can separately manage Shop B only with its own active owner membership.
- Staff A with `orders.read` can read Shop A orders but cannot accept/reject/prepare them.
- Staff A with `menu.update` can update Shop A menu but cannot create/archive unless separately granted.
- A Customer account cannot simultaneously be Rider, Shop Owner, Staff, Admin, or Super Admin. Any future Staff access must be a controlled shop-scoped membership attached to a separately approved Staff access identity; it must not create a second global application role.
- Owner can revoke a staff grant and the next request is denied.

### Negative
- Shop A owner/staff changes path, query, body, nested resource ID, or shop ID to target Shop B: deny.
- Staff with no grants: deny all private shop operations.
- Staff with `orders.read` attempts an order mutation: deny.
- Staff attempts to grant self/another staff member permissions: deny.
- Staff attempts to invite, suspend, revoke, or transfer owner: deny.
- Suspended/revoked/invited membership attempts access: deny.
- Owner attempts platform Admin/Super Admin action: deny.
- Owner membership and `shops.owner_user_id` disagree: deny and alert.
- Duplicate/concurrent invitations or approvals: idempotent; no duplicate active memberships.
- Revocation races with in-flight mutation: serialize/re-check before commit; no mutation after revocation wins.
- Aggregates, exports, notifications and child records cannot leak cross-shop data.
- Unknown or deprecated permission key: deny.

## 10. Migration and implementation order (not executed)

1. Product workflow review of order-state transitions and fields each staff action may change.
2. Confirm this catalogue and the one-active-owner policy.
3. Finalize membership, grants, append-only events and hashed invitation schema.
4. Design signed context verifier and RLS predicates using current membership rows.
5. Create disposable Development branch/snapshot and rehearsal plan.
6. Obtain explicit approval for additive Development DDL before any schema mutation.
7. Implement schema and API authorization while operational runtime grants remain closed.
8. Implement and test RLS, API dual enforcement, IDOR and pooled connection isolation.
9. Implement owner/staff invitation and revocation flows with audit.
10. Complete real Auth and browser E2E; require exact-head CI Green and full diff/security audit.
11. Production rollout requires a separate explicit approval.

## 11. Explicit non-actions

This design does not authorize or perform schema migrations, DDL, grants/revokes, RLS enablement, backfills, runtime access expansion, API activation, Production changes, or PR merge. Existing working features and user-created data must be preserved. No shop/user membership is inferred from demo fixtures, localStorage, names, phone numbers, or role requests.
