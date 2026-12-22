# Authorization Contract — Multi-Role and Shop-Scoped Access

**Status:** Design baseline only. No schema or runtime changes authorized.
**Target:** Shwe Mong Hsat, Neon-backed API.

## 1. Security invariants

1. Authentication proves identity only; it never grants shop access or elevated privileges.
2. The API is the authorization authority. Client-supplied role, permission, owner ID, shop ID, membership ID, or user ID is never trusted as proof of access.
3. Every shop-scoped read and write must be checked against the authenticated subject and an active membership for the target shop.
4. Shop A membership must never grant visibility or mutation rights in Shop B.
5. Effective permissions are computed server-side from the active membership, membership role, and explicit permission grants.
6. Pending/rejected applications grant no role, membership, resource access, or operational permission.
7. Admin and Super Admin cannot be created or elevated through public registration, profile updates, role requests, or client-controlled metadata.
8. Unknown roles, permissions, states, or malformed authorization data fail closed.

## 2. Identity and role scope

Keep one authenticated user identity. Do not create separate accounts or databases for each app shell.

| Logical role | Scope | Meaning |
|---|---|---|
| Customer | Global | Customer-facing identity and capabilities |
| Rider | Global identity plus operational assignment | Rider capabilities; zone/order assignment remains separately scoped |
| Shop Owner | Per-shop membership | Owner authority only for shops with an active owner membership |
| Shop Staff | Per-shop membership | Staff authority limited to one shop membership and its explicit grants |
| Admin | Platform-wide, constrained | Internal operations under explicit admin policy |
| Super Admin | Platform-wide, highest trust | Platform governance and audited break-glass authority |

Shop Owner and Shop Staff are not sufficient authorization facts by themselves. The API must resolve the exact shop membership and its state. One user may own multiple shops and may be staff in another shop. Membership and permissions in one shop never carry into another.

Customer and Rider identities may coexist with shop memberships. A user may have multiple logical roles without receiving an indiscriminate union of every shop's permissions.

## 3. Shop membership lifecycle

A shop-scoped membership is the authorization boundary between a user and a shop.

Future persistence must represent:
- Stable membership ID, shop ID, and user ID.
- Membership role: Shop Owner or Shop Staff.
- State: invited, active, suspended, or revoked.
- Explicit staff permission grants or a versioned permission profile.
- Created/updated timestamps and actor/audit attribution.
- Optional expiry and invitation acceptance metadata.

Constraints:
- A Shop Owner manages only shops for which their owner membership is active.
- Staff permissions belong to the user + shop + membership tuple, never the global profile.
- A staff user may have different permissions in different shops.
- A revoked/suspended membership cannot be reactivated by the affected user.
- Ownership transfer is an explicit audited operation, not a normal staff permission edit.

## 4. Effective authorization decision

For every protected request, the API must:

1. Verify token signature, issuer, expiry, and subject.
2. Derive user ID exclusively from the verified token subject.
3. Resolve the target resource's canonical shop ID from trusted server-side data. Do not trust a body/query shop ID without validating the resource relationship.
4. Load the user's current active membership for that shop.
5. Verify membership state and role.
6. Resolve the required action permission (e.g. orders.read, orders.update_status, menu.manage, staff.invite).
7. Verify resource-specific constraints such as ownership, order assignment, valid state transition, and allowed fields.
8. Execute the operation within the same transaction/consistent authorization boundary where practical.
9. Record sensitive membership and administrative changes in an audit trail.

Conceptually: allow = authenticated subject AND active membership for target shop AND permission for action AND resource constraint.

Platform-admin actions use a separate explicit policy; shop membership never implies platform authority.

## 5. Permission design

Permissions are stable API/domain actions, not UI-tab labels. The canonical shop permission catalogue is maintained in `SHOP_MEMBERSHIP_PERMISSION_MODEL.md` and must match `SHOP_MEMBERSHIP_SCHEMA_PROPOSAL.md` exactly:

- Shop profile/settings: `shop.profile.read`, `shop.profile.update`, `shop.hours.update`, `shop.status.update`.
- Menu: `menu.read`, `menu.create`, `menu.update`, `menu.archive`.
- Orders: `orders.read`, `orders.accept`, `orders.reject`, `orders.prepare`, `orders.mark_ready`.
- Staff administration: `staff.read`, `staff.invite`, `staff.permissions.manage`, `staff.suspend`, `staff.revoke`.
- Reports: `reports.read`.

`staff.permissions.manage` is the sole canonical grant-management key; `staff.permissions.update` is deprecated and must not be accepted as an alias. Settlement, payout, payment capture/refunds, platform billing, tax configuration, platform settings, and unrestricted customer PII export are not staff-grantable permissions.

