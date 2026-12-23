# Six-Role Authorization Contract — Shwe Mong Hsat

**Status:** Design contract only; not an applied schema/API change.
**Target branch:** `feat/neon-backend-foundation`
**Reviewed Development branch:** `br-cool-grass-bid0kcxw` / `shwe_mong_hsat`
**Scope:** Existing four-app / six-logical-role product. No new app shell or product scope.

## 1. Live schema facts verified (2026-12-23)

- `orders.customer_user_id` already exists, is NOT NULL, references `profiles(user_id)` with `ON DELETE RESTRICT`, and has a customer/recent index plus a unique customer/idempotency-key constraint. Customer ownership is therefore represented in the database already.
- The current frontend `Order` type does not carry the immutable customer user ID, and the current Neon Function has no order API. The gap is propagation/enforcement and integration, not absence of the database column.
- `orders.shop_id` references `shops(id)`; `orders.rider_id` references `riders(id)`. The order schema has shop/status and rider/status indexes.
- `shops.owner_user_id` is NOT NULL and references `profiles(user_id)`. Existing owner linkage must be preserved while adding membership-based staff access.
- `riders.user_id` is nullable and UNIQUE, referencing `profiles(user_id)`. It permits at most one canonical Rider row per user but does not guarantee every Rider role is linked to an active Rider row.
- `user_roles.role` currently permits only `customer`, `shop_owner`, `rider`, and `admin`.
- `role_requests.requested_role` currently permits only `shop_owner` and `rider`; one pending request per user is enforced.
- No `shop_memberships` table exists in the Development database.
- All 18 public application tables have RLS disabled; the `public` schema has zero policies.

**Correction to earlier audit wording:** It was inaccurate to say the database lacked a customer ownership ID. The verified `orders.customer_user_id` column and its constraints already provide that database-level link. The remaining blockers are API ownership enforcement, frontend type/repository integration, and RLS.

## 2. Canonical role model

The product has six logical roles across four app shells. They must not all be represented as interchangeable global roles.

| Logical role | Scope / authority | Assignment boundary |
|---|---|---|
| Customer | Own profile, addresses, favourites, own orders | Customer role is assigned only to an account that has no other active application role |
| Shop Owner | Own approved Shop(s), shop configuration, staff administration | Admin-approved candidate signup plus atomic single-role replacement and shop ownership provisioning |
| Shop Staff | Explicitly granted permissions within one Shop | Invitation and acceptance by that Shop's authorized Owner; never public signup |
| Rider | Own linked Rider identity and orders currently assigned to that Rider | Admin-provisioned only; no public Rider application |
| Admin | Platform operations explicitly delegated to Admin | Controlled internal provisioning only |
| Super Admin | Highest platform governance and Admin provisioning | Separate, tightly controlled out-of-band provisioning; never public signup |

### Representation rules

1. **Exactly one active application role per account.** Customer is not a permanent baseline role and must be replaced, not retained, when an account is provisioned as Shop Owner, Rider, Admin, or another exclusive application role.
2. Keep Shop Staff as a **shop-scoped membership role**, not a global `user_roles` grant. A user may be staff in one Shop and have no authority in another. Staff access must not coexist as a second global application role.
3. Keep Shop Owner authority anchored to the existing `shops.owner_user_id` until a reviewed additive membership migration can reconcile both representations. Do not infer memberships from local/demo state.
4. Admin and Super Admin are global platform roles, but Super Admin must have a distinct, auditable provisioning boundary. Never allow a public role-request endpoint to request either.
5. Never trust a client-supplied role, shop ID, owner ID, rider ID, or reviewer ID as proof of authority. Resolve the actor from the verified Neon Auth JWT and load current grants/membership server-side.
6. Shop Owner candidates are selected outside the app. An Admin gives the candidate access to the Shop App; the candidate creates an account using their own email; that signup alone grants no Shop Owner permissions. Admin must approve the exact authenticated account UUID and atomically provision the exclusive Shop Owner role and Shop ownership. This candidate-only onboarding path must not become general public Shop Owner signup.
7. Rider accounts are recruited externally and provisioned by Admin. Shop/Rider app shells must not provide public role selection or self-service role application.

## 3. Resource authorization contract

| Resource | Customer | Shop Owner | Shop Staff | Rider | Admin / Super Admin |
|---|---|---|---|---|---|
| Profile | Own only | Own only | Own only | Own only | Own; platform access only where explicitly required |
| Addresses / favourites | Own only | No cross-user access | No cross-user access | No cross-user access | Restricted support access, audited |
| Shop / menu | Public approved read; own shop-independent customer actions | Own Shop(s) only | Membership Shop only, permission-gated | No management access | Admin operations by explicit permission |
| Orders | `customer_user_id = actor` | `shop_id` belongs to owned Shop | `shop_id` membership plus order permission | `rider_id` resolves to actor's linked active Rider row | Explicit platform operations, audited |
| Rider notes / status | Own order read-only | Shop-scoped lifecycle permissions | Shop-scoped lifecycle permissions | Only currently assigned order, with valid transition | Explicit platform permissions, audited |
| Settlements | None | Only authorized Shop settlement scope | Only if explicitly granted | Own validated daily/settlement scope | Explicit finance permission, audited |
| Role requests | No public Shop Owner/Rider role application | No self-elevation | No global staff request | No public Rider application | Reviewer actions only with reviewer grant |

