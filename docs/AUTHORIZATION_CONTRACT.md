# Authorization Contract — Single-Role and Shop-Scoped Access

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

| Global application role | Scope | Meaning |
|---|---|---|
| Customer | Global | Customer-facing identity and capabilities |
| Shop Owner | Global role plus approved shop ownership | Shop operations only for explicitly provisioned active owner memberships |
| Rider | Global identity plus operational assignment | Rider capabilities; zone/order assignment remains separately scoped |
| Admin | Platform-wide, constrained | Internal operations under explicit capability policy |
| Super Admin | Platform-wide, highest trust | Platform governance and audited break-glass authority |

Shop Staff is not a public signup role. Staff are hired outside the app; if access is later enabled, it is provisioned through a controlled, shop-scoped membership with explicit least-privilege grants. It must not be combined with a Customer or another global role.

An account has exactly one active global application role. Customer, Shop Owner, Rider, Admin, and Super Admin are mutually exclusive; no multi-role combination is valid. Shop-scoped membership and permissions are subordinate resource grants, not additional global roles.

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

Public self-registration creates a Customer account only. There is no self-service Shop Owner or Rider role application.

Shop Owner onboarding is externally recruited: Admin selects the candidate and provides Shop App access; the candidate signs up with their own email; Admin verifies the exact authenticated account UUID and explicitly approves it. Approval must atomically replace the Customer role with the single Shop Owner role and establish the approved shop ownership/membership. Before approval, the candidate has no Shop operational access.

Rider onboarding is externally recruited and provisioned by Admin; there is no public Rider application. Shop Staff are hired outside the app and have no public signup or role application. Any future Staff access must be a separate controlled, shop-scoped least-privilege membership process.

Approval must be idempotent and transactionally coupled to required resource provisioning. If provisioning fails, role replacement rolls back or remains inactive. Admin actor, target account UUID, reason, timestamp, and outcome must be audited.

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

A user is eligible for exactly one app shell according to the single active role. Shell selection never changes server-side authority. Hiding a route is not API authorization.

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

- Persisted role constraint and API role parser currently support Customer, Shop Owner, Rider, and Admin only, and the parser still assumes Customer is a permanent base role.
- The current schema/parser do not yet enforce exactly one active role per account; Shop Staff and Super Admin are not implemented in persistence/API.
- The API still exposes the legacy self-service `POST /v1/role-requests` route and frontend role-request UI; both contradict the approved single-role onboarding policy.
- `GET /v1/me` currently invokes `ensure_customer_role`; this must be changed so it cannot re-add Customer after an Admin-provisioned role transition.
- No shop membership or per-shop permission persistence/API exists.
- No admin approval/provisioning workflow exists.
- Operational Neon APIs and tenant-aware RLS are not enabled.
- Operational data is not yet fully migrated from legacy local/demo/Supabase behavior to Neon.
- Real Neon Auth account E2E and cross-tenant security tests remain required.

**Decision:** Use this contract as the authorization design baseline, subject to workflow-specific permission review before schema or runtime implementation.


## 13. Platform Admin and Super Admin capability boundary

This section makes the platform role distinction explicit. It is a proposed authorization baseline, not a grant to provision either role or activate routes.

### Admin — routine platform operations

Admin is a constrained operational role. An Admin may perform only the following actions when the corresponding server-side capability is explicitly assigned:

| Capability | Allowed scope | Required controls |
|---|---|---|
| `platform.shops.review` | Review Admin-selected Shop Owner onboarding and shop approval | Exact account UUID + shop binding; single-role replacement; actor/reason audit |
| `platform.shops.review` | Review shop applications | Pending-only state transition; approval must atomically establish the matching active owner membership |
| `platform.shops.suspend` | Suspend/resume a shop | Reason required; cannot bypass policy or erase history |
| `platform.orders.read` | Operational order support | Minimized customer PII; no unrestricted export |
| `platform.orders.support_action` | Specific documented support actions only | Per-transition allowlist; never arbitrary status/owner/rider reassignment |
| `platform.riders.manage` | Provision, activate/deactivate, and maintain rider records | Rider identity linked to one verified user; assignment remains a separate validated action |
| `platform.catalog.manage` | Manage platform shop categories | Validate references; preserve categories/items in use |
| `platform.wards.manage` | Manage delivery wards and fees | Validate active references; changes must not rewrite historical order snapshots |
| `platform.reports.read` | Platform operational summaries | Aggregate-level access by default; sensitive row-level access separately authorized |
| `platform.settlements.read` | View settlement records | Read-only by default; scope and audit all access |
| `platform.settlements.reconcile` | Reconcile/mark settlements only if separately granted | Immutable ledger/audit trail; idempotency and actor attribution |

