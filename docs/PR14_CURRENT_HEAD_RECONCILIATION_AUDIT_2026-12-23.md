# PR #14 Current-Head Reconciliation Audit

**Audit date:** 2026-12-24  
**Audited application source HEAD:** `1d95e5388932f46887f0dc0fa4b70afb0d810bcb`  
**Subsequent docs-only commits:** `850ea69cc610e29c0eec308ee2d9965f57bb4cff` and `ced20880e5b27059d7adece9ed527044f6bb9cbf`; latest exact-SHA CI run is pending  
**PR:** #14 — Open / Draft / Unmerged  
**Scope:** Source, workflow, migration, role-policy, and PR-metadata reconciliation. No database writes, Auth changes, deployment, or merge.

## 1. Exact-head CI

GitHub Actions run `51417472411` completed successfully for application source commit `1d95e5388932f46887f0dc0fa4b70afb0d810bcb`. Two later documentation-only commits (`850ea69cc610e29c0eec308ee2d9965f57bb4cff`, `ced20880e5b27059d7adece9ed527044f6bb9cbf`) reconciled the API contract and this audit metadata. The latest exact-SHA CI run `51423036576` is pending and must be verified before any merge consideration.

The `verify` job passed:
- migration source sequence and metadata validation;
- root and Neon Function dependency security audits;
- Node 24 Neon Function bundle and artifact upload;
- TypeScript typecheck;
- unit tests;
- GitHub Pages production build.

This is source/CI evidence only. It does not prove live Neon Auth, OAuth, Function deployment, RLS, tenant isolation, or production readiness. This exact-HEAD CI result is valid for the audited source commit above; any subsequent commit requires a new exact-HEAD CI result.

## 2. Actual Neon Function API surface

At the audited HEAD, `backend/neon-function/index.mjs` exposes:
- `GET /health`
- `GET /v1/me`
- `PATCH /v1/me`

There is **no** `POST /v1/role-requests` route. Unknown routes return 404. The Function currently has no shop, menu, address-book, favourite, checkout, order, rider, Admin-review, Staff-membership, or financial business endpoints.

The API uses verified Neon Managed Auth JWT identity for the caller's profile path, runtime database-identity checking, bounded request parsing, CORS allowlisting, generic errors, request IDs, no-store responses, and rate limiting. These controls do not substitute for tenant authorization or RLS.

## 3. Role policy and provisioning

The product policy is exactly one active application role per account. Multi-role combinations and self-switching/self-elevation are prohibited.

The audited schema/API role set is currently limited to `customer`, `shop_owner`, `rider`, and `admin`. Shop Staff and Super Admin are not persisted roles in the current schema/API. Shop Staff, if later approved, must be a controlled shop-scoped membership rather than a second global role.

Public signup is Customer-only. Shop Owner candidates are selected outside the app and require a controlled, invitation/allowlist-gated signup and explicit Admin approval of the exact authenticated account before Shop Owner provisioning. Rider accounts are externally recruited and Admin-provisioned only. The invite-gated candidate signup and Admin provisioning flows are not implemented. Do not expose public Shop/Rider signup or rely on a client-side role selection.

## 4. Database, runtime and tenant boundary

- Development migration 0003 enforces `UNIQUE(user_id)` on `public.user_roles` and prevents Customer bootstrap from overwriting an existing role.
- The committed migration sequence does not by itself reproduce all privileged runtime prerequisites, including the restricted `smh_api_runtime` identity, exact grants, and the live `ensure_customer_role(uuid)` helper. Clean-install reproducibility remains unproven.
- Development application tables were previously audited with RLS disabled and no application policies. This remains a hard blocker for operational data access.
- The signed-context helper/prototype is not an integrated database-verified RLS identity boundary.
- No shop-membership persistence, Admin Shop Owner/Rider provisioning API, or business API authorization model is complete.

Do not grant operational table access or enable business endpoints until the trusted transaction identity context, RLS policies, server-side authorization, least-privilege grants, and adversarial cross-user/cross-shop tests are implemented together.

## 5. Frontend and persistence status

The app has Customer, Shop, and Rider routes plus the root route; this does not mean four production-ready app shells exist. A dedicated production Admin Control Panel and its provisioning workflow are not complete.

Neon mode deliberately locks operational workflows while the corresponding Neon APIs are absent. Customer browsing/cart and remaining UI interactions must not be represented as server-persisted or as a successfully submitted order. Local/demo state is not a production multi-device data store.

