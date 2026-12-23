# Role, Shop Membership, and Tenant Security Design

Status: proposed design only. This document does not apply database changes.

## 1. Goals and non-goals

- Preserve four application shells and six logical roles: Customer, Shop Owner, Shop Staff, Rider, Admin, Super Admin.
- Keep one shared Neon Auth identity, one application database, and one server-side API.
- Enforce authorization in the API and PostgreSQL, not by hiding frontend screens.
- Support users who own or work for more than one shop.
- Prevent cross-shop access, privilege escalation, and self-assignment of privileged roles.
- Do not change the production branch. Do not expose operational business endpoints until authorization and RLS tests pass.

## 2. Role model

Separate global application capabilities from shop-scoped membership:

- Customer: global self-service role; owns their profile, addresses, favourites, and orders.
- Shop Owner: approved application role, but access to a particular shop is still checked against an active owner membership for that shop.
- Shop Staff: shop-scoped membership role, never a global grant that automatically opens every shop.
- Rider: approved application role plus an active rider record linked to the authenticated user.
- Admin: trusted internal role, granted only through a controlled administrative process.
- Super Admin: highest internal role, provisioned out-of-band by an operator; never available through public registration or ordinary Admin UI.

The existing `user_roles` table currently supports only customer, shop_owner, rider, and admin. A future migration must be reviewed as a coordinated role-model change; do not merely append role strings and assume authorization is complete.

## 3. Proposed shop membership model

Introduce a `shop_memberships` table with, at minimum:

- `id` UUID primary key
- `shop_id` UUID foreign key to `shops(id)`
- `user_id` UUID foreign key to `profiles(user_id)`
- `membership_role` constrained to `owner` or `staff`
- `status` constrained to `invited`, `active`, `suspended`, or `revoked`
- `invited_by` UUID, `activated_at`, `revoked_at`, `created_at`, `updated_at`

Add a unique constraint preventing duplicate current memberships for the same shop/user. Add indexes beginning with `shop_id` and `user_id` for tenant and user lookups.

The current `shops.owner_user_id` field is already used as the shop's owner identity. During a compatibility period, keep it and enforce that the active owner membership matches it. Do not silently backfill staff or infer membership from frontend/localStorage data. A later migration may remove the duplicate owner field only after all code and data have moved to the membership source of truth.

## 4. Permission model

Use a controlled permission catalogue rather than arbitrary client-supplied permission strings. Suggested initial permissions:

The canonical action catalogue is defined in `SHOP_MEMBERSHIP_PERMISSION_MODEL.md` and must match `SHOP_MEMBERSHIP_SCHEMA_PROPOSAL.md` exactly:

- Shop profile/settings: `shop.profile.read`, `shop.profile.update`, `shop.hours.update`, `shop.status.update`.
- Menu: `menu.read`, `menu.create`, `menu.update`, `menu.archive`.
- Orders: `orders.read`, `orders.accept`, `orders.reject`, `orders.prepare`, `orders.mark_ready`.
- Staff administration: `staff.read`, `staff.invite`, `staff.permissions.manage`, `staff.suspend`, `staff.revoke`.
- Reports: `reports.read`.

`staff.permissions.manage` is the sole canonical grant-management key; `staff.permissions.update` is deprecated and must not be accepted as an alias. Owners receive a fixed server-side policy for their own active shop membership; owner capabilities are not editable staff grants. Staff receive zero permissions by default and only explicit grants for their own active membership. Deny by default. Staff cannot grant owner/admin/super-admin privileges, modify shop ownership, manage their own grants, or delegate permissions to other staff. Settlement, payout, refunds/payment capture, platform billing, tax configuration, platform settings, and unrestricted customer PII export are excluded from staff grants. Revocation must take effect on the next request; avoid long-lived authorization caches.

Permission storage may be normalized as `shop_membership_permissions(membership_id, permission_key, granted_by, created_at)`, with a foreign key to the membership and a constrained permission key. Do not store authorization truth solely in browser state or JWT custom metadata.

## 5. Resource authorization matrix

| Resource/action | Customer | Shop Owner | Shop Staff | Rider | Admin | Super Admin |
|---|---|---|---|---|---|---|
| Own profile | Own | Own | Own | Own | Own | Own |
| Customer addresses | Own | Own | Own | Own | Explicit support workflow | Explicit support workflow |
| Shop profile/menu | Approved public read | Own active shop | Membership + permission | No | Explicit admin action | Yes |
| Shop orders | No, except own order summary | Own active shop | Membership + order permission | Assigned delivery subset | Explicit admin action | Yes |
| Rider delivery data | No | No | No | Own assigned orders | Explicit admin action | Yes |
| Staff membership | No | Own shop; cannot elevate beyond owner policy | No owner-level administration | No | Explicit admin action | Yes |
| Global role grants | No | No | No | No | Limited approved grants | Out-of-band control |

All reads and writes must be checked per resource. A role label alone is insufficient.

## 6. RLS and request identity