Every read, list, search, count, aggregate, export, and mutation must apply the same resource predicate. Filtering only in the UI is not authorization.

## 4. Required transactional lifecycle

### Shop Owner
- Candidate is selected outside the app and receives Shop App access from Admin.
- Candidate signup creates an authenticated identity only; it does not grant Shop Owner or Shop permissions.
- Admin review verifies the exact authenticated account UUID, candidate identity, and intended Shop.
- Approval transaction replaces any existing role with the exclusive Shop Owner role, preserves/establishes `shops.owner_user_id`, and records reviewer, decision, reason, and immutable provisioning event.
- Rejection does not grant a role or create an operational Shop.
- Retry must be idempotent; duplicate approval must not create duplicate Shops or owner links.
- Before approval, the candidate cannot read or mutate private Shop data or use Shop operational APIs.

### Shop Staff
- Owner (or specifically delegated staff administrator) creates an invitation scoped to one Shop with explicit permissions and expiry.
- Invitee accepts while authenticated; the server binds the membership to the invitee's verified subject.
- Pending, expired, revoked, suspended, and wrong-shop memberships grant no access.
- Permission changes and revocation are audited; revocation takes effect on the next request and invalidates cached authorization.
- Enforce unique active membership semantics per (shop, user); do not rely on a client-supplied shop ID.

### Rider
- Admin approval creates or links exactly one canonical Rider row to the applicant's profile in one transaction.
- Enforce that Rider operational access requires a linked, active Rider row.
- Rider order access is derived by joining the authenticated subject to `riders.user_id`, then filtering `orders.rider_id` to that canonical Rider ID.
- Reassignment must immediately remove the old Rider's access; stale UI state cannot authorize an action.

### Admin / Super Admin
- No public signup, role request, or self-promotion.
- Provisioning requires an out-of-band controlled path, strong audit events, and least privilege.
- Super Admin-only actions (such as granting/revoking Admin) must be separately checked and logged.
- Review actions must be transactional and reject self-approval where policy requires independent review.

## 5. RLS and API enforcement design gates

Before any operational table is exposed to the Function runtime:

1. Implement a signed, transaction-local actor context derived only from a verified JWT; do not use a freely settable session variable as trusted identity.
2. Ensure context is set and cleared within the same database transaction/connection checkout; pooled connections must not leak actor identity across requests.
3. Apply RLS to every user/tenant-owned table, including child tables via ownership joins or carefully constrained helper functions.
4. Decide explicitly which reference tables (e.g. wards, approved shop categories) are public-read and which administrative tables remain privileged.
5. Use both API authorization and RLS; neither replaces the other.
6. Runtime role must remain least-privileged. Do not grant broad operational CRUD simply to make a route work.
7. Test as the actual runtime role, not only as the database owner. Include negative SELECT/INSERT/UPDATE/DELETE probes.
8. Ensure SECURITY DEFINER helpers have fixed search paths, narrow EXECUTE grants, and no PUBLIC execution.
9. Add adversarial tests for cross-customer, cross-shop, wrong-rider, pending/rejected/expired/revoked membership, stale reassignment, role escalation, unauthorized reviewer, and concurrent duplicate provisioning.

## 6. Migration sequencing (proposal only)

- **M0 — Reproducible baseline:** Verify Neon Auth prerequisite; version the separately privileged runtime role/helper/grant provisioning artifact; prove a clean disposable Development branch can initialize from committed migrations. Preserve current runtime restrictions.
- **M1 — Authorization primitives:** Additive membership, invitation, permission, and immutable event structures; role representation changes only as part of a complete migration and API compatibility plan. Preserve `shops.owner_user_id` and existing order ownership.
- **M2 — Identity provisioning:** Transactional Shop Owner approval/provisioning, Shop Staff invite/accept/revoke, Rider canonical linking, and controlled Admin/Super Admin provisioning.
- **M3 — Transaction context + RLS:** Add policies and trusted context on a disposable branch; test owner and runtime behavior, cross-tenant negatives, rollback and connection-pool isolation.
- **M4 — Business APIs:** Only after M0–M3 pass, implement shop/menu, customer address/favourites, checkout/order, shop lifecycle, rider lifecycle, then reviewed settlement/admin endpoints.
- **M5 — Frontend integration:** Add immutable identity/tenant fields to API DTOs, repositories, and UI state; remove device-local operational assumptions only when server persistence is verified.

No step above is authorized/applied by this design document. Database migrations, grants, RLS, Auth configuration, Function deployment, Production changes, and merge each remain behind their respective explicit approval gates.

## 7. Release acceptance criteria

- No user can read or mutate another customer's records.
- No Shop actor can read or mutate another Shop's private data, including child rows, counts, search, exports, and attachments.
- Staff permissions are shop-scoped, deny-by-default, revocable, and auditable.
- A Rider can access only orders currently assigned to the Rider's canonical active record.
- Pending/rejected applicants receive no elevated access.
- Admin and Super Admin cannot be self-provisioned or requested through public endpoints.
- Runtime database privileges are least-privilege and RLS is verified using the runtime identity.
- Migrations can initialize a clean disposable Development branch reproducibly.
- API integration, concurrency, negative authorization, and real-account browser tests pass on the exact release SHA.
- No Production deployment or merge occurs without explicit user approval.
