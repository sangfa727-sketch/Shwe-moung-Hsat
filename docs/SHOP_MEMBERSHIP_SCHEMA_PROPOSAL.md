# Shop Membership and Permission Schema Proposal

**Status:** Proposal only — no database changes authorized or performed.  
**Target:** Development-first Neon PostgreSQL implementation. Production remains out of scope.  
**Prerequisites:** Authorization Contract and Role/Tenancy Security Design.

## 1. Design decisions

1. Keep one Neon Auth identity and one application database.
2. Treat a shop membership as the authoritative link between a user and a shop.
3. Treat Shop Owner and Shop Staff as shop-scoped membership roles. A global `user_roles` entry alone never authorizes access to a shop.
4. Keep Admin as a separately provisioned platform role. Super Admin must use a stricter controlled provisioning path and must not be assignable through public APIs.
5. Store staff grants per membership, not per user. The same person may have different grants in different shops.
6. Default deny. Unknown role, permission, membership status, missing identity context, and malformed records deny access.
7. Keep the existing `shops.owner_user_id` during a compatibility period; require it to agree with exactly one active owner membership for that shop.
8. Do not infer memberships from localStorage, demo fixtures, role request records, or client-supplied IDs.

## 2. Proposed logical tables

### 2.1 `shop_memberships`

| Column | Proposed type | Purpose |
|---|---|---|
| id | uuid PK | Stable membership identity |
| shop_id | uuid FK shops(id) | Tenant boundary |
| user_id | uuid FK profiles(user_id) | Member identity |
| membership_role | text CHECK owner/staff | Shop-scoped role |
| status | text CHECK invited/active/suspended/revoked | Membership lifecycle |
| invited_by | uuid nullable FK profiles(user_id) | Invitation actor |
| activated_at | timestamptz nullable | Acceptance/activation time |
| suspended_at | timestamptz nullable | Suspension time |
| revoked_at | timestamptz nullable | Revocation time |
| created_at / updated_at | timestamptz | Lifecycle timestamps |
| version | bigint | Monotonic authorization version |

Constraints and indexes:
- Unique `(shop_id, user_id)` to prevent parallel membership rows for the same user/shop. Re-invitation reuses the lifecycle row while audit events preserve history.
- Index `(user_id, status)` for membership resolution.
- Index `(shop_id, status, membership_role)` for tenant administration.
- Check timestamp/state consistency; revoked/suspended memberships are never active.
- A shop must not have two active owner memberships unless a separately approved co-owner policy is adopted. Initial policy: exactly one active owner.
- Enforce that the active owner membership user matches `shops.owner_user_id` during the compatibility period.

### 2.2 `shop_membership_permissions`

| Column | Proposed type | Purpose |
|---|---|---|
| membership_id | uuid FK shop_memberships(id) | Exact membership |
| permission_key | text constrained catalogue | Action permission |
| granted_by | uuid FK profiles(user_id) | Granting owner |
| created_at | timestamptz | Grant time |

- Primary key: `(membership_id, permission_key)`.
- Do not duplicate `shop_id` here; derive it through the membership row to avoid inconsistent tenant keys.
- Only staff memberships may have explicit grants. Owner capabilities come from a server-side fixed owner policy, not editable grants.
- The API validates permission keys against a server-owned allowlist.
- Staff cannot grant permissions, manage membership, or grant a permission they do not have authority to delegate.
- Canonical catalogue (must remain identical to `SHOP_MEMBERSHIP_PERMISSION_MODEL.md`):
  - Shop profile/settings: `shop.profile.read`, `shop.profile.update`, `shop.hours.update`, `shop.status.update`.
  - Menu: `menu.read`, `menu.create`, `menu.update`, `menu.archive`.
  - Orders: `orders.read`, `orders.accept`, `orders.reject`, `orders.prepare`, `orders.mark_ready`.
  - Staff administration: `staff.read`, `staff.invite`, `staff.permissions.manage`, `staff.suspend`, `staff.revoke`.
  - Reports: `reports.read`.
