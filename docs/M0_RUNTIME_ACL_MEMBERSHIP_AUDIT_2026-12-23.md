# M0 Runtime ACL and Membership Audit — 2026-12-23

**Status:** Read-only Development catalog audit. No SQL, GRANT/REVOKE, role, function, schema, migration, Auth, or deployment changes were made.
**Target:** Neon project `steep-hill-42532956`, Development branch `br-cool-grass-bid0kcxw`, database `shwe_mong_hsat`.
**Code baseline inspected:** PR #14 head `a34d3d6102cc89e4d37ae5913bb571e89fd944ed`.
**Production:** Not accessed.

## 1. Role attributes and memberships

Live role attributes:

| Role | Superuser | Create role | Create DB | Replication | BYPASSRLS | Login |
|---|---:|---:|---:|---:|---:|---:|
| `smh_api_runtime` | false | false | false | false | false | true |
| `shwe_mong_hsat_app` | false | true | true | true | true | true |
| `neon_superuser` | false | true | true | true | true | false |

Membership catalog rows:

- `shwe_mong_hsat_app` is a member of `neon_superuser`: INHERIT and SET are true; ADMIN OPTION false.
- `shwe_mong_hsat_app` is a member of `smh_api_runtime`: INHERIT and SET are false; ADMIN OPTION true.

Interpretation: the bootstrap/application role is highly privileged through its `neon_superuser` membership and must never be used as the Function runtime identity. Its ADMIN OPTION over `smh_api_runtime` is also a provisioning authority that should be explicitly documented and controlled. The restricted runtime role itself has no elevated role attributes.

## 2. Effective runtime access checks

PostgreSQL effective privilege checks returned:

| Check as `smh_api_runtime` | Result |
|---|---:|
| SELECT `profiles` | true |
| UPDATE `role_requests` | false |
| SELECT `orders` | false |
| INSERT `orders` | false |
| USAGE `order_status_events_id_seq` | false |
| EXECUTE `ensure_customer_role(uuid)` | true |

The explicit public-schema relation ACL scan found application-table privileges for the runtime role only on:

- `profiles`: table-level SELECT
- `role_requests`: table-level SELECT
- `user_roles`: table-level SELECT

No PUBLIC or runtime explicit relation ACL was found for the other public application tables or sequences. The runtime role has no operational table or sequence access in the inspected catalog.

## 3. Schema ACLs and default privileges

- `public` schema grants USAGE to PUBLIC and `smh_api_runtime`; no CREATE grant was returned for either.
- `neon_auth` schema USAGE is granted to `shwe_mong_hsat_app` with grant option; no runtime or PUBLIC grant was returned in the inspected schema ACL.
- The only default ACL entries returned were for objects created by owner `neon_auth`: SELECT and REFERENCES granted with grant option to `shwe_mong_hsat_app`.
- No default ACL entry was returned for `smh_api_runtime` or PUBLIC.

Default privileges are owner- and schema-specific. This result is not proof about future objects created by other owners; every relevant owner must be checked before a clean-branch provisioning artifact is finalized.

## 4. Function ACL interpretation

`public.ensure_customer_role(uuid)`:

- Owner: `shwe_mong_hsat_app`
- SECURITY DEFINER: true
- Function configuration: `search_path=pg_catalog, public`
- EXECUTE granted to `smh_api_runtime`
- No PUBLIC EXECUTE entry in its explicit ACL
- Body and subject-binding limitation are described in `M0_REPRODUCIBLE_BASELINE_AUDIT_2026-12-23.md`.

The catalog scan also shows PUBLIC EXECUTE on several extension functions (including pgcrypto functions). This is the normal PostgreSQL function default unless revoked; it is not evidence that PUBLIC can execute the application helper. The helper's explicit ACL must be assessed separately, as above.

## 5. Supplementary sequence, schema, and function ACL pass

A further read-only catalog query expanded sequence ACLs, schema ACLs, and function ACLs for `public`, `neon_auth`, and `extensions`. It returned 47 rows without truncation.

- The inspected public sequences `order_rider_notes_id_seq` and `order_status_events_id_seq` are owned by `shwe_mong_hsat_app`. Their explicit SELECT/UPDATE/USAGE ACL entries belong to the owner; no `smh_api_runtime` or PUBLIC sequence grant was returned.
- `smh_api_runtime` has `USAGE` on `public`; it has no `CREATE` privilege there. PUBLIC also has `USAGE`, not CREATE.
- `shwe_mong_hsat_app` has `USAGE` on `neon_auth` with grant option. No `smh_api_runtime` or PUBLIC schema privilege was returned for `neon_auth`.
- The inspected extension functions in `public` (pgcrypto) have PostgreSQL-default PUBLIC EXECUTE ACLs, owned by `cloud_admin`. The application helper `ensure_customer_role(uuid)` is not part of this PUBLIC grant set; its ACL remains explicitly granted to `shwe_mong_hsat_app` and `smh_api_runtime` only.
- No inspected `neon_auth` or `extensions` function ACL entry was returned for the runtime role or PUBLIC.

**Interpretation:** PUBLIC EXECUTE on pgcrypto routines permits use of those extension routines by database roles that can resolve the schema and function. It does not grant table access or authorization to application data. Review whether that default is acceptable as part of the platform extension baseline; do not revoke extension EXECUTE without checking application/platform dependencies.

## 6. Remaining privilege questions

1. The current runtime table-level SELECT on `profiles`, `role_requests`, and `user_roles` is broader than the API's field-level needs. The previously committed least-privilege proposal should be reconciled against the exact live ACL before any change.
2. The app/bootstrap role's ADMIN OPTION over `smh_api_runtime` is a sensitive delegation capability. Determine whether it is required by the operational provisioning workflow and capture the intended grantor/admin boundary in the runbook.
3. The neon_auth default ACL grants SELECT and REFERENCES to the app/bootstrap role. Confirm this is required for migration ownership and does not leak into the Function runtime identity.
4. Do not interpret PUBLIC EXECUTE on standard extension functions as PUBLIC EXECUTE on `ensure_customer_role`.

## 7. Next safe steps

- Complete exact column ACL, object-owner, extension-owner and migration-runner inventory.
- Compare live catalog with the proposed least-privilege grant delta and provisioning runbook.
- Review signed-context implementation and database verifier contract.
- Design a disposable Development child-branch reproducibility test. Creating that branch and applying SQL/provisioning must remain a separate, explicit approval step.
- Do not change grants, roles, schema, RLS, Auth, Function deployment, Production, or PR merge under this audit.

