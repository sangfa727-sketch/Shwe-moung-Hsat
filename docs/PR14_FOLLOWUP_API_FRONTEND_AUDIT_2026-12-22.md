# PR #14 Follow-up API and Frontend Audit

**Audit date:** 2026-12-22  
**Reviewed HEAD:** `b692547eaa147ad20397ffb0546fb5546cdb375d`  
**PR:** #14 — Draft / Open / Unmerged  
**CI:** Run #361 completed successfully for the reviewed HEAD.  
**Scope:** Read-only source audit. No runtime, schema, deployment, or authorization behavior changed by this report.

## 1. API handler and test coverage

The current Neon Function handler exposes only:
- `GET /health`
- `GET /v1/me`
- `PATCH /v1/me`
- `POST /v1/role-requests`

Unknown routes return 404. The checked-in test inventory contains focused unit tests for JWT validation, request parsing/transactions, rate limiting, role eligibility, signed-context generation, and runtime-role checking. There is no dedicated integration test for the exported Function `fetch()` handler that exercises route dispatch, authentication, CORS, rate-limit ordering, SQL transaction behavior, and response contracts together.

**Required before operational API work:** Add handler-level tests with injected/mock dependencies or a controlled test harness. Cover unauthenticated and authenticated requests, malformed/expired/wrong-issuer/wrong-audience tokens, disallowed origins, all supported methods and unknown routes, body limits, Redis timeout/malformed response, DB failure, rollback, and exact status/body/header contracts. Keep live Neon Auth E2E as a separate gate.

## 2. Neon-mode frontend behavior

The current `components/App.tsx` deliberately prevents Neon Auth identities from entering the Supabase data layer. In Neon Auth mode it:
- Initializes the UI with `seedState()` (demo fixtures).
- Does not hydrate or persist that state through the legacy localStorage store.
- Hides Order History, Shop Owner, Admin, and Rider operational navigation.
- Blocks checkout before the Checkout component can submit an order, showing a message that the Neon Order backend is not connected.
- Keeps Customer browsing/cart interactions as local in-memory demo behavior; these changes are not persisted to Neon or localStorage.

This is a safe separation from the unfinished backend, and the UI has a demo badge. However, the distinction should remain explicit and test-covered so demo shops, menu data, cart changes, or simulated interactions cannot be mistaken for real persisted customer data or a submitted order.

**Required before customer production launch:** Add a persistent, prominent “Demo / not connected to live ordering” state for Neon mode, test that checkout cannot create or confirm a real order, and ensure every action that appears to save customer data either calls a real authorized API or clearly states that it is a demo-only action. Do not remove the demo experience unless product workflow review chooses to do so.

## 3. App-shell and role lifecycle gap

- The repository has `/`, `/customer/`, `/shop/`, and `/rider/` routes.
- There is no dedicated `/admin/` route in the current PR file inventory. The existing Admin component is not a production Admin Control Panel shell.
- The client maps Admin and Super Admin to an internal-admin shell concept, but the persisted role parser currently accepts only Customer, Shop Owner, Rider, and Admin. Shop Staff and Super Admin are not persisted.
- Shop Owner and Rider role requests are stored as pending applications; no Admin review/approval/rejection/provisioning API exists.
- An approved application is not itself access: the frontend explicitly waits for persisted role provisioning.

**Required:** Complete the six-role lifecycle and four-shell routing only in coordination with the approved database identity/membership model and server authorization. Do not expose an Admin route that relies only on client role state.

## 4. Database/runtime reproducibility

The committed application migrations create the application tables and role-request table, but do not provision the restricted `smh_api_runtime` role, its exact column-level grants, or the `ensure_customer_role(uuid)` helper. The separate runbook accurately identifies that a clean branch initialized from application migrations alone is not guaranteed to be API-runnable.

**Required:** Keep the provisioning runbook as a separate, approval-gated infrastructure prerequisite. Before describing a clean-branch setup as reproducible, capture and review exact live Development definitions, prepare an idempotent artifact, and rehearse on a disposable Development child branch. No role/grant/DDL changes are authorized by this audit.

## 5. Deployment workflow checks

The Development deployment workflow:
- Runs only after the named CI workflow completes on `main`.
- Requires the triggering run to be a successful `push`.
- Checks out the exact `workflow_run.head_sha`.
- Requires Neon and both Upstash secrets, deploys the Function to the Development branch, then runs health, unauthenticated, malformed-token, and disallowed-CORS smoke checks.

This is a sound trusted-main gate in source, but it has not yet been exercised against the current PR branch because the PR is not merged. Do not merge merely to test it. First complete the blockers and obtain explicit approval for the Development release path.

## 6. Priority order

1. Add Function-handler integration tests and keep the current API allowlist closed.
2. Finish identity-context verification and the `ensure_customer_role(uuid)` trust-boundary remediation design.
3. Complete six-role provisioning, shop membership, rider linkage, and Admin review contracts.
4. Implement and adversarially test RLS + API authorization before any operational grants or endpoints.
5. Make Neon demo-mode boundaries unmistakable and test no false order/customer-data persistence.
6. Complete all four Neon-backed app workflows, including a dedicated Admin shell.
7. Rehearse clean-branch setup, real Managed Auth/Google OAuth E2E, cross-tenant tests, and browser E2E.
8. Audit the full PR diff against current `main`, then require CI Green on the exact latest SHA and explicit merge approval.

## 7. Explicit non-actions

No DDL, migration execution, GRANT/REVOKE, RLS, Auth configuration, role provisioning, backfill, operational endpoint activation, Neon Function deployment, Production operation, PR merge, or install-package generation was performed or authorized.