Admin must not:
- Create, promote, demote, or revoke Admin/Super Admin accounts or platform roles.
- Change global security/authentication policy, runtime/database privileges, RLS, or secrets.
- Perform ownership transfer, arbitrary database repair, unrestricted customer-data export, or unaudited emergency overrides.
- Grant itself additional capabilities or delegate platform capabilities to another Admin.

### Super Admin — platform governance and controlled recovery

Super Admin is a separate, higher-trust platform governance role. It is not simply an Admin with every routine UI tab enabled.

| Capability family | Allowed scope | Required controls |
|---|---|---|
| Admin governance | Provision, suspend, and revoke Admin accounts/capabilities | Out-of-band or higher-trust approval; no self-elevation; immutable audit |
| Platform role governance | Grant/revoke platform roles, including Super Admin only through controlled governance | Step-up authentication; actor/target/reason; prevent self-grant and self-approval |
| Platform configuration | Change security-sensitive platform-wide settings | Explicit allowlist, before/after audit, rollback plan |
| Audit and investigations | Read security, membership, provisioning, and administrative audit trails | Read-only by default; sensitive data minimization |
| Break-glass recovery | Temporary emergency access to a blocked operational path | Time-bound, reason-bound, least privilege, alerting, immutable start/end/outcome audit |
| Ownership governance | Execute exceptional ownership transfer or resolve owner-integrity conflicts | Dedicated atomic workflow, target verification, reason, full audit |

Super Admin does not receive a general-purpose SQL console or permission to bypass application authorization/RLS. Any emergency database intervention remains a separately approved operational procedure. High-impact governance actions should require step-up authentication and, where operationally feasible, a second authorized approver.

### Role comparison

| Action family | Customer | Shop Owner | Shop Staff | Rider | Admin | Super Admin |
|---|---|---|---|---|---|---|
| Own profile | Own | Own | Own | Own | Own | Own |
| Customer addresses/favourites/orders | Own only | Own only | Own only | Own only | Support policy only | Audited governance/support only |
| Public approved shop/menu read | Yes | Yes | Yes | Yes | Yes | Yes |
| Private shop/menu/orders | No | Own active owner membership | Exact active membership + explicit permission | No | Explicit platform capability | Platform governance policy |
| Staff invitations/grants | No | Own shop only | No | No | Investigate/override only by explicit policy | Governance exception only |
| Rider delivery actions | No | No | No | Own linked rider + currently assigned order | Support/recovery policy only | Audited emergency policy only |
| Routine platform operations | No | No | No | No | Explicit capability only | Yes, under governance policy |
| Admin account/role governance | No | No | No | No | No | Controlled only |
| Security policy / break-glass | No | No | No | No | No | Controlled, audited only |

A platform role never implies a shop membership. A shop membership never implies platform authority. Each account has exactly one global application role; shop-specific permissions are separate scoped grants and never create a second global role.

## 14. Route-level API enforcement contract

The paths below are target route families, not currently implemented endpoints. The current Neon Function implements only `GET /health`, `GET /v1/me`, and `PATCH /v1/me`; it does not expose `POST /v1/role-requests` or any operational business route. The historical `role_requests` table/migration remains in the database schema, but it is not exposed through the current API and must remain inaccessible to the runtime role. Do not enable any Admin provisioning route until its matching authorization helper, RLS policy, integration tests, and frontend data contract are complete.

