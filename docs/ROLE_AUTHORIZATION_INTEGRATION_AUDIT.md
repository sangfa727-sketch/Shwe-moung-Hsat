# Role Authorization Integration Audit

Date: 2026-12-21
Branch reviewed: `feat/neon-backend-foundation`
Reviewed head: `b9b298c0da6c03324287156d73189a97d8d11c7c`
Scope: read-only review of Auth UI, Neon profile mapping, App routing, API routes, role schema, and tenant-security design. No database changes were made.

## Executive result

The six-role / four-shell policy exists as a standalone frontend contract, but it is not integrated into the authenticated application flow. The current Neon implementation is an identity/profile and role-request foundation, not a working role-based multi-app experience. Do not merge or describe it as complete role-based login.

## Verified findings

### P0 — Authenticated users are not routed to role-specific app shells

- `lib/app-shells.ts` defines four shells and six logical roles.
- `components/App.tsx` does not import or call `shellForRole`, `canEnterShell`, or `availableShells`.
- In Neon mode, the current tab policy explicitly leaves only `home` and `cart` enabled for every authenticated role; `orders`, `owner`, `admin`, and `rider` are disabled.
- Therefore Customer, Shop Owner, Rider, and any future Staff/Admin account all land in the same customer-facing home/cart experience. The four shells do not yet exist as routed application experiences.

### P1 — Session lifecycle observer is implemented; browser verification remains open

- `NeonSessionBridge` uses the Better Auth React adapter's `useSession()` hook and requests a fresh server-owned `/v1/me` profile whenever the observed session changes.
- Missing sessions clear the local Neon profile; stale asynchronous profile reads are canceled when the bridge effect is cleaned up.
- This is stronger than a one-time `getSession()` read, but cross-tab sign-out, token refresh, callback races, and session invalidation still require real browser E2E. It is not a substitute for API authorization.

### P0 — Six logical roles are not supported by the persisted/API role model

- `db/migrations/0001_core_schema.sql` constrains `user_roles.role` to `customer`, `shop_owner`, `rider`, and `admin`.
- `lib/neon-auth.ts` defines `AppRole` with those same four values and filters API role data to those values only.
- `lib/app-shells.ts` now has `parsePersistedRoles()`, which rejects unknown/malformed roles and missing Customer base role rather than silently downgrading them. The current API/schema still supports only four persisted roles; `shop_staff` and `super_admin` cannot be activated yet.
- The profile role selection prioritizes Admin, then Shop Owner, then Rider, and otherwise defaults to Customer. There is no explicit unsupported-role/error state.
- Do not widen the SQL constraint alone: role provisioning, membership scope, permissions, RLS, and API enforcement must be introduced together in a reviewed migration.

### P0 — Role approval is not implemented end-to-end

- Public signup offers Customer, Shop Owner, and Rider only. This correctly excludes Staff/Admin/Super Admin.
- Shop Owner and Rider signup submits a pending `role_requests` record; it does not grant the requested role.
- `GET /v1/me` returns the latest role request status, but no Admin review/approval/rejection API route exists in the reviewed Function.
- The current profile mapper derives effective roles only from `user_roles`; an `approved` request status does not itself grant the role or create the associated shop/rider record.
- Consequently the UI can display that an application was approved, while the effective profile role remains Customer unless a trusted provisioning process separately updates the role and linked resource. That provisioning process is not yet implemented.

### P1 — Shop Staff is not modeled as a tenant-scoped membership

- The proposed design correctly specifies Staff as a shop-scoped membership, not a global role.
- No `shop_memberships` or per-membership permission storage exists in the current migrations.
- No invite acceptance, per-shop permission assignment, or immediate revocation API exists.
- Owner membership consistency with `shops.owner_user_id` is still only a proposal.

### P1 — Backend remains intentionally limited to identity/profile requests

- Current API routes are `GET/PATCH /v1/me`, `POST /v1/role-requests`, and `GET /health`.
- No shop/order/rider operational API is exposed. This is the correct fail-closed boundary until tenant authorization and RLS are ready.
- Development application tables currently have no RLS policies; the restricted runtime role has no access to operational tables. Do not grant operational access before the policy and two-tenant tests exist.

### Positive controls verified

