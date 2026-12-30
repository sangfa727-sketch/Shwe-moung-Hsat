# App Owner Production Promotion Plan

Status: planning and audit record only — no Production operation is authorized.
Last audited source:
- Development PR #38 branch: `port-pr37-ui-to-development`
- Audited source commit: `1eaf23798558021f7dc761d05d4563d9f034a4c9`
- Production branch: `main`

## 1. Current architecture facts

### Production `main`
- `app/page.tsx` renders `components/App.tsx`.
- `components/App.tsx` is the legacy combined Customer/Shop Owner/Admin/Rider application.
- The legacy data/auth path imports Supabase modules (including `lib/supabase.ts`).
- `components/Admin.tsx` is the legacy Admin interface and is not the accepted Neon App Owner Console.
- `components/NeonAdmin.tsx`, `components/OwnerApp.tsx`, and the Neon Auth/API modules are not present on the audited `main` snapshot.

### Development PR #38
- `app/page.tsx` selects `OwnerApp` only when `NEXT_PUBLIC_OWNER_ANDROID === "true"`; otherwise it renders the legacy `App`.
- `OwnerApp` authenticates through Neon Managed Auth, obtains the profile from the Neon Function API, and only renders the Console for the verified `admin + appOwner` identity.
- The Console uses `NeonAdmin` and Neon API modules; the browser does not connect directly to the database.
- The Owner Console currently contains a hard-coded Development environment label. This must become an explicit, validated build-time environment label before any Production build.
- The Android workflow builds the App Owner-only static shell using the Owner build flag. This must remain distinct from the general customer application build.

### Branch / integration posture
- PR #38 targets `development`, not `main`.
- At the audited comparison, the PR head and `main` have diverged (88 commits ahead and 10 behind). Re-fetch the comparison immediately before any integration operation.
- PR #38 is not a UI-only change: it includes Neon Auth/API/backend, migrations, storage integration, workflows, dependencies, and application entry-point changes.
- A UI-only cherry-pick or copying `NeonAdmin.tsx` into `main` is unsafe and is not an acceptable promotion strategy.

## 2. Required promotion stages

### Stage A — Freeze and validate the accepted UI
- Treat `docs/APP_OWNER_UI_UX_BASELINE.md` as the non-regression contract.
- Keep the accepted category icon/color presentation, image upload, circular crop, one-finger pan, two-finger pinch, zoom-out fit, and save/persistence behavior.
- Verify the baseline against the exact source commit; do not use screenshots or historical code as the only source of truth.
- Keep user-visible technical keys out of normal workflows.

### Stage B — Reconcile application architecture
- Re-fetch `main`, `development`, PR #38 head, merge base, and all changed paths.
- Produce a conflict and impact matrix for the app entry point, route/build modes, shared components, auth, API clients, Supabase legacy modules, Neon modules, package/runtime versions, and static-export/Capacitor configuration.
- Preserve the existing Customer, Shop Owner, Rider, and Admin entry paths. The App Owner Console must be a separately gated surface, not a replacement for the customer app.
- Define separate, explicit build targets for the general app and App Owner Android shell. Do not rely on a developer's local environment to select the target.
- Make environment identity explicit (Development vs Production) and fail the build if the target environment is missing or inconsistent.
- Keep Neon as the approved backend for the new Owner implementation. Do not silently reintroduce Supabase as the Owner data/auth backend.

### Stage C — Auth and API security
- Confirm the exact designated App Owner Auth identity exists in the target environment before enabling the Console.
- Verify JWT signature, issuer, audience, expiry, subject, and allowed algorithm server-side.
- Derive user identity and App Owner authority only from verified server-side identity/profile data. Never accept client-provided role, owner flag, user ID, or shop scope as authority.
- Keep all database access behind the Neon Function API and restricted runtime identity; no database owner credentials or direct SQL access in the Android client.
- Exercise unauthenticated, expired/invalid token, non-owner Admin, ordinary user, and revoked-owner cases. Every unauthorized path must fail closed.
- Review CORS, rate limits, request bounds, cache headers, error handling, audit events, and least-privilege grants against the exact release SHA.

