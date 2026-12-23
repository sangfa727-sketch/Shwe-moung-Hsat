# M0 Least-Privilege Grant Delta — Review Only

**Status:** Proposed privilege delta only. Do not execute without separate explicit approval.
**Target for any future application:** Neon Development branch `br-cool-grass-bid0kcxw`, database `shwe_mong_hsat`.
**Production:** Out of scope and not accessed.
**Source baseline:** `docs/M0_REPRODUCIBLE_BASELINE_AUDIT_2026-12-23.md`, migrations `db/migrations/0001_core_schema.sql` and `0002_role_registration_requests.sql`, current `backend/neon-function/index.mjs`.

## 1. API query-to-column map

The current Function has only profile and role-request data paths:

| Object | Current SQL use | Minimum column-level privilege candidate |
|---|---|---|
| `profiles` | `INSERT ... ON CONFLICT DO UPDATE`, `PATCH UPDATE`, `RETURNING user_id, display_name, phone` | SELECT `user_id, display_name, phone`; INSERT `user_id, display_name, phone`; UPDATE `display_name, phone, updated_at` |
| `user_roles` | `SELECT role FROM ... WHERE user_id = $1` | SELECT `user_id, role` |
| `role_requests` | INSERT fields and RETURNING `id, requested_role, status, requested_at`; eligibility SELECT by `user_id` and `status`, returning `requested_role`; profile GET SELECT by `user_id`, ORDER BY `requested_at` | SELECT `id, user_id, requested_role, status, requested_at`; INSERT `user_id, requested_role, applicant_name, phone, shop_name, vehicle_note`; **no UPDATE privilege required by current API** |

The SELECT column lists include columns used in WHERE, ORDER BY, conflict expressions, and RETURNING. Reconfirm against the exact deployed Function bundle and PostgreSQL privilege semantics before applying.

## 2. Proposed SQL delta (not executed)

The following is a review draft, not a migration and not authorization to apply:

```sql
-- Remove broad table-level read privileges before adding narrow column reads.
REVOKE SELECT ON TABLE public.profiles FROM smh_api_runtime;
REVOKE SELECT ON TABLE public.user_roles FROM smh_api_runtime;
REVOKE SELECT ON TABLE public.role_requests FROM smh_api_runtime;

GRANT SELECT (user_id, display_name, phone)
  ON TABLE public.profiles TO smh_api_runtime;
GRANT SELECT (user_id, role)
  ON TABLE public.user_roles TO smh_api_runtime;
GRANT SELECT (id, user_id, requested_role, status, requested_at)
  ON TABLE public.role_requests TO smh_api_runtime;

-- Role-request editing is not implemented by any current Function endpoint.
REVOKE UPDATE ON TABLE public.role_requests FROM smh_api_runtime;
REVOKE UPDATE (applicant_name, phone, requested_role, requested_at, shop_name, vehicle_note)
  ON TABLE public.role_requests FROM smh_api_runtime;
```

Existing intended INSERT and profile UPDATE column grants are not changed by this draft. Do not assume this script is complete until live ACLs, inherited role memberships, PUBLIC grants, schema privileges, default privileges, and object ownership have been captured. If unexpected table/column privileges exist, stop and derive a complete delta from the catalog rather than broadening this draft.

## 3. Important execution caveats

1. PostgreSQL column-level SELECT must cover columns used in predicates/order expressions as well as the visible projection; the proposed lists account for current query text.
2. `INSERT ... ON CONFLICT DO UPDATE` and `RETURNING` privilege checks must be verified on a disposable branch using the exact runtime role.
3. Revoking table-level SELECT does not automatically remove separately granted column-level SELECT; inspect and revoke any unexpected column ACLs individually.
4. Check role memberships and inherited privileges. A narrow direct ACL is ineffective if the runtime role inherits a broader role.
5. Check schema USAGE, sequences, function EXECUTE, default privileges and SECURITY DEFINER function ACLs separately.
6. Current `ensure_customer_role(uuid)` remains an identity-binding limitation: the Function passes the verified JWT subject, but the helper itself accepts an arbitrary UUID from any SQL caller with EXECUTE. Do not expand its use or treat it as a general authorization mechanism.
7. Keep all operational tables denied. This delta does not authorize access to shops, menus, orders, riders, addresses, favourites, settings, or settlements.
8. Do not add RLS, alter roles, change credentials, or deploy the Function as part of this grant review.

## 4. Verification gates before any future apply

- [ ] Capture exact current ACLs, role memberships, schema privileges, sequence privileges, function ACLs and default privileges on the target Development branch.
- [ ] Compare current API source and generated Function bundle to this query map.
- [ ] Apply this draft only on a disposable Development child branch after separate approval.
- [ ] Run the exact profile GET/PATCH and role-request POST tests as `smh_api_runtime`.
- [ ] Confirm hidden columns cannot be selected, role_requests cannot be updated, and `user_roles` cannot be mutated.
- [ ] Confirm all operational tables and unapproved functions remain denied.
- [ ] Verify both direct and inherited privileges; inspect `has_table_privilege` and `has_column_privilege` results.
- [ ] Record before/after catalog evidence and clean-branch reproducibility.
- [ ] Require exact-head CI Green and separate approval before any merge or deployment.

## 5. Migration reproducibility observations

The two application migration files use `CREATE ... IF NOT EXISTS` and record versions with `ON CONFLICT (version) DO NOTHING`. This supports repeat invocation for already-created objects, but it does not prove schema equivalence: an existing object with a mismatched definition, or a version row with an incorrect name, can be silently accepted. A future migration runner should compare both version and name, execute each migration transactionally where supported, and fail on drift rather than treating `IF NOT EXISTS` as a schema validator.

Migration 0001 also depends on the Neon Managed Auth relation `neon_auth."user"` and extension-creation permission. A clean-branch test must provision/verify those prerequisites explicitly; the two SQL files alone are not a self-contained database bootstrap.

## 6. Current decision

**No database changes made.** This document is a reviewed proposal only. The current API remains deliberately limited to health, profile, and role-request operations. Keep PR #14 Draft/Open/Unmerged and do not deploy.
