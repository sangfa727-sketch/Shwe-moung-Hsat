# Neon API foundation — Phase C1

## Development Function deployment
- Neon project: `steep-hill-42532956`
- Branch: `development` (`br-cool-grass-bid0kcxw`)
- Function slug: `smhapi`
- Runtime: Node.js 24
- The Development deployment workflow is triggered by completion of the `CI` workflow on `main`. It proceeds only when the completed run was caused by a `push` event and its conclusion is `success`; it checks out the exact `workflow_run.head_sha` and deploys that commit to the Neon Development branch.
- Pull-request CI runs do not deploy because the deployment job requires `workflow_run.event == 'push'`. The PR CI artifact is not automatically deployed while this PR remains unmerged.
- This gate is committed in the PR branch but has not yet been exercised on `main`; verify its first trusted-main run and post-deployment smoke tests after an explicitly approved merge.
- Invocation URL: `https://br-cool-grass-bid0kcxw-smhapi.compute.c-5.ap-southeast-1.aws.neon.tech/`
- Source of truth: `backend/neon-function/index.mjs`, `backend/neon-function/auth-utils.mjs`, `backend/neon-function/http-utils.mjs`, and `backend/neon-function/package.json`.

## Implemented endpoints
- `GET /health`: public liveness/readiness check; executes `SELECT 1` against the branch DB and returns no DB metadata or credentials.
- `GET /v1/me`: requires a Bearer token; verifies the Managed Neon Auth JWT signature using `NEON_AUTH_JWKS_URL`, enforces the Auth URL **origin** as both issuer and audience, restricts the algorithm to `EdDSA`, and validates the UUID subject. It upserts the caller profile, calls the existing `public.ensure_customer_role($1::uuid)` helper, then reads and returns the caller's profile and assigned roles. The helper's live definition is not present in tracked migrations and must be verified before Shop/Rider provisioning; the frontend rejects any account with zero, multiple, or app-mismatched roles.
- `PATCH /v1/me`: requires a Bearer token; validates and updates the authenticated caller's display name and phone. The user ID is always derived from the verified token.
- Public `POST /v1/role-requests` has been removed. Shop Owner/Rider self-service applications and public role switching are prohibited.
- Public registration cannot request or receive `admin`; elevated roles must be assigned through a separate trusted admin workflow.
- Other routes, including the retired `POST /v1/role-requests`, return JSON 404.
- CORS allows only the configured GitHub Pages origin and local development origins. Unknown browser origins are rejected.
- Request JSON is streamed with a 4 KB byte limit for profile updates, rejecting oversized bodies before buffering them in full.
- Responses use `Cache-Control: no-store`, request IDs, generic error bodies, and no token/PII logging.
- PostgreSQL uses the injected pooled `DATABASE_URL`, with a small per-isolate pool.
- Development Function connects as `smh_api_runtime`, a non-admin login role with no `CREATEROLE`, `CREATEDB`, `REPLICATION`, or `BYPASSRLS` privileges. Its current table grants include `profiles`, `user_roles`, and the legacy `role_requests` table; the removed route does not use the latter, but its grants have not been revoked. It cannot access operational shop/order tables. `user_roles` is SELECT-only for the runtime; the narrowly scoped `ensure_customer_role(uuid)` SECURITY DEFINER function is the only path for customer-role bootstrap.

## Security boundary
- The Function URL is public. Authentication is verified inside the Function; CORS is not treated as authentication.
- The API takes identity only from the verified JWT `sub`, never from request-supplied user IDs.
- The profile is bootstrapped on the first authenticated `GET /v1/me` call; the authenticated `PATCH /v1/me` route updates only that caller's contact details.
- Application roles are read from `public.user_roles`. No endpoint permits a user to grant their own role.
- No order, shop, rider or admin write endpoints are exposed yet.
- Do not expose the database connection string or auth secrets to GitHub Pages/browser code.

## Not yet verified / next gates
- The currently deployed Development Function is deployment **#43**. The PR's latest JWT issuer/audience/algorithm hardening is present in the CI artifact but has **not** been deployed; do not treat the live Function as containing that fix until a new deployment is verified.
- The PR CI workflow builds and uploads a Node 24 Function bundle, then runs typecheck, unit tests and the GitHub Pages build. This CI is separate from the current `push: main` deployment workflow.
- CI's live post-deployment smoke tests are not part of the PR CI workflow; the separate deployment workflow runs health, unauthenticated/malformed JWT, and disallowed-CORS checks after deployment.
- A real user-token success path and profile database integration still require a test account and end-to-end verification.
- Deterministic JWT unit tests cover matching issuer/audience, missing Bearer token, wrong/missing audience, untrusted signature, wrong issuer, expired token, non-UUID subject, and unsupported signing algorithm. The latest verified exact-head CI run is #177 (`50752219852`) on commit `6d43a1687b843556b8d40542d72b9e28d9ae6329`; any subsequent commit requires a fresh exact-head CI result.
- Runtime role provisioning and `ensure_customer_role(uuid)` are documented as manual Development preflight steps, not reproduced by the committed migrations. A clean database initialized from migrations alone is therefore not yet API-runnable.
- Development application tables do not yet have RLS policies; no business data endpoints are exposed. Add tenant-aware RLS and API role/resource authorization guards before enabling business endpoints.
- Add transactional checkout and order-state transition services only after authorization tests.
- Configure production SMTP before production account verification; shared development mail is not a production mail plan.
- API profile reads/writes currently use endpoint-specific limits (60/minute, 10/minute). When shared rate-limit credentials are absent, a bounded isolate-local in-memory limiter is used so Development API flows remain available without an additional paid service. This is best-effort only: counters are not shared across Function instances and reset when an instance restarts. It is not a production abuse-control boundary; configure a shared limiter or edge-level rate limiting before public launch.
- The Development deployment workflow does not require or inject Upstash credentials. The shared Redis adapter remains optional for a later rollout; a Redis/network error when explicitly configured still fails closed with 503.
