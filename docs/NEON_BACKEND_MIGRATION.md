# Shwe Mong Hsat — Neon Backend Migration Plan

Status: Approved architecture; implementation in progress.
Git branch: `feat/neon-backend-foundation`
Neon project: `Shwe Mong Hsat` (`steep-hill-42532956`)
Neon branches: `main` (production), `development` (integration/testing)
Region: `aws-ap-southeast-1` (Singapore)

## 1. Architecture decision

Keep the existing Next.js application as a static frontend on GitHub Pages. Move all privileged operations and database access behind a separately deployed, server-side API running as a Neon Function in the same AWS region as the Neon database.

- Frontend: GitHub Pages; no database credentials or privileged secrets.
- API: Neon Functions, using a versioned HTTP API (initially `/v1`).
- Database: Neon PostgreSQL. Application queries run server-side with the pooled connection; migrations use a direct connection.
- Identity: Neon Managed Auth (Better Auth), because the existing Supabase configuration is blank and there is no verified live Supabase identity service to preserve. API endpoints must verify signed access tokens and then authorize the requested resource; a valid token alone never grants cross-user access.
- Realtime: implement order updates through a server-controlled mechanism after core API and authorization are stable. Do not assume Supabase Realtime APIs or publication names exist on Neon.
- Images: migrate menu/shop image uploads to a private object-storage flow with server-issued, short-lived upload/download authorization. Do not retain large data URLs in Postgres.
- Secrets: store connection strings and auth/JWKS configuration only in server-side environment configuration; never commit them or expose them as `NEXT_PUBLIC_*`.

## 2. Current-state findings

- The app is a Next.js 15 / React 19 TypeScript frontend built with `output: "export"` and deployed to GitHub Pages.
- `lib/store.ts` persists the demo/local state in browser LocalStorage.
- `lib/supabase.ts` contains Supabase Auth, PostgREST table synchronization, Realtime subscriptions, and Storage calls.
- `lib/supabase-config.ts` currently contains blank URL and anon-key values; the connected Supabase path is therefore not configured in the checked-in source.
- `supabase/schema.sql` depends on Supabase-specific objects including `auth.users`, `auth.uid()`, `auth.*`, `storage.*`, `supabase_realtime`, and Supabase RLS helpers. It is a reference for business entities and existing rules, not a Neon migration script.
- Existing app types include business-critical fields not fully represented by the old SQL (shop application/approval, categories, option pricing, rider online status, COD reconciliation, timestamps, and snapshots). The Neon schema must be mapped from current TypeScript types and workflows, not copied blindly from the old SQL.

## 3. Security invariants

1. Browser clients never connect directly to PostgreSQL.
2. Every API route validates input (schema validation) and authenticates the caller where required.
3. Authorization is enforced server-side for every resource and action:
   - customer: own profile and own orders;
   - shop owner: only shops they own and orders belonging to those shops;
   - rider: only deliveries assigned to that rider;
   - admin: explicitly privileged operations only.
4. Role, owner, rider assignment, order totals, payment status, COD collection, and order transitions are never trusted from client-supplied values without server-side validation.
5. Order creation recalculates menu prices, options, quantities, delivery fees, and totals from authoritative database rows in one transaction.
6. State transitions use an explicit transition matrix and concurrency-safe updates; terminal states cannot be silently reopened.
7. Secrets, passwords, access tokens, and personal customer details must not appear in logs or Git history.
8. Database migrations are versioned, reviewed, and tested on Neon `development` before production `main`.

## 4. Migration sequence

### Phase A — Foundation
- Establish this Git feature branch and architecture record.
- Configure Neon Auth and Neon Functions on the development branch first.
- Add an API health/version endpoint and server-side database connectivity check.
- Add environment validation, CORS allowlist, request IDs, safe error responses, and rate limiting strategy.
- Add CI checks for typecheck, unit tests, API tests, and build.

### Phase B — Data model and migrations
- Map all current domain types and workflows to PostgreSQL tables.
- Add constraints, indexes, foreign-key rules, and migration history.
- Seed only explicitly marked demo data; never mix demo records with production records.
- Test schema creation and rollback/forward compatibility on `development`.

### Phase C — Identity and authorization
- Implement sign-up/sign-in/session restoration and logout with Neon Auth.
- Preserve the customer/shop-owner/admin/rider role model in application-owned profile records.
- Add server-side role and ownership guards and negative authorization tests.

### Phase D — Business APIs
- Implement read APIs first (wards, approved shops, categories, menu).
- Then implement order creation, shop order management, rider assignment/delivery, COD reconciliation, and admin operations.
- Use transactions and idempotency keys for order placement and payment/delivery mutations.

### Phase E — Frontend cutover
- Replace Supabase data/Auth/Realtime/Storage dependencies incrementally with API adapters.
- Preserve existing UI and business workflows; keep LocalStorage only for non-authoritative preferences/cart or an explicitly designed offline queue.
- Add safe loading, offline, retry, and conflict states.

### Phase F — Verification and production
- Run migration tests, API integration tests, role-boundary tests, order lifecycle tests, and browser E2E tests.
- Audit data isolation, mass assignment, IDOR, rate limiting, CORS, token handling, uploads, and financial calculations.
- Deploy to production only after CI is green and the full diff and end-to-end flows are audited.

## 5. Explicit non-goals for the first migration PR

- Do not change or remove existing customer/shop/admin/rider UI.
- Do not connect GitHub Pages directly to Neon.
- Do not put Neon connection strings, database passwords, or admin keys in frontend environment variables.
- Do not copy Supabase SQL policies, triggers, auth schema, storage policies, or realtime publication statements into Neon unchanged.
- Do not migrate production data until a source-of-truth and reconciliation plan exists.

## 6. Completion criteria

The migration is complete only when all four roles can complete their permitted workflows across separate devices, forbidden cross-role and cross-owner access is denied by the API, financial/order invariants hold under retries and concurrent requests, and CI plus end-to-end verification is green.