The legacy Supabase adapter is intentionally disabled by the current configuration guard; Neon is the approved backend. Do not re-enable Supabase as a fallback.

## 6. Workflow safety

- CI verifies source/build/tests but does not deploy the Function or Pages.
- The Neon Development deployment workflow is manual/trusted-main gated and targets the Development branch only; it has not been run in this audit.
- The Pages workflow is manual-only and requires a successful CI push run for the selected main-branch SHA; it has not been dispatched.
- No Production branch operation, migration, Auth configuration change, deployment, or merge was performed.

## 6.1 Live Development Function metadata (read-only, 2026-12-23)

A read-only Neon Function metadata lookup for Development branch `br-cool-grass-bid0kcxw`, Function `smhapi`, returned:

- Active/current deployment ID: `43`, status `completed`, runtime `nodejs24`.
- Deployment creation time: `2026-12-20T15:18:18.305050Z`.
- Deployment metadata lists only `DATABASE_URL`, `NEON_AUTH_BASE_URL`, and `NEON_AUTH_JWKS_URL` as environment/secrets; Upstash rate-limit variables are not listed on this active deployment.
- This deployment predates the current PR source HEAD and is not evidence that the current source was deployed.

The current Function source requires `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` for the shared rate limiter; absent credentials cause authenticated profile routes to fail closed with HTTP 503. The manual Development deployment workflow passes these variables from GitHub secrets, but that workflow has not been dispatched in this work. Do not infer the workflow has updated the live Function. Verify deployment metadata and authenticated smoke tests after a separately approved Development deployment.

This metadata lookup did not read or expose secret values and did not change the Function.

## 7. Required remaining gates

1. Complete the full 118-file PR diff audit against current `main`, including regression and security impact review.
2. Make clean Development initialization reproducible with strict migration drift checks and separately reviewed runtime provisioning; rehearse only after explicit approval for a disposable Development branch.
3. Design and implement invitation-gated Shop Owner candidate signup, exact-account Admin approval, and atomic owner/shop provisioning.
4. Implement Admin-only Rider provisioning and canonical rider linkage.
5. Resolve trusted database identity context, implement tenant-aware RLS and least-privilege grants, and run adversarial cross-tenant/IDOR/revocation tests.
6. Implement the existing Customer, Shop, Rider, and Admin business workflows as authorized Neon APIs, then connect the frontend.
7. Run real Development Neon Auth/Google OAuth and browser E2E, including session restoration, logout, role mismatch, mobile layout, and multi-device persistence.
8. Re-run CI for the exact latest commit after this documentation/PR metadata update.
9. Keep the PR Draft/Open/Unmerged until all required gates pass and the user explicitly approves merge.

## 8. PR branch comparison and metadata

- Current PR #14 remains Draft / Open / Unmerged.
- Application source audit baseline: `1d95e5388932f46887f0dc0fa4b70afb0d810bcb`. Two documentation-only commits then advanced the branch; latest observed head before this audit refresh is `ced20880e5b27059d7adece9ed527044f6bb9cbf`.
- GitHub reports 118 changed files, 647 commits ahead of `main`, and 4 commits behind; comparison status is `diverged`. The compare API does not return a commit list for this large comparison. `mergeable=true` is not proof that a blind rebase or merge is safe.
- Merge base is `ec26ec5c6614764e97adf73afc5ff9b1aaeedb29`. The four main-only commits affect only `.github/workflows/ci.yml` and `.github/workflows/page.yml`. Both files have identical Git blob SHAs on `main` and the feature branch (`ci.yml`: `f17a608380ddbdda0dcf0085c3abfc52fc094beb`; `page.yml`: `89dafc57acedb7826bad7c65d72fd4c0d2f00f4c`). This removes a content-level conflict in those two paths, but commit ancestry remains diverged. Do not rebase or merge until the full source audit is complete; no reconciliation operation has been performed.
- This report previously described 109 changed files and an older source SHA/CI run; those references are superseded by this section and the current exact-SHA CI checks.

## 9. Explicit non-actions

This audit does not authorize or perform Development/Production DDL, migration application, grants/revokes, RLS changes, Auth configuration, role provisioning, data backfill, Neon Function deployment, Pages deployment, Production operations, or PR merge. App install packages must wait until all four apps, workflows, and security controls are production-ready.