### Stage D — Database and migration readiness
- Reconcile migration source sequence, applied history, names, checksums, prerequisites, role grants, and postconditions separately for Development and Production.
- Development currently has migration history through v14; v13 and v14 have NULL checksums. Migration 0015 is a read-only migration-status function and is source-tested in CI; its live application status must be checked read-only before relying on it.
- Production currently has history through v5 and is missing the required `smh_api_runtime`, `smh_admin_authority_owner`, `smh_customer_bootstrap_owner` roles and the exact designated App Owner Auth identity.
- Production migration 0006 depends on `smh_api_runtime`; migration 0012 depends on the exact App Owner Auth identity and creates authority records. Therefore Production cannot safely advance through the later migrations until prerequisites and the complete ordered migration plan are independently reviewed.
- Run read-only preflight first. Resolve every gap, name drift, checksum mismatch/absence, missing role, missing Auth identity, grant, and migration postcondition before considering Apply.
- Never adopt NULL checksums in Production. Never bulk-apply migrations. Apply one reviewed migration at a time through a protected operator workflow only after separate explicit approval.
- Do not provision a passwordless account or expose credentials in logs.

### Stage E — Storage and image lifecycle
- Verify the Production bucket, region, access policy, HTTPS origin, signed upload behavior, content-type/signature validation, size limits, and object-key isolation.
- Verify image upload, category record linkage, public/private access expectations, and persistence across logout/login.
- Upload-before-record creation can leave orphaned objects. Replacing/clearing photos can also leave old objects. Do not add automatic deletion until a read-only orphan planner is validated with a grace period, DB-reference recheck, dry-run evidence, and separate explicit approval for destructive deletion.
- Never copy Development object URLs or storage configuration into Production.

### Stage F — Build, release, and rollback
- Require completed exact-SHA CI for all relevant jobs, including dependency audits, migration tests, TypeScript, unit tests, web build, and Owner APK build.
- Verify the artifact's source SHA, integrity, contents, and SHA-256; provide a direct APK rather than requiring mobile ZIP extraction.
- Complete phone E2E for login, authorization, category CRUD, image upload/crop/persistence, wards, orders, logout/login, and error/recovery paths. Tablet layout must be checked in responsive emulation or an available physical device before claiming tablet verification.
- Deploy to Development first and verify health/auth/CORS/API/Storage and real app workflows.
- Define rollback for app build, Neon Function deployment, and schema changes separately. A database migration may not be safely reversible; require a forward-fix or restore plan before applying.
- Production release requires a separately reviewed release commit and explicit approval for merge, each Production migration/apply, and Production deployment. Approval for Development deployment does not authorize Production operations.

## 3. Promotion blockers — current

- [ ] PR #38 full diff and security/regression audit against the latest `main`.
- [ ] Reconcile branch divergence and main-only commits without force-push or unreviewed rebase.
- [ ] Separate Customer app and App Owner build targets with environment-safe configuration.
- [ ] Replace hard-coded Development environment label with validated build metadata.
- [ ] Confirm complete Neon Auth/API/Owner authorization behavior with adversarial E2E tests.
- [ ] Resolve Production role and designated Auth identity prerequisites.
- [ ] Complete Production migration preflight and one-by-one migration review.
- [ ] Validate Production Storage policy and image lifecycle.
- [ ] Define tested rollback / forward-fix plan.
- [ ] Complete exact-SHA CI and phone E2E for the release candidate.
- [ ] Obtain explicit approval for each gated Production action.

## 4. Explicitly out of scope without approval

This plan does not authorize:
- merging PR #38 or PR #14;
- changing `main` or deploying Production;
- applying or editing Production database migrations, grants, roles, or Auth users;
- writing, replacing, or deleting Production Storage objects;
- enabling Owner Console access for non-designated identities;
- removing or replacing any existing Customer, Shop Owner, Rider, or Admin workflow.

## 5. Current verified CI record

For source commit `1eaf23798558021f7dc761d05d4563d9f034a4c9`:
- GitHub Actions run: `52763198500`
- Verification job: success (migration validation, dependency audits, PostgreSQL 0015 integration test, Neon Function bundle, TypeScript, unit tests, GitHub Pages build).
- Owner Android APK job: success after retrying the failed job; static Owner shell build, Capacitor sync, APK build, and artifact upload all completed.
- Owner APK artifact ID: `18246772052`, name `shwe-mong-hsat-owner-android-debug`, SHA-256 digest of artifact ZIP: `0a80748fefd4fcde781d3ebb2e05a53dc65ddc10b617889fa04ad1f9c036eb05`.
- This proves CI build success only. It does not prove phone E2E, Production readiness, or authorization to promote.
