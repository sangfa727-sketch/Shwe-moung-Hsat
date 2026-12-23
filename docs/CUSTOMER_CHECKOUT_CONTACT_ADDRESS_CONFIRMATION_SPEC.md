# Customer Checkout Contact and Address Confirmation Specification

Status: design specification only. No schema migration, API activation, order-flow behavior, or production change is included.

## 1. Objective

Prevent a customer from submitting an order until the phone number and the exact delivery address selected for that order have been explicitly reviewed and confirmed. Once confirmed, do not ask again unless the relevant value changes.

This is customer self-confirmation of correctness, not proof of phone ownership or physical address verification. Do not label it OTP-verified or externally verified unless a separate verification mechanism is implemented.

## 2. Existing implementation baseline

- `CustomerProfile` currently stores name, phone, saved addresses, and favourites.
- `SavedAddress` currently stores id, label, wardId, address, landmark, and isDefault; it has no confirmation metadata.
- Checkout currently pre-fills the default saved address, validates only non-empty address and Myanmar phone format, then creates a local order.
- Checkout currently remembers the customer and may save the address after order creation.
- Neon Auth currently provides identity/profile only. Neon-mode order/checkout operations are intentionally disabled; there is no authenticated Neon order API.
- In Neon mode, the profile phone is server-backed, while saved addresses remain device-local. Therefore a production-grade cross-device confirmation must not be implemented as local-only state.

## 3. Required customer experience

### Phone number
1. Show the current profile phone at checkout.
2. If absent or syntactically invalid, block order submission and show a clear inline notice with an action to edit the profile.
3. If present but not yet customer-confirmed, require an explicit review/confirm action before first order.
4. If the phone changes after confirmation, invalidate only the phone confirmation and require review again.
5. If unchanged, do not ask again on subsequent orders.
6. Normalize Myanmar digits and supported +95/95 formats consistently before comparison and persistence.

### Delivery address
1. Confirmation belongs to each saved address, not to the customer globally.
2. Require confirmation for the exact selected address, including ward and landmark.
3. A new address starts unconfirmed.
4. Editing address, ward, or landmark invalidates confirmation for that address.
5. Selecting another previously confirmed address does not require confirmation again.
6. Preserve old addresses when a new address is added; do not silently overwrite or delete them.
7. If the selected address is incomplete or invalid, block order submission and offer edit/add-address actions.

### Checkout blocking
- Show a Burmese warning explaining which item needs review (phone, address, or both).
- Keep cart contents intact while the customer edits profile/address details.
- Do not create an order, clear the cart, or show order success until all checks pass.
- Re-check on the authoritative server at order creation; frontend validation is UX only.

## 4. Confirmation invalidation contract

Use canonical values for comparisons:
- Phone: existing Myanmar phone normalizer; compare normalized phone values.
- Address: compare the tuple `(ward_id, normalized_address, normalized_landmark)`.
- Normalize whitespace consistently, but do not remove meaningful address content.

Confirmation is valid only while the current canonical value matches the value that was confirmed. Prefer storing a confirmation snapshot/hash or a confirmed-value version rather than a boolean alone. A boolean can become stale if an edit path forgets to clear it.

Changing a phone must not invalidate address confirmations. Changing one address must not invalidate other saved addresses.

## 5. Order snapshot and auditability

At order creation, persist immutable snapshots of:
- customer display name,
- normalized phone,
- ward ID and ward name,
- full address and landmark,
- confirmation evidence/version used for the checkout decision,
- order timestamp.

Later profile or address-book edits must not mutate historical order delivery details.

## 6. Backend and data integrity requirements

Before enabling this feature in Neon-backed ordering:
- Add durable server-side phone confirmation metadata to the authenticated customer profile.
- Add durable per-address records and confirmation metadata; do not rely on browser localStorage for Neon-authenticated customers.
- Add an authenticated address-book API with ownership checks derived only from the verified JWT subject.
- Add an order-creation API that reads the customer's current profile/address records inside a transaction and rejects missing, stale, or mismatched confirmation.
- Do not accept a client-supplied `customer_id`, confirmation flag, or confirmed snapshot as authorization evidence.
- Ensure address IDs are scoped to the authenticated customer; test IDOR across two users.
- Add appropriate constraints/indexes and tenant-aware RLS only under a separately approved Development migration. Production remains untouched until explicitly approved.
- Do not expose operational shop/order table access to the restricted runtime role until the authorization/RLS design is implemented and reviewed.

## 7. Test matrix

### Phone
- Missing, malformed, too-short, too-long, Burmese-digit, +95, 95, and normalized local formats.
- First-time confirmation blocks order until confirmed.
- Same normalized number remains confirmed across sessions/devices when persisted server-side.
- Changing the number invalidates phone confirmation only.
- A forged client confirmation flag cannot bypass backend checks.

### Address
- No saved address; new address; incomplete address; invalid ward.
- Confirmed default address; select a different confirmed address.
- New address requires confirmation without invalidating existing addresses.
- Edit ward/address/landmark invalidates only the edited address.
- Delete/re-add same text receives a new address identity and requires confirmation.
- Another user's address ID is rejected.

### Order and reliability
- Missing/stale confirmation rejects order server-side.
- Concurrent address edit and order submission cannot use stale confirmation; enforce transactionally.
- Double submit/idempotency does not create duplicate orders.
- Failed order creation preserves cart and address data.
- Historical order snapshots remain unchanged after profile/address edits.
- Guest/demo and legacy connected modes retain their existing behavior until a deliberate migration plan is approved.

## 8. Rollout gates

1. Approve product semantics and confirmation wording.
2. Approve Development-only schema migration and data model.
3. Implement address/profile APIs and server-side order gate.
4. Add unit, API, IDOR, concurrency, and migration tests.
5. Complete real-account browser E2E and regression checks.
6. Verify exact-head CI Green.
7. Obtain separate approval before Production rollout.

## 9. Explicit non-goals

- No OTP/SMS verification is implied.
- No geocoding, GPS proof, address scoring, or delivery-zone inference.
- No automatic address validation against external services.
- No Production DB changes, schema migration, grants, RLS changes, or operational API activation.
