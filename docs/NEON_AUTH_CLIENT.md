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

This is a staged migration foundation. It does not yet switch the production
login/session UI, migrate Supabase-backed AppState sync/realtime, alter Neon
Auth settings, or remove the Supabase dependency. Those changes require
separate end-to-end verification, including reload/session restoration,
registration, login/logout, token issuer/audience/expiry, and ownership checks.
