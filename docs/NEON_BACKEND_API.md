# Neon API Foundation — Current Source Contract

**Audited source HEAD:** `1d95e5388932f46887f0dc0fa4b70afb0d810bcb` (documentation correction is included in the current branch history; refresh this SHA when this file is next changed).
**Status:** Source/CI contract only. It does not prove the current Function deployment matches this source.
**Backend:** Neon only. Supabase is disabled and is not a fallback.

## Development Function

- Neon project: `steep-hill-42532956`
- Development branch: `br-cool-grass-bid0kcxw`
- Function slug: `smhapi`
- Runtime target: Node.js 24
- Function URL: `https://br-cool-grass-bid0kcxw-smhapi.compute.c-5.ap-southeast-1.aws.neon.tech`
- The committed `.github/workflows/deploy-neon-development.yml` is **manual-only** (`workflow_dispatch`). It requires a successful `push` CI run for the exact selected SHA, then deploys that SHA to the Development branch. PR CI alone does not satisfy this gate. Dispatching the workflow is a separate deployment action and is not implied by merge or CI success.
- The workflow requires `NEON_API_KEY`, `UPSTASH_REDIS_REST_URL`, and `UPSTASH_REDIS_REST_TOKEN` GitHub secrets. It performs post-deployment health, unauthenticated/JWT rejection, and disallowed-CORS smoke checks.
- The GitHub Pages workflow is also manual-only. It requires successful main-branch push CI for the exact selected SHA. Merging does not automatically publish Pages.
- No current-branch deployment is implied by this documentation. The last read-only live metadata observation recorded Development Function deployment #43, created 2026-12-20; that deployment predates the current source and must not be represented as current code.

## Implemented HTTP surface

Only these routes exist in `backend/neon-function/index.mjs`:

| Method / route | Authentication | Current behavior |
|---|---|---|
| `GET /health` | Public | Checks the configured restricted DB runtime identity and executes `SELECT 1`; returns generic service/database status. |
| `GET /v1/me` | Neon Managed Auth Bearer JWT | Reads the caller profile and exactly one assigned role. In Customer context only, it bootstraps the caller profile and invokes `public.ensure_customer_role($1::uuid)`. Shop Owner/Rider contexts are read-only checks and do not provision roles. |
| `PATCH /v1/me` | Neon Managed Auth Bearer JWT | Updates only the authenticated caller's display name and Myanmar phone number. |

All other paths, including `POST /v1/role-requests`, return 404. There are no operational Shop, menu, address, favourite, cart/checkout, Customer order, Rider delivery, Admin provisioning/review, Staff membership, notification, support, COD, or settlement APIs.

## Authentication and request controls

- JWT signature verification uses the configured Neon Managed Auth JWKS. Issuer and audience are both checked against the Auth URL origin; the verified subject must be a UUID.
- User identity is derived from the verified token, never from a request-supplied user ID.
- Profile writes have a 4 KB JSON body limit, name/phone validation, parameterized SQL, generic error responses, request IDs, and `Cache-Control: no-store`.
- CORS is an origin allowlist, not an authentication or authorization boundary.
- Profile read/write rate limits are 60/minute and 10/minute per user, respectively.
- Shared rate limiting requires valid HTTPS Upstash REST URL and token. If shared configuration is absent or unavailable, requests fail closed with HTTP 503 by default. Isolate-local fallback exists only when `ALLOW_LOCAL_RATE_LIMIT_FALLBACK=true`; it is not shared across Function instances and is not production-safe.

## Database and authorization boundary

- The Function must connect as `smh_api_runtime`; startup request handling fails closed if `current_user` differs.
- The provisioning SQL source reconciles table and column ACLs, grants only profile/role columns needed by the current API, revokes runtime access to `role_requests`, and denies operational-table/sequence access. This SQL has been rehearsed on disposable branches; it has **not** been applied to the persistent Development or Production database.
- The Development database audit found application RLS disabled and no application policies. Runtime operational-table access must remain denied.
- `inAuthenticatedTransaction` transports verified claims through transaction-local PostgreSQL settings. A custom GUC is forgeable by a SQL-capable role and is not cryptographic proof to PostgreSQL. It must not be treated as a completed RLS identity verifier.
- The signed-context HMAC helper is a transport/prototype only. The database-side verifier, protected key store, complete RLS policies, and adversarial tests are not implemented.
- Historical migration `0002_role_registration_requests.sql` still creates a role_requests table that includes `rider` as a requested role. The route is absent and current provisioning SQL revokes runtime grants; the historical migration must not be edited as though it were never applied. A later corrective migration may be required.
- The single-role constraint exists in migration 0003, but the full approved Shop Owner/Admin provisioning workflow and Admin-only Rider provisioning are not implemented.

## Frontend and persistence status

- Neon Auth mode intentionally avoids loading or writing legacy device-local business state.
- The Customer shell currently allows browsing/cart UI, but checkout is blocked with an explicit message because the Neon Order API is absent. Order history is not presented as server-backed.
- Shop management and Rider delivery capabilities are disabled/read-only in Neon mode. Admin provisioning is not available as a production workflow.
- The legacy Supabase adapter/package remain temporarily in source for compatibility and tests, but configuration is hard-disabled; do not reconnect or enable Supabase.
- GitHub Pages is the primary frontend target. Vercel is not a production dependency.

## Production blockers

1. Implement and independently verify a trusted DB identity verifier and transaction-pool reset behavior.
2. Apply and test RLS/FORCE RLS with explicit policies for every user-, shop-, order-, rider-, and financial-data table; test cross-user/cross-shop denial and allowed cases.
3. Complete exact-UUID Admin approval and atomic Shop Owner/shop ownership provisioning; complete Admin-only Rider provisioning.
4. Implement transactional catalog, cart/checkout, order lifecycle, rider assignment/delivery, COD/settlement, support and Admin APIs with idempotency, immutable events, and least-privilege grants.
5. Connect frontend workflows only after API authorization and RLS pass adversarial tests.
6. Complete browser/mobile E2E, concurrency, backup/restore, monitoring, and real Development Auth/OAuth smoke tests.
7. Require exact-SHA CI Green, complete diff audit, and safe branch reconciliation before merge consideration. Production migration and deployment require separate explicit approval.

**No database migration, persistent grant/RLS change, Function deployment, Pages deployment, Production operation, or PR merge is authorized by this document.**
