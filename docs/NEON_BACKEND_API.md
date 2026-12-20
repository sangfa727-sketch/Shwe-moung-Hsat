# Neon API foundation — Phase C1

## Development function deployment
- Neon project: `steep-hill-42532956`
- Branch: `development` (`br-cool-grass-bid0kcxw`)
- Function slug: `smhapi`
- Runtime: Node.js 24
- Latest deployment: ID `2`, status `completed`; CI builds a self-contained Node 24 bundle and deploys it to this development branch after tests pass
- Invocation URL: `https://br-cool-grass-bid0kcxw-smhapi.compute.c-5.ap-southeast-1.aws.neon.tech/`
- Source of truth: `backend/neon-function/index.mjs` and `package.json`

## Implemented endpoints
- `GET /health`: public liveness/readiness check; executes `SELECT 1` against the branch DB and returns no DB metadata or credentials.
- `GET /v1/me`: requires a Bearer token; verifies Managed Neon Auth JWT using injected `NEON_AUTH_JWKS_URL` and issuer `new URL(NEON_AUTH_BASE_URL).origin`; bootstraps the caller as `customer` if no role exists and returns the caller's profile, assigned roles, and latest role request.
- `PATCH /v1/me`: requires a Bearer token; validates and updates the authenticated caller's display name and phone. The user ID is always derived from the verified token.
- `POST /v1/role-requests`: requires a Bearer token; accepts only `shop_owner` or `rider`, validates registration fields, and creates/updates one pending request per user. It never grants the requested role.
- Public registration cannot request or receive `admin`; elevated roles must be assigned through a separate trusted admin workflow.
- Other routes return JSON 404.
- CORS allows only the configured GitHub Pages origin and local development origins. Unknown browser origins are rejected.
- Responses use `Cache-Control: no-store`, request IDs, generic error bodies, and no token/PII logging.
- PostgreSQL uses the injected pooled `DATABASE_URL`, with a small per-isolate pool.

## Security boundary
- The Function URL is public. Authentication is verified inside the Function; CORS is not treated as authentication.
- The API takes identity only from the verified JWT `sub`, never from request-supplied user IDs.
- The profile is bootstrapped on the first authenticated `GET /v1/me` call; the authenticated `PATCH /v1/me` route updates only that caller's contact details.
- Application roles are read from `public.user_roles`. No endpoint permits a user to grant their own role.
- No order, shop, rider or admin write endpoints are exposed yet.
- Do not expose the database connection string or auth secrets to GitHub Pages/browser code.

## Not yet verified / next gates
- A bundled redeployment is now automated in GitHub Actions after typecheck, unit tests, and Pages build. The workflow is scoped to the `development` branch and uses the repository secret `NEON_API_KEY`.
- External HTTP invocation has not yet been verified. After deployment, test live `/health`, invalid-token and valid-token responses.
- Add automated integration tests for JWT expiry/issuer/signature, unauthenticated access, profile bootstrap, and two-user isolation.
- Add role/resource authorization guards before business endpoints.
- Add transactional checkout and order-state transition services only after authorization tests.
- Configure production SMTP before production account verification; shared development mail is not a production mail plan.
- Add explicit edge rate limiting and operational monitoring before public launch.