- `staff.permissions.manage` is the sole canonical grant-management key; do not use the deprecated alias `staff.permissions.update`.
- Permission keys are stable API/domain actions, not UI tabs. The same server-owned allowlist must be used by grant validation, authorization checks, owner delegation rules, tests, and any optional UI presets.
- Do not add wildcard grants.

### 2.3 `shop_membership_events` (audit history)

Append-only event history for invitation, acceptance, grant changes, suspension, revocation, and ownership transfer.

Minimum fields: event id, shop id, membership id (nullable only for pre-membership invitation failures where justified), actor user id, target user id, event type, reason, timestamp, request id, and structured before/after metadata with secrets excluded.

- Runtime application role receives INSERT only through a controlled API path and no UPDATE/DELETE.
- Read access is limited to authorized shop owners and trusted platform audit roles.
- Audit event insertion must be in the same transaction as the corresponding authorization mutation.
- Never store raw invite tokens, credentials, or sensitive authentication claims in audit metadata.

### 2.4 Invitation token storage

If invitations are implemented, use a separate invitation record with a cryptographically random, single-use token whose hash is stored, expiry, target shop, target membership, inviter, and accepted/revoked timestamps. Bind acceptance to the authenticated user and verify the invitation is still valid in the same transaction. Never treat possession of a client-supplied membership ID as proof.

## 3. Role persistence compatibility

Current `user_roles` supports `customer`, `shop_owner`, `rider`, and `admin`; the frontend parser currently accepts this same four-role set.

Recommended transition:
1. Do not add `shop_staff` to global `user_roles`; staff is represented by a membership row.
2. Keep `shop_owner` temporarily as an onboarding/eligibility marker only. It does not grant shop access without an active owner membership.
3. Keep `customer` as the base identity role and `rider` as a global capability marker, but require a linked active rider record and assignment checks for delivery operations.
4. Keep `admin` in the platform role store with controlled grants and explicit action policies.
5. Decide Super Admin persistence separately before implementation. Preferred approach: a distinct protected platform-grant record or controlled database provisioning, not a public role-request path. Do not simply add `super_admin` to the current CHECK constraint.
6. Do not change the current role CHECK constraint in this proposal. A future migration must include backfill, API parser rollout, compatibility tests, and rollback.

## 4. Authorization resolution

For a shop request:
1. Verify JWT and derive `user_id` from the verified subject.
2. Resolve the resource's canonical `shop_id` from the database; do not accept the body/query shop id as authoritative.
3. Load exactly one membership for `(user_id, shop_id)`.
4. Require `status = active`.
5. If role is owner, verify the owner consistency invariant and apply the fixed owner policy.
6. If role is staff, require the requested permission key in that membership's grants.
7. Apply resource-specific constraints and allowed-field validation.
8. Re-check mutable authorization facts before commit when a request changes membership, grants, ownership, or other high-impact state.
9. Write the audit event in the same transaction for security-sensitive changes.

Do not place long-lived role or permission grants in JWT claims. Every sensitive request must use current database state. Initial implementation should not cache membership decisions.

## 5. RLS and database execution model

- The application runtime must not own protected tables and must not have BYPASSRLS.
- The verified user identity is passed to PostgreSQL only by trusted server code, using transaction-local context inside each transaction. Never use session-level settings with pooled connections.
- RLS policies must fail closed if context is missing or malformed.
- Avoid recursive RLS policy evaluation. If helper functions are required, audit SECURITY DEFINER ownership, fixed search_path, EXECUTE grants, and returned data.
- The current restricted runtime role has no operational table access and Development has no application RLS policies. Preserve this deny-by-default state until a complete policy set is ready.
- RLS must cover child tables by deriving access through the parent order/shop relationship; a child row's client-supplied shop id is not proof.
- Do not use the existing privileged `shwe_mong_hsat_app` credentials in the application runtime.

## 6. Resource policy matrix

