# Neon Managed Auth client

The browser authentication client is configured with the public
`NEXT_PUBLIC_NEON_AUTH_URL` value. This is an Auth service URL, not a database
connection string or secret. Never put `DATABASE_URL`, a Neon API key, or a
server credential in a `NEXT_PUBLIC_*` variable.

`lib/neon-auth.ts` uses Neon's `@neon/auth` package with
`SupabaseAuthAdapter()` so the existing sign-in UI can be migrated in a focused
step without changing its call shapes. The adapter is imported from
`@neon/auth/vanilla`; it is not a database client and does not provide `.from()`
queries or realtime database channels.

Use `getNeonAuthAccessToken()` to obtain the current short-lived JWT and send it
as `Authorization: Bearer <token>` to the Neon Function API. The implementation
uses `createInternalNeonAuth()`, whose returned client exposes
`getJWTToken()` alongside the configured adapter. The Supabase-compatible
adapter's `getSession().data.session.access_token` is also a JWT; it must not be
described as an opaque Better Auth session token. This implementation uses the
explicit SDK `getJWTToken()` method as its single token boundary. Do not persist
the JWT separately. The API remains responsible for JWT verification and role
resolution; `/v1/me` is the profile/role source of truth. Never trust a role
stored in browser state or user metadata.

When NEXT_PUBLIC_NEON_AUTH_URL is configured, App.tsx now uses Neon Auth for
session restoration, auth-state changes, login/register, and sign-out. It calls
the Neon Function API to resolve exactly one server-provisioned role. Read-only
privileged contexts are checked before the Customer context, because Customer
context may perform the signed Customer bootstrap. Shop Owner is currently
enabled only when exactly one owned Shop resource is returned; Rider requires
its provisioned Rider resource.

This is a staged Neon cutover, not a complete marketplace migration.
In Neon mode, the legacy Supabase client, AppState sync, and Supabase Realtime
are deliberately disabled. The public catalogue loads through the public API.
Customer Checkout now creates orders through `POST /v1/orders`; prices,
delivery fees, totals, availability, minimum order, and ETA remain server
authoritative. The client sends only item IDs, quantities/options, customer
delivery details, and a UUID idempotency key. Customer order history loads
from `GET /v1/orders`, and pending-order cancellation uses
`POST /v1/orders/:id/cancel`. The list endpoint returns item snapshots in one
response to avoid per-order API calls and rate-limit exhaustion. Neon order
records are not persisted in browser local storage.

Customer profile/address-book/favourites and order status-event history/live
status updates are not yet surfaced in the Customer UI. Shop Owner order
management, Rider workflows, Admin operations, and the separate App Owner
admin-appointment/revocation capability have code-level API/UI integrations,
but their real Neon JWT + browser E2E coverage is still pending. Password reset
uses Better Auth's `/request-password-reset` and `/reset-password` endpoints;
email delivery, token completion, and sign-in with the new password still
require a real Development account test. No Neon Auth settings, Production
database configuration, or Production deployment are changed. Do not treat
this as production complete until live JWT + Neon Function E2E verifies
registration, login, logout, reload/session restoration, password reset,
order creation/retry idempotency, server-calculated totals, cancellation
rules, role provisioning, App Owner authority boundaries, and resource
ownership isolation.

## Verified app context contract

`GET /v1/me?context=customer|shop_owner|rider|admin` verifies the JWT subject and requires exactly one matching server-side role. Customer context may perform the signed Customer bootstrap; privileged contexts are read-only and require Admin-provisioned profiles and roles. The response includes `roles` and a `resources` object: Shop Owner receives only shops whose `owner_user_id` matches the verified JWT subject; Rider receives the rider row bound to that subject; Customer and Admin receive an empty resources object. Rider context fails closed if its provisioned rider row is missing. Caller-supplied owner, shop, or rider IDs are never used to resolve identity or ownership. The API still does not grant or combine roles, and multiple active roles are rejected.