- The API must verify the Neon Auth JWT signature, issuer, expiry, and UUID subject before starting an authenticated database operation.
- Use a transaction for each protected operation. Propagate the verified user identity only through the signed, short-lived context envelope defined in `RLS_CONTEXT_INTEGRITY_DESIGN.md`; the Function sets that envelope transaction-locally, never as a session-level setting on a pooled connection.
- RLS helpers must verify the envelope's signature, expiry, audience, version, and subject before exposing an identity to policy predicates. A raw `app.user_id` or other custom GUC is untrusted input and must never be consumed directly as authorization identity.
- The signing key must remain server-side and unavailable to `smh_api_runtime`; database verification must use a narrowly scoped protected verifier. Missing, malformed, expired, or invalid context fails closed.
- The API must use parameterized SQL and must not accept user identity, role, membership status, or permission grants from request bodies.
- RLS is defense in depth, not a replacement for API authorization. Signed context integrity does not make SQL injection acceptable; parameterization and SQL-injection testing remain mandatory.
- Enable and FORCE RLS where appropriate; audit table owners, SECURITY DEFINER functions, grants, verifier key custody, and BYPASSRLS status. Ensure the runtime role is not the table owner and cannot bypass RLS or read signing/verification key material.
- Do not enable business endpoints until the verifier, policies, and pool-isolation behavior are tested with the actual restricted runtime role and separate user contexts.

## 7. Resource-specific policy requirements

- `profiles`: a user can read/update only their own profile; privileged support access must be explicit and audited.
- `customer_addresses` and `customer_favourite_shops`: owner-only by authenticated user ID.
- `shops`: public reads limited to approved, non-suspended shops; private writes require active owner membership and specific permission.
- `menu_items` and `shop_menu_categories`: tenant checks must resolve through the parent shop membership.
- `orders`: customer reads only own orders; owner/staff reads only orders for their active shop membership; riders read only orders assigned to their rider record.
- `order_items`, `order_status_events`, `order_rider_notes`, and `settlement_marks`: authorization must derive through the parent order/shop/rider relationship, not merely trust a supplied `shop_id`.
- `riders`: a rider reads their own rider record; assignment and status changes require explicit rider/admin service rules.
- Any legacy `role_requests` data grants no authority. Self-service Shop Owner/Rider requests must be removed; Admin provisioning must target the exact authenticated account UUID and be audited.

## 8. Controlled provisioning flows

1. Public signup creates only a Customer account. Shop App access before Admin approval is a non-privileged onboarding state and cannot authorize Shop APIs.
2. Shop Owner is externally recruited. Admin provides Shop App access; the candidate signs up using their own email; Admin approves the exact authenticated account UUID and replaces its sole Customer role with Shop Owner. No self-service Shop Owner/Rider role request exists.
3. Shop creation is a separate validated service. It creates the shop and matching owner membership in one transaction; the owner membership must match `shops.owner_user_id`.
4. Shop Owner invites Staff to one specific shop. Invitation acceptance binds the authenticated user to that shop only. Owner assigns a subset of the permission catalogue.
5. Rider is externally recruited and provisioned only by Admin. Provisioning replaces the account's sole active application role with Rider and links one rider record in the same transaction; no public Rider application exists.
6. Admin grants are limited to trusted internal provisioning; Super Admin creation and recovery are out-of-band and audited.
7. Revocation updates membership status and invalidates any relevant cache/session assumptions immediately.

## 9. Required security and regression tests

- No identity context: protected table reads/writes return no rows or are denied.
- Customer A cannot read/update Customer B profile, addresses, favourites, or orders.
- Shop A owner/staff cannot read, mutate, infer, or enumerate Shop B shops, menus, orders, notes, events, or settlement data.
- Staff without a permission cannot perform that action even when calling the API directly.
- Revoked staff membership loses access on the very next request.
- A staff member in two shops gets only the permissions granted separately in each shop.
- Owner A cannot invite a staff member to Shop B or grant a permission outside the owner policy.
- A rider cannot read or update another rider's assigned deliveries.
- A customer cannot submit `admin`, `super_admin`, `shop_staff`, or an arbitrary role through public registration.
- A forged JWT, wrong issuer, expired token, non-UUID subject, and client-supplied user/shop/rider IDs are rejected or ignored.
- Concurrent invite acceptance, revocation, role approval, and order assignment preserve uniqueness and authorization invariants.
- Test with the actual `smh_api_runtime` role; verify it cannot access ungranted tables, alter roles, disable RLS, or bypass policies.
- Include positive tests as well as negative tests so legitimate owner, staff, customer, and rider workflows remain functional.

## 10. Safe implementation sequence

1. Confirm existing schema, migration files, API routes, frontend role assumptions, and data ownership; keep this phase read-only.
2. Add migration tests and a reviewed schema proposal for memberships/permissions and role provisioning.
3. Implement transactional identity context and API authorization helpers with unit tests.
4. Apply additive migrations to Development only after explicit approval; do not touch Production.
5. Enable RLS table-by-table and test with the restricted runtime role.
6. Add owner/staff invitation, permission, revocation, and admin approval services.
7. Run two-tenant integration tests, IDOR tests, API tests, full unit/typecheck/build/CI, and frontend regression tests.
8. Only then migrate operational data adapters and expose business endpoints.

## 11. Current verified blockers

- No RLS policies currently exist on the Development application tables.
- `user_roles` supports only customer, shop_owner, rider, and admin.
- No shop membership or per-shop permission tables exist.
- The API currently exposes profile and role-request routes only; it does not yet perform shop/order/rider resource authorization.
- Real Neon Auth user-token success and profile/role-request integration tests remain pending.
- Production database has not been modified.