| Resource | Customer | Shop Owner | Shop Staff | Rider | Admin | Super Admin |
|---|---|---|---|---|---|---|
| Own profile | Own | Own | Own | Own | Own | Own |
| Addresses/favourites | Own | Own | Own | Own | Audited support only | Audited support only |
| Shop profile/menu | Approved public read | Own active shop | Permission per membership | No private access | Explicit admin policy | Platform policy |
| Shop orders | Own orders only | Own active shop | `orders.read` and action grants | Assigned delivery subset | Explicit admin policy | Platform policy |
| Rider delivery data | No | No | No | Own assigned orders | Explicit admin policy | Platform policy |
| Staff membership/grants | No | Own shop only | No | No | Explicit admin policy | Platform policy |
| Platform role grants | No | No | No | No | Narrow, audited policy | Out-of-band governance |

Every read path must be covered: direct get, list, search, count, export, nested resource, and aggregate/report endpoints.

## 7. Migration and rollout plan (not executed)

### Phase A — Preflight
- Snapshot current Development schema, constraints, indexes, grants, policies, row counts, and owner references.
- Inspect actual shop data and identify duplicate/missing/mismatched `shops.owner_user_id` values.
- Review every code path that reads or writes owner IDs and local shop state.
- Confirm no operational data is silently inferred from demo or browser storage.
- Produce a tested backup/restore and rollback procedure.

### Phase B — Additive Development migration
- Add membership, permission, and audit structures without removing `shops.owner_user_id` or changing existing role constraints.
- Backfill only from verified database owner references, never from frontend/demo state.
- Quarantine ambiguous/mismatched owner rows; do not guess.
- Validate one active owner membership per approved shop and no membership for rejected/unapproved shops unless explicitly allowed by workflow.
- Keep operational runtime grants closed during backfill.

### Phase C — API and RLS
- Add tested authorization helper and transaction-local identity context.
- Apply table-specific RLS policies using the restricted runtime role.
- Test positive owner access, staff least privilege, cross-shop denial, suspended/revoked denial, and connection-pool identity isolation.
- Enable one operational resource family at a time only after API and RLS tests pass.

### Phase D — Provisioning and frontend
- Implement separate shop-application submission and an atomic shop-approval + owner-membership activation transaction; do not conflate role eligibility approval with shop approval.
- Implement invitation, authenticated acceptance, per-shop grant management, and immediate revocation.
- Implement audited rider provisioning and admin review.
- Wire app-shell selection to verified roles/memberships; shell visibility is not an authorization control.

### Phase E — Production gate
- Require Development integration tests, browser E2E, migration rehearsal, backup restore rehearsal, CI Green on exact head SHA, full PR diff audit, and explicit user approval.
- Production migration is a separate change requiring separate explicit approval.

## 8. Rollback strategy

- Before migration: capture schema and data backup and verify restore path.
- Additive schema rollback: disable new API routes first; retain data tables until dependency analysis confirms safe removal.
- Never drop membership or audit data as an automatic rollback.
- If backfill validation fails, stop rollout and leave operational endpoints disabled.
- If RLS causes legitimate workflow failures, fail closed and disable the affected endpoint; do not bypass RLS or grant broad table access as a workaround.
- Production rollback is separately planned and approved; this document authorizes none.

## 9. Acceptance criteria

- One user can have separate memberships in multiple shops with different staff grants.
- Shop A cannot access Shop B by changing path, query, body, nested IDs, or resource identifiers.
- Staff default is deny-all and each allowed action is enforced server-side.
- Revocation/suspension denies the next protected request, including an existing browser session.
- Owner cannot grant platform roles or permissions outside the owner policy.
- Owner transfer is atomic, audited, and leaves exactly one active owner.
- No role request or client metadata can provision admin/super-admin.
- RLS and API checks both pass under the restricted runtime role.
- Existing Customer, Owner, Rider workflows and data remain intact; no demo cleanup or migration may delete user-created records.
- CI is Green for the exact implementation commit and full regression suite passes.

## 10. Approval boundary

This is a design proposal only. It does not authorize or perform DDL, grants, RLS changes, backfills, runtime privilege changes, API exposure, Production changes, deployment changes, or PR merge. Obtain explicit approval before any database schema or privilege mutation.
