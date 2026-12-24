# ADR: Shop-to-Ward Delivery Coverage

**Status:** Proposed design decision — documentation only; implementation and database changes require separate approval.
**Repository:** `sangfa727-sketch/Shwe-moung-Hsat`
**Branch:** `feat/neon-backend-foundation`
**Design baseline:** `192bc5af3fd2b856e8cdbebb1af789bb9771eb31`

## Decision

Use explicit per-shop delivery coverage. A shop may deliver only to wards that are both active globally and explicitly enabled for that shop. Do not assume that every shop serves every active ward.

This is the recommended policy because delivery capacity, travel distance, rider availability, and service reliability vary by shop. It also avoids promising delivery to a customer address that the shop cannot serve.

## Proposed data model (not migrated)

Add an additive relation, tentatively named `shop_delivery_wards`:

- `shop_id UUID NOT NULL REFERENCES shops(id)`
- `ward_id UUID NOT NULL REFERENCES wards(id)`
- `is_enabled BOOLEAN NOT NULL DEFAULT true`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- Primary key or unique constraint on `(shop_id, ward_id)`

Optional future fields such as a shop-specific delivery surcharge or ETA override are intentionally excluded from v1. The existing ward remains the source of the base delivery fee and delivery-minute estimate. Do not duplicate those values per shop until a real pricing policy requires it.

Indexes:
- Unique/primary key on `(shop_id, ward_id)`.
- Index on `(ward_id, is_enabled)` for customer/shop discovery filters if query plans justify it.

## Effective eligibility rule

Checkout is allowed only when all conditions hold:

1. Shop exists, is approved, is not suspended, and is manually open.
2. Shop is within its configured opening schedule.
3. Ward exists and `wards.is_active = true`.
4. A matching `shop_delivery_wards` row exists with `is_enabled = true`.
5. All submitted menu items belong to that shop and are available and not archived.

Missing mapping means **not covered** (fail closed). Never infer coverage from a client-supplied ward, shop's home ward, or delivery address text.

## Safe rollout / backward compatibility

Do not silently make every shop serve every ward.

For existing shops, a future migration may seed only the shop's current `shops.ward_id` as its initial enabled coverage, but only after verifying:
- every existing shop has a valid ward reference;
- the referenced ward is active or the shop remains non-orderable until corrected;
- the current meaning of `shops.ward_id` is indeed the shop's home/base ward and not a legacy delivery zone;
- no existing production records or workflow rely on a broader implicit coverage rule.

After migration, shop owners may request additional wards through a controlled workflow. If the business wants Admin approval for each added ward, enforce that with an approval state rather than allowing direct owner writes. Until this policy is decided, owner self-service must not be assumed.

## API and UI implications

- Checkout request continues to send one `wardId`; server verifies the explicit shop/ward mapping.
- Customer shop discovery should show only shops that serve the selected delivery ward.
- Shop Owner dashboard should display enabled delivery wards and allow a controlled request to add/remove coverage only after authorization rules are designed.
- Admin needs an auditable way to approve, enable, disable, and review coverage changes.
- Disabling a ward globally or a shop/ward mapping prevents new orders. It must not rewrite or invalidate historical orders.
- Existing orders retain immutable ward, fee, and address snapshots.

## Security and integrity requirements

- Customer cannot create or alter coverage mappings.
- Shop Owner may act only on a shop they own, and only through explicitly authorized endpoints.
- Admin-only approval/override operations require verified Admin role.
- Enforce tenant ownership server-side and, when the identity/RLS design is ready, in database policy boundaries as well.
- Prevent duplicate mappings with the composite unique key.
- Record actor, before/after values, reason, and timestamp for administrative coverage changes.
- Never trust a client-provided `is_enabled`, fee, or ETA as authority.
- Race-condition rule: checkout reads/locks the mapping and ward rows in the same transaction as order creation; concurrent disable must serialize against checkout. Define the precise lock strategy during implementation and test it.

## Required tests before release

- Covered active ward permits checkout.
- Missing mapping, disabled mapping, inactive ward, or wrong shop/ward pair rejects checkout.
- Customer cannot enumerate hidden coverage data or mutate mappings.
- Shop Owner A cannot alter Shop B's mappings.
- Admin authorization and audit trail are verified.
- Concurrent coverage disable vs checkout has deterministic behavior.
- Existing historical orders remain readable after coverage changes.
- Shop search results and checkout eligibility use the same coverage rule.
- Migration backfill is tested against a production-shaped snapshot on an isolated development branch before any production preflight.

## Consequences

Benefits:
- Accurate delivery promises and less failed/cancelled orders.
- Clear shop-level operational boundaries.
- Scales to multiple commerce categories and future fulfillment policies.

Costs:
- Requires a new mapping table, management workflow, authorization, audit history, and migration/backfill.
- Existing shops need an explicit initial coverage policy.
- Shop discovery and checkout must share one authoritative rule.

## Approval boundary

This ADR records a recommended design only. It does **not** authorize schema migration, DB writes, grants, RLS changes, API implementation, production changes, PR merge, or deployment. Obtain explicit approval for each consequential implementation stage.