Rules:
- Default staff grant is deny-all; explicitly grant only what the owner selects.
- Owners receive a fixed server-side policy for their own active shop membership; owner capabilities are not editable staff grants.
- Owners cannot grant platform-admin or super-admin permissions.
- Staff cannot manage their own permissions, membership state, or owner identity, and cannot delegate grants to other staff.
- Permission changes must be checked against a server-side allowlist and owner authority.
- UI visibility is convenience only; API enforcement is mandatory.
- Avoid wildcard permissions for staff.

## 6. Revocation and cache consistency

- Membership/permission revocation takes effect on the next protected API authorization decision.
- Do not rely on long-lived role/permission claims embedded in access tokens.
- Prefer a live database authorization check for each sensitive request.
- If caching is later necessary, use a short bounded TTL plus explicit invalidation/version checks; document and test the maximum revocation delay.
- Old browser tabs, stale client state, and unexpired tokens must not preserve access after removal.
- Sensitive mutations should re-check membership/permission immediately before commit where feasible.

## 7. Role request, approval, and provisioning

Public registration may create only a Customer identity. Shop Owner and Rider onboarding creates pending applications, not operational privileges.

Required lifecycle:
1. Authenticated user submits a validated application.
2. API stores it as pending; no elevated role or membership is granted.
3. Authorized reviewer approves/rejects it with an audit record.
4. Approval transactionally provisions the role and required resource/membership.
5. If provisioning fails, approval rolls back or remains retryable and non-active. Never leave an approved request without its required authorization resource.
6. Rejection grants nothing. Reapplication follows explicit policy.
7. Concurrent/duplicate approvals are idempotent and cannot create duplicate resources or memberships.

Owner approval must explicitly define whether it creates a new shop or attaches an existing shop. Rider approval must define the rider profile and verification/assignment prerequisites.

## 8. Admin and Super Admin trust boundary

- Admin and Super Admin are provisioned only through a controlled out-of-band process or an already-authorized higher-trust operator.
- Public signup, editable profile fields, organization metadata, role requests, and client payloads must never grant these roles.
- Admin permissions should be narrow and task-specific; routine support work should not require Super Admin.
- Super Admin is limited to platform governance, emergency recovery, and explicitly audited break-glass actions.
- Require strong authentication and step-up verification where supported for high-impact actions.
- Every elevation, admin action, ownership transfer, and access override records actor, target, action, reason, timestamp, and outcome.
- No self-escalation.

## 9. Four app shells are presentation boundaries

| App shell | Eligible roles | Server authorization |
|---|---|---|
| Customer App | Customer | Customer-owned data and permitted customer operations |
| Shop App | Shop Owner, Shop Staff | Active membership in the specific shop plus action permission |
| Rider App | Rider | Verified rider identity plus order/zone assignment and action permission |
| Internal Admin Control Panel | Admin, Super Admin | Explicit platform-admin policy and action-specific checks |

A user may be eligible for multiple shells. Shell selection never changes server-side authority. Hiding a route is not API authorization.

## 10. Required security tests before operational API enablement

- Customer cannot call owner, staff, rider, admin, or super-admin endpoints.
- Pending/rejected applications cannot access operational endpoints.
- Shop A owner/staff cannot read or mutate Shop B resources by changing URL, query, body, nested IDs, or request sequence.
- Staff with only orders.read cannot update orders, menu, staff, or settlements.
- Permission revocation blocks the very next protected request.
- Membership suspension/revocation blocks existing sessions and stale tabs.
- Owners can manage only their own shop memberships.
- Multi-shop users receive only permissions for the selected target shop.
- Riders cannot access unassigned orders by guessing identifiers.
- Admin/Super Admin cannot be self-assigned or obtained through public APIs.
- Concurrent approval/invitation/revocation requests remain consistent and idempotent.
- Authorization covers reads and writes, exports, search, counts, and nested resources.
- Errors do not disclose whether another tenant's resource exists.

## 11. Implementation gates and non-goals

This document does not apply DDL/migrations, change Development or Production privileges, enable operational APIs, add RLS policies, provision roles/shops/memberships, change deployment, or merge PR #14.

Before schema work, produce a reviewed schema proposal and migration plan with backfill, rollback, and RLS policy matrix. Obtain explicit approval before any new DDL. Keep Production untouched until a separately approved rollout plan exists.

## 12. Current known gaps

- Persisted role constraint and API role parser currently support Customer, Shop Owner, Rider, and Admin only.
- Shop Staff and Super Admin are not implemented in persistence/API.
- No shop membership or per-shop permission persistence/API exists.
- No admin approval/provisioning workflow exists.
- Operational Neon APIs and tenant-aware RLS are not enabled.
- Operational data is not yet fully migrated from legacy local/demo/Supabase behavior to Neon.
- Real Neon Auth account E2E and cross-tenant security tests remain required.

**Decision:** Use this contract as the authorization design baseline, subject to workflow-specific permission review before schema or runtime implementation.
