# Role Authorization Integration Audit

Date: 2026-12-21
Branch reviewed: `feat/neon-backend-foundation`
Reviewed head: `614f32d6002f85c5cf8e2bb8ab949d2754c26d86`
Scope: read-only review of Auth UI, Neon profile mapping, App routing, API routes, role schema, and tenant-security design. No database changes were made.

## Executive result

The six-role / four-shell policy exists as a standalone frontend contract, but it is not integrated into the authenticated application flow. The current Neon implementation is an identity/profile and role-request foundation, not a working role-based multi-app experience. Do not merge or describe it as complete role-based login.

## Verified findings

- CI run #182 (`50768776525`) passed for reviewed head `b58ce75ad7d42a580e512ed2fd7823c6e7366d61`: dependency audits, Node 24 Function bundle, TypeScript, unit tests, and GitHub Pages build. A later commit requires a new exact-head CI result.

### P0 — Authenticated users are not routed to role-specific app shells

- `lib/app-shells.ts` defines four shells, six logical roles, `availableShells()`, and `canEnterShell()`; unit tests verify mapping and de-duplication for multi-role inputs.
- `components/App.tsx` does not integrate these helpers into authenticated routing or provide a shell chooser.
- In Neon mode, only `home` and `cart` are enabled for every authenticated role; `orders`, `owner`, `admin`, and `rider` are disabled.
- `handleNeonProfile()` compares the single primary `remote.role` with route `appContext`; it does not check the complete `remote.roles` set. A multi-role account therefore cannot reliably select another permitted shell, and a route mismatch may sign out an account despite another assigned role authorizing that shell.
- This is a frontend integration gap, not an API authorization bypass. The backend must independently authorize every protected operation.

### P1 — Session lifecycle observer is implemented; browser verification remains open

- `NeonSessionBridge` uses the Better Auth React adapter's `useSession()` hook and requests a fresh server-owned `/v1/me` profile whenever the observed session changes.
- Missing sessions clear the local Neon profile; stale asynchronous profile reads are canceled when the bridge effect is cleaned up.
- This is stronger than a one-time `getSession()` read, but cross-tab sign-out, token refresh, callback races, and session invalidation still require real browser E2E. It is not a substitute for API authorization.

### P0 — Six logical roles are not supported by the persisted/API role model

- `db/migrations/0001_core_schema.sql` constrains `user_roles.role` to `customer`, `shop_owner`, `rider`, and `admin`.
- `lib/neon-auth.ts` exposes both `roles` and a single compatibility `role`; `parsePersistedRoles()` validates the full role array and rejects unknown/malformed roles or a missing Customer base role.
- The current schema/API supports only four persisted roles: `customer`, `shop_owner`, `rider`, and `admin`; `shop_staff` and `super_admin` cannot be activated. The profile mapper selects one primary role (Admin, then Shop Owner, then Rider, otherwise Customer), so callers that inspect only `role` discard multi-role context.
- The role array is available at the profile boundary, but neither a shell chooser nor complete multi-role route authorization is wired into `App.tsx`.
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


### Role-request API eligibility follow-up (2026-12-21)

- Source review found that `POST /v1/role-requests` trusted the frontend's Customer-only onboarding restriction and did not independently verify the caller's persisted roles. An elevated or multi-role account could submit a redundant request (without receiving the requested role).
- The API now reads the caller's persisted roles inside the same transaction before changing profile data or inserting/upserting a request. Only the exact role set `[customer]` is accepted; empty, elevated, and multi-role sets receive HTTP 403. The denial path performs no profile/request write.
- Eligibility logic is isolated in `backend/neon-function/role-request-utils.mjs`; unit tests cover Customer-only acceptance and empty, elevated, multi-role, null, undefined, and malformed inputs.
- This closes the identified API policy gap for the current role model. It does not implement Admin approval/provisioning, role lifecycle locking, or general backend authorization for operational endpoints. Full API integration tests and exact-head CI remain required.


## Current PR #14 HEAD follow-up — 2026-12-23

This section supersedes earlier findings in this document where they describe the previous Customer-only role-request gate or the earlier single-role frontend routing implementation. The older findings are retained as audit history, not as the current source state.

### Multi-role role-request eligibility

- Frontend `canContinueRoleRequest()` now evaluates the full persisted role array, requires the Customer baseline, rejects a target role already assigned, and permits an additional unrelated elevated role when the request intent/state matches.
- Backend `getRoleRequestEligibility()` independently reads persisted `user_roles` inside the transaction. It requires Customer, rejects an already-assigned target role, rejects both same-role and different-role pending requests, and does not silently replace pending intent.
- `POST /v1/role-requests` serializes submissions per user with a transaction-scoped advisory lock before checking eligibility and inserting the request.
- This is still request submission only. It does not implement Admin review, role grants, Shop/Rider provisioning, or business authorization.

### Neon operational workflow fail-closed UI

- Neon Auth mode now passes an explicit read-only guard to the Shop Owner and Rider views.
- Shop Owner local-only shop application/menu/order/settlement controls are not rendered in Neon mode because the operational Neon APIs and tenant-scoped persistence are not implemented.
- Rider local demo selection, delivery-state mutations, and settlement controls are not rendered in Neon mode because Rider identity linking, order assignment, delivery APIs, and settlement authorization are not implemented.
- These guards do not change the unconnected Demo experience. They are UX safety controls only; future API authorization and RLS remain mandatory.
- Unit tests assert the Shop and Rider Neon operational capability flags remain disabled until their server-side APIs and authorization gates are implemented; the UI components consume these capability flags.

### Remaining authorization blockers (unchanged)

- Admin review/approval/rejection APIs and transactional role provisioning remain absent.
- Shop application persistence, shop approval, active owner membership, Shop Staff invitation/acceptance, per-shop permissions, audit events, and revocation remain unimplemented.
- Rider provisioning must atomically link the authenticated user to a canonical rider record and grant the approved Rider role; this workflow remains unimplemented.
- Admin and Super Admin provisioning boundaries remain unimplemented; neither role may be publicly requested.
- Operational tables remain outside the restricted runtime role's grants and Development RLS is not enabled. Do not expose operational endpoints or expand runtime grants before the separately approved schema/RLS design is implemented.
- Neon Auth mode continues to use device-local operational state only for non-authoritative preview data. No Shop/Rider business workflow should be treated as server-persisted or production-ready.