- Public signup role choices exclude Staff, Admin, and Super Admin.
- The API accepts only `shop_owner` or `rider` in public role requests and does not grant either role.
- JWT authentication verifies signature, issuer, audience, explicit EdDSA algorithm, and UUID subject before authenticated routes. The hardened code is in the PR branch and CI artifact; Development Function deployment #43 has not yet been updated.
- The role-shell module explicitly documents that it is a UI contract, not backend authorization.
- Production database changes are not part of this work.

## Required implementation sequence

1. **Authorization contract and persistence design:** settle global roles vs shop memberships, role lifecycle, owner/rider provisioning, admin/super-admin trust boundary, and multi-shop account behavior.
2. **Development schema migration (approval required):** add the minimal membership/permission structures and role lifecycle constraints; preserve existing owner data and compatibility. No DDL until explicit approval.
3. **Server-side authorization layer:** derive user identity only from verified JWT; resolve effective role + active shop membership + permission per request; deny by default.
4. **RLS rollout (approval required):** transaction-local user context, table-by-table policies, runtime-role verification, and no BYPASSRLS/table-owner escape.
5. **Provisioning workflows:** Admin review queue and transactional approval; Shop creation + owner membership; Rider record linking; Shop Owner staff invitations, scoped permissions, and revocation; out-of-band Super Admin provisioning.
6. **Frontend integration:** route each effective role to its permitted shell; support multiple roles/shell selection only when backed by server grants; show pending/rejected states separately from active access.
7. **Security tests:** customer-to-customer IDOR, Shop A vs Shop B isolation, permission-denied direct API calls, immediate revocation, forged/client-supplied IDs, multi-shop permissions, and positive workflow tests.
8. **End-to-end verification:** real Neon Auth user token, browser login/register/reload, approval, role activation, shell routing, API/RLS tests, full CI, and manual UX review.

### P1 — Trusted-main Development deployment gate is implemented but not live-tested

- `.github/workflows/deploy-neon-development.yml` listens for completion of the `CI` workflow on `main`, then requires the triggering run to be a successful `push` event.
- It checks out `github.event.workflow_run.head_sha`, installs the locked Function dependencies, bundles for Node 24, and deploys only to the Neon Development branch.
- Post-deploy smoke checks cover health/database connectivity, unauthenticated and malformed-token 401 responses, and disallowed-origin 403 behavior.
- This gate has not yet been exercised by a successful `main` push because PR #14 remains unmerged. Verify the deployed SHA and smoke checks after an explicitly approved merge; do not treat the workflow definition alone as deployment evidence.

### P1 — Migration reproducibility is incomplete

- Migrations `0001` and `0002` create application tables but do not provision `smh_api_runtime` or `ensure_customer_role(uuid)`.
- The Development runbook describes these as manual provisioning steps. A clean environment created only from committed migrations cannot reproduce the currently working runtime grants/helper.
- Do not add DDL/grants or modify Development/Production until a migration and rollback plan is reviewed and explicitly approved.

### OAuth role-request callback follow-up

- `lib/oauth-routes.ts` maps Customer, Shop Owner, and Rider to `/customer/`, `/shop/`, and `/rider/`; Shop Owner/Rider callbacks carry a `roleRequest` intent query parameter.
- `canContinueRoleRequest()` permits only a Customer account with matching explicit intent or a matching persisted pending/rejected request to enter the role-application screen. An approved request alone does not grant access; the persisted role must change first.
- The role-request screen collects name and Myanmar phone, requires a shop name for Shop Owner, and accepts an optional vehicle note for Rider. The API still grants only the Customer base role; Admin approval/provisioning is not implemented.
- Unit tests cover callback URL mapping and role-request continuation rules. Real Google OAuth/browser callback E2E remains unverified.

## Gate / decision

- No DDL or Development DB mutation performed.
- No Production DB mutation performed.
- No operational table grants or business endpoints enabled.
- PR #14 remains Draft/Open/Unmerged.
- This audit does not authorize merge. Continue only with safe code/docs work until a concrete schema migration is proposed for explicit approval.


### Session lifecycle follow-up

- Neon Auth session lifecycle is now observed through `BetterAuthReactAdapter`'s `useSession()` hook in a dedicated bridge mounted across loading, auth-screen, and app states. Session changes trigger a fresh server-owned `/v1/me` profile read; missing sessions clear the local profile. The bridge cancels stale async profile reads on cleanup. This improves client session freshness but does not replace server-side API authorization or prove cross-tab behavior in a real browser E2E.
