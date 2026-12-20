# Neon data model audit — Phase B

## Source inspected
- `lib/types.ts`: domain types for wards, shops, menu items, orders, riders, customer profile, addresses, settings and settlement marks.
- `lib/order-logic.ts`: checkout validation, price snapshots, state transitions, accept timeout, overdue logic.
- `lib/owner-logic.ts`: owner-scoped shop/menu/order operations and sales summaries.
- `lib/rider-logic.ts`: assignment, pickup, delivery, failure/retry, COD collection and settlement calculations.
- `lib/store.ts`: localStorage is the actual current persistence adapter; schema version 10.
- `docs/UI_FUNCTION_SPEC.md`: Sections 1–4 backend build list and server-side invariants.

## Findings and design decisions
1. The checked-in app currently persists operational data in localStorage. Supabase client/schema are legacy scaffolding, not a live source of truth.
2. A user can own multiple shops; shop ownership is represented by `shops.owner_user_id`, not by one shop per account.
3. Application roles are represented in `user_roles` separately from Neon Auth identity. This supports a person having more than one role and prevents treating Better Auth's user metadata as the authorization database.
4. Shop approval, manual open state, opening hours, closed days and admin suspension are distinct controls. Checkout must evaluate all of them on the server.
5. MMK is stored as integer minor units (whole kyat); all totals are recalculated server-side from current menu rows and the selected ward. Order item/shop/customer/ward names and prices are snapshots.
6. Orders have explicit status history and timestamps. Rider assignment can happen early while accepted/preparing; pickup is only from assigned; delivery only from picked_up; failed delivery needs a reason and can be retried or admin-cancelled.
7. COD cash collected is separate from the order total. A delivered COD order with a difference requires a note. KBZPay/Wave remain manual prepayment records; no payment gateway is implied.
8. Commission is nullable and only computed when explicitly configured. Delivery fees remain separate; ownership of delivery fees is intentionally unresolved.
9. Customer addresses/favourites are account-owned. A partial unique index prevents multiple default addresses; setting/changing a default must be transactional.
10. Checkout idempotency is enforced per authenticated customer. Guest checkout is not enabled by this initial schema.
11. Order history and rider notes are normalized child tables rather than JSON arrays, preserving auditability and queryability.
12. Images are represented as URLs; binary/data-URL payloads must not be stored in PostgreSQL. Storage provider and signed-upload workflow remain a later decision.

## Development database application
- Target: Neon project `steep-hill-42532956`, branch `development` (`br-cool-grass-bid0kcxw`), database `shwe_mong_hsat`.
- Neon Auth's `neon_auth` schema was retained unchanged.
- Added 16 application tables under `public` plus `schema_migrations` version tracking.
- Verified development has the application tables; production `main` still has no application tables and was not modified.
- No production data was inserted or migrated.

## Important implementation gates before API cutover
- Implement server-side authorization guards for role, shop ownership, rider assignment and customer order ownership. Never trust client-supplied role/shop/rider identifiers.
- Implement checkout as one transaction: lock/read shop, ward, menu items; revalidate approval/open/suspension/hours/closed day/availability/options/minimum; recalculate totals and ETA; insert order, immutable item snapshots and initial status event; enforce idempotency.
- Implement status transitions with row locking and an explicit transition matrix. Do not allow direct arbitrary status updates.
- Implement profile bootstrap on successful auth registration and admin-controlled role grants. Public sign-up must never self-grant admin, owner or rider.
- Ensure all API endpoints verify Neon Auth tokens and apply resource-level authorization. Keep database credentials server-side.
- Add integration tests for cross-customer reads, cross-shop owner writes, rider A accessing rider B's order, invalid status transitions, duplicate checkout, concurrent acceptance/assignment, COD discrepancy and settlement marks.
- Add a database migration runner/checksum policy and verify the checked-in SQL is the exact reproducible source for development.
- Decide later: commission percentage, delivery-fee ownership, real wards/shops/riders, external payment gateway, notifications and object storage.

## Not included in this phase
No frontend cutover, no UI changes, no production migration, no live customer data, no realtime or payment gateway implementation.
