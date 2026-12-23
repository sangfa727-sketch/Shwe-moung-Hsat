# M0 Least-Privilege Grant Delta — Review Only

**Status:** Reviewed provisioning source artifact prepared; not executed.
**Target for any future application:** Disposable Development child branch only, after explicit approval.
**Production:** Out of scope and not accessed.
**Source baseline:** Current backend/neon-function/index.mjs and migrations 0001–0004.

## 1. Audited API query-to-column map

The current Function has only health and profile data paths. It has no role-request endpoint.

| Object | Current SQL use | Required privilege candidate |
|---|---|---|
| profiles | GET inserts (user_id, display_name), handles conflict update, returns user_id/display_name/phone; PATCH filters by user_id, updates display_name/phone/updated_at, returns profile fields | SELECT (user_id, display_name, phone); INSERT (user_id, display_name); UPDATE (display_name, phone, updated_at) |
| user_roles | GET selects role filtered by user_id | SELECT (user_id, role) |
| role_requests | No current Function query | No privileges |

The provisioning artifact at db/provisioning/0001_profile_runtime_grants.sql implements this narrow profile-only grant set and revokes role_requests, operational table and sequence privileges.

## 2. Important PostgreSQL privilege considerations

1. SELECT must cover columns used in predicates, conflict expressions and RETURNING as well as visible projections.
2. INSERT ... ON CONFLICT DO UPDATE and RETURNING must be verified using the exact runtime role.
3. Revoking table-level grants does not remove separately granted column-level privileges; inspect direct and inherited ACLs.
4. Check role memberships, PUBLIC grants, schema privileges, sequences, function EXECUTE, default privileges and object ownership separately.
5. Migration 0004 revokes PUBLIC EXECUTE on ensure_customer_role(uuid); runtime EXECUTE is granted separately by the provisioning artifact.
6. The helper accepts a caller-supplied UUID. The Function passes the verified JWT subject, but the helper itself does not bind the UUID to authenticated database context.
7. Keep all operational tables denied. This source artifact does not authorize access to shops, menus, orders, riders, addresses, favourites, settings or settlements.
8. Do not add RLS, alter roles, change credentials or deploy the Function as part of this grant review.

## 3. Verification gates before any future apply

- [ ] Confirm exact disposable branch and migration history.
- [ ] Capture current role attributes, memberships, ACLs, PUBLIC grants and default privileges.
- [ ] Compare current API source and deployed bundle to the query map.
- [ ] Apply migration 0004 only after separate approval.
- [ ] Apply the provisioning artifact only after separate approval.
- [ ] Run profile GET/PATCH tests as smh_api_runtime.
- [ ] Confirm hidden columns cannot be selected, role_requests cannot be accessed, and user_roles cannot be mutated.
- [ ] Confirm all operational tables and sequences remain denied.
- [ ] Verify direct and inherited privileges.
- [ ] Record before/after catalog evidence and clean-branch reproducibility.
- [ ] Require exact-head CI Green and separate approval before merge or deployment.

## 4. Current decision

No database changes were made in this work. Migration 0004 and the runtime provisioning SQL are source artifacts only. The current API remains limited to health and profile GET/PATCH. Keep PR #14 Draft/Open/Unmerged and do not deploy.
