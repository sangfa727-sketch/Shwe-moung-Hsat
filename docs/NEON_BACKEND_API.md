# Neon API foundation — Phase C1

## Development function deployment
- Neon project: `steep-hill-42532956`
- Branch: `development` (`br-cool-grass-bid0kcxw`)
- Function slug: `smhapi`
- Runtime: Node.js 24
- CI builds a self-contained Node 24 bundle and deploys it only to this development branch after tests pass; the active deployment is tracked in Neon
- Invocation URL: `https://br-cool-grass-bid0kcxw-smhapi.compute.c-5.ap-southeast-1.aws.neon.tech/`
- Source of truth: `backend/neon-function/index.mjs`, `backend/neon-function/auth-utils.mjs`, `backend/neon-function/http-utils.mjs`, and `package.json`

## Implemented endpoints
- `GET /health`: public liveness/readiness check; executes `SELECT 1` against the branch DB and returns no DB metadata or credentials.
- `GET /v1/me`: requires a Bearer token; verifies Managed Neon Auth JWT using injected `NEON_AUTH_JWKS_URL` and the full `NEON_AUTH_BASE_URL` issuer, including its path; bootstraps the caller as `customer` if no role exists and returns the caller's profile, assigned roles, and latest role request.
- `PATCH /v1/me`: requires a Bearer token; validates and updates the authenticated caller's display name and phone. The user ID is always derived from the verified token.
- `POST /v1/role-requests`: requires a Bearer token; accepts only `shop_owner` or `rider`, validates registration fields, and creates/updates one pending request per user. The profile, least-privilege customer role and pending request are written in one database transaction; failures roll back. It never grants the requested role.
- Public registration cannot request or receive `admin`; elevated roles must be assigned through a separate trusted admin workflow.
- Other routes return JSON 404.
- CORS allows only the configured GitHub Pages origin and local development origins. Unknown browser origins are rejected.
- Request JSON is streamed with byte limits (4 KB for profile updates; 16 KB for role requests), rejecting oversized bodies before buffering them in full.
- Responses use `Cache-Control: no-store`, request IDs, generic error bodies, and no token/PII logging.
- PostgreSQL uses the injected pooled `DATABASE_URL`, with a small per-isolate pool.
- Development Function connects as `smh_api_runtime`, a non-admin login role with no `CREATEROLE`, `CREATEDB`, `REPLICATION`, or `BYPASSRLS` privileges. Its table grants are restricted to `profiles`, `user_roles`, and `role_requests`; it cannot access operational shop/order tables. `user_roles` is SELECT-only for the runtime; the narrowly scoped `ensure_customer_role(uuid)` SECURITY DEFINER function is the only path for customer-role bootstrap.

## Security boundary
- The Function URL is public. Authentication is verified inside the Function; CORS is not treated as authentication.
- The API takes identity only from the verified JWT `sub`, never from request-supplied user IDs.
- The profile is bootstrapped on the first authenticated `GET /v1/me` call; the authenticated `PATCH /v1/me` route updates only that caller's contact details.
- Application roles are read from `public.user_roles`. No endpoint permits a user to grant their own role.
- No order, shop, rider or admin write endpoints are exposed yet.
- Do not expose the database connection string or auth secrets to GitHub Pages/browser code.

## Not yet verified / next gates
- A bundled redeployment is now automated in GitHub Actions after typecheck, unit tests, and Pages build. The workflow is scoped to the `development` branch and uses the repository secret `NEON_API_KEY`.
- CI performs live post-deployment smoke tests for database-backed `/health`, missing/invalid JWT rejection, and disallowed CORS origins. A real user-token success path and profile/role-request database integration still require a test account.
- Deterministic JWT unit tests cover valid signature/issuer/UUID subject, missing Bearer token, untrusted signature, wrong issuer, expired token, non-UUID subject, and unsupported signing algorithm. The latest verified run passed 164 tests across 12 files; this does not replace a real Neon Auth session test.
- Add automated integration tests for JWT expiry/issuer/signature, unauthenticated access, profile bootstrap, and two-user isolation.
- Development application tables do not yet have RLS policies; no business data endpoints are exposed. Add tenant-aware RLS and API role/resource authorization guards before enabling business endpoints.
- Add transactional checkout and order-state transition services only after authorization tests.
- Configure production SMTP before production account verification; shared development mail is not a production mail plan.
- Add explicit edge rate limiting and operational monitoring before public launch.