| API family (target) | Allowed principal | Mandatory server-side authorization |
|---|---|---|
| `GET/PATCH /v1/me` | Any authenticated user | Subject from verified JWT; profile row constrained to that subject |
| `/v1/me/addresses` | Any authenticated user | Every read/write/delete constrained by JWT subject; default-address changes serialized per user |
| `/v1/me/favourites` | Any authenticated user | Every operation constrained by JWT subject; only approved/publicly visible shops may be added |
| `GET /v1/shops`, `GET /v1/shops/:shopId/menu` | Public or authenticated | Return approved, active, customer-visible projection only; never expose private/draft fields |
| `POST /v1/orders` | Customer | Derive customer ID from JWT; resolve shop/menu/ward/prices server-side; validate shop state and minimum order; idempotency scoped to subject |
| `GET /v1/me/orders[/:orderId]`, customer cancel action | Customer | Query by JWT subject and canonical order ID; cancel only when the current state machine permits it |
| `/v1/shops/:shopId/*` | Owner or Staff | Resolve canonical shop from DB; require exactly one active membership for subject + shop; owner fixed policy or staff explicit permission; validate resource belongs to that shop |
| `/v1/shops/:shopId/staff/*` | Active Shop Owner | Target membership must belong to same shop; invitation/grants/suspension/revocation owner-only; staff grants default deny and cannot be self-managed |
| `/v1/rider/me`, `/v1/rider/orders` | Rider | Resolve exactly one active rider row from JWT subject; list only currently assigned orders |
| `/v1/rider/orders/:orderId/{pickup,deliver,fail,notes}` | Rider | Lock/re-read order; require current rider assignment, valid transition, required evidence/fields, and transactional status event |
| `/v1/admin/*` | Admin with capability | Verify active platform role and action-specific capability from current DB state; enforce resource state, reason, field allowlist, and audit |
| `/v1/super-admin/*` | Super Admin with governance capability | Verify separately provisioned high-trust role, step-up for sensitive actions, no self-escalation, time-bound override and immutable audit |

### Mandatory checks for every route

1. Authenticate and validate JWT signature, issuer, audience, expiry, and UUID subject.
2. Derive actor identity only from the verified subject; ignore client-supplied actor/user/role/permission claims.
3. Resolve target resource and tenant from trusted database relationships, not caller-provided shop IDs or nested IDs.
4. Load current role, membership, grant, rider link, or platform capability from the database for the exact action.
5. Apply state-machine, ownership, assignment, allowed-field, and data-projection checks.
6. Perform authorization-sensitive reads/mutations in a consistent transaction; lock and re-check mutable authorization facts before commit.
7. Apply the same predicates to list/search/count/export/aggregate/realtime/background-job paths and child tables.
8. Write required audit events in the same transaction as sensitive mutations.
9. Return non-enumerating errors for inaccessible cross-tenant resources; never reveal another tenant's existence.
10. Deny by default when identity context, membership, role, permission, resource relationship, or policy version is missing or inconsistent.

### Required route-level negative tests

- Every role calls every other role's protected route family and receives denial.
- Customer A cannot read Customer B's address, favourite, or order by guessing IDs.
- Shop A owner/staff cannot access Shop B by changing path, query, body, nested IDs, search filters, or export parameters.
- Staff with one grant cannot invoke adjacent actions; unknown/deprecated grants are rejected.
- Invited, suspended, revoked, pending, or rejected identities cannot use operational routes.
- Rider cannot read/update an order after reassignment, nor access an order by guessed ID without current assignment.
- Admin without the exact capability is denied; Admin cannot create or elevate platform roles.
- Super Admin cannot self-grant, bypass audit, or retain an expired break-glass grant.
- Revocation/suspension wins against stale sessions and concurrent in-flight requests.
- Pooled DB connections do not retain another request's identity context.
- Direct table access as the runtime role remains denied unless the corresponding RLS/API rollout has been reviewed and approved.

## 15. Current audit conclusion

The source implementation still has no operational business routes beyond the four existing endpoints listed above. The existing Shop Membership and RLS documents are design-only. The current schema/API cannot yet represent Shop Staff memberships or Super Admin governance, and the Admin UI's shared tabs are not evidence of server-side Admin authorization.

Implementation order remains: finalize the platform capability catalogue; review any finance/PII-sensitive Admin actions; design and approve additive Development schema/provisioning; implement signed transaction identity context and RLS; add one protected route family at a time with positive and adversarial tests; only then connect the corresponding app workflows. No database change, privilege expansion, deployment, merge, or Production operation is authorized by this document.
