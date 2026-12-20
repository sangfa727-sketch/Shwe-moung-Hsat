# Customer Contact and Address Confirmation — Data Model Proposal

Status: proposal only. This document does not authorize or include DDL, grants, RLS changes, API activation, data backfill, or Production changes.

Related specification: `CUSTOMER_CHECKOUT_CONTACT_ADDRESS_CONFIRMATION_SPEC.md`.

## 1. Design decisions

- Phone and address confirmation are independent.
- Confirmation means the customer explicitly reviewed and attested that the value is correct. It is not OTP, phone ownership, GPS, geocoding, or physical-address verification.
- Confirmation is bound to a value version, not a mutable boolean. Any meaningful edit increments the version; an old confirmation can never validate the new version.
- Each saved address has its own confirmation state. Adding or editing one address does not invalidate another.
- The authenticated server derives the customer UUID only from the verified JWT subject. Client-supplied user IDs and confirmation flags are never trusted.
- Checkout must be checked transactionally by the future order API. Frontend state is UX only.
- Order delivery/contact data is snapshotted at creation and must not change when the profile or address book changes later.

## 2. Proposed logical data model

### 2.1 profiles — phone confirmation version

Proposed additions:

| Field | Logical type | Purpose |
|---|---|---|
| `phone_version` | bigint, not null, default 1 | Incremented whenever the normalized phone value changes |
| `phone_confirmed_version` | bigint, nullable | Version explicitly confirmed by the customer |
| `phone_confirmed_at` | timestamptz, nullable | Server timestamp of the latest confirmation |

Validity rule: phone confirmation is valid only when the phone is present and valid, `phone_confirmed_version = phone_version`, and `phone_confirmed_at` is not null.

When the normalized phone changes, increment `phone_version` and clear both confirmation fields. Saving the same normalized number must not invalidate confirmation.

### 2.2 customer_addresses — per-address confirmation version

Proposed additions:

| Field | Logical type | Purpose |
|---|---|---|
| `content_version` | bigint, not null, default 1 | Incremented when ward, normalized address, or landmark changes |
| `confirmed_version` | bigint, nullable | Version explicitly confirmed by the customer |
| `confirmed_at` | timestamptz, nullable | Server timestamp of the latest confirmation |

Validity rule: an address is confirmed only when `confirmed_version = content_version` and `confirmed_at` is not null.

Changing ward, address, or landmark increments `content_version` and clears confirmation. Changing only label/default selection does not invalidate content confirmation. A newly inserted address starts unconfirmed. A deleted and re-created address receives a new ID and starts unconfirmed.

### 2.3 orders — immutable delivery/contact snapshot

The future order schema/API must persist, at minimum:

- customer name snapshot;
- normalized phone snapshot;
- phone version and phone confirmation timestamp used;
- selected address ID as a historical reference where retention policy permits;
- ward ID and ward-name snapshot;
- full address and landmark snapshots;
- address content version and confirmation timestamp used;
- order creation timestamp.

Historical order snapshots are authoritative for that order and must not be dynamically joined to the customer's current profile/address book for display or delivery.

## 3. Mutation and confirmation rules

1. Normalize Myanmar phone input server-side using the shared contract before comparison or persistence.
2. A profile phone update with the same normalized value is a no-op for the version; a changed value increments the version and invalidates phone confirmation.
3. Address content changes are compared using the canonical tuple `(ward_id, normalized_address, normalized_landmark)`. A changed tuple increments the address version and invalidates only that address's confirmation.
4. Explicit confirmation endpoints derive identity from JWT and set the confirmed version to the current version using a row lock.
5. Confirmation endpoints must not accept a client-provided version as proof. They may accept an explicit confirmation action, but the server reads and records the current version.
6. If a concurrent edit occurs, transaction locking and version checks ensure the confirmation applies only to the value actually reviewed.
7. A customer must re-confirm after any meaningful value change. Unchanged values remain confirmed across sessions and devices because state is server-persisted.

## 4. Proposed API contract (not implemented)

| Method / route | Purpose | Required behavior |
|---|---|---|
| `GET /v1/me/addresses` | List own saved addresses | Return only rows owned by JWT subject |
| `POST /v1/me/addresses` | Add address | Ignore/reject client ownership IDs; new row unconfirmed |
| `PATCH /v1/me/addresses/:id` | Edit address | Owner-scoped update; increment version only for content changes |
| `DELETE /v1/me/addresses/:id` | Delete address | Owner-scoped; protect addresses referenced by order snapshots per retention policy |
| `POST /v1/me/phone/confirm` | Confirm current phone | Lock profile row; require valid current phone; record current version |
| `POST /v1/me/addresses/:id/confirm` | Confirm selected address | Lock own address row; require complete address and active ward; record current version |
| `POST /v1/orders` | Create order | In one transaction re-read profile/address, verify current confirmation versions, validate shop/menu/ward/pricing and idempotency, then write immutable snapshots |

The final route naming and response shapes require API contract review before implementation.

## 5. Database integrity and security requirements

- All address reads/writes are scoped by the authenticated subject in SQL predicates, not by a client-provided `user_id`.
- Address IDs are unguessable UUIDs but UUID secrecy is not authorization. Two-user IDOR tests are mandatory.
- Runtime DB role receives only the minimum required column/table privileges after an approved migration; no broad grants.
- RLS policies must be designed and tested before operational address/order APIs are enabled. The current Development database has no application RLS policies; this proposal does not change that.
- If database triggers are used to increment versions and invalidate confirmations, they must be deterministic, have a fixed safe `search_path`, and be tested against all mutation paths. If triggers are not used, all writes must go through a narrow server-owned mutation layer and direct table writes must remain denied.
- A database constraint should enforce that confirmation timestamp and confirmed version are either both null or both non-null, and that confirmed version cannot exceed current version.
- Confirmation and address mutation operations should write audit events without logging full phone/address PII unnecessarily.
- Rate limiting and abuse monitoring are required for confirmation endpoints, even though they are not OTP endpoints.

## 6. Transaction and concurrency contract

For order creation:

1. Begin transaction.
2. Lock the authenticated customer's profile row and selected address row.
3. Validate current normalized phone and `phone_confirmed_version = phone_version`.
4. Validate address completeness, active ward, and `confirmed_version = content_version`.
5. Validate shop/menu availability and authoritative prices on the server.
6. Enforce the existing customer/idempotency key uniqueness boundary.
7. Insert order and line snapshots, including the exact contact/address confirmation versions used.
8. Commit; only then return order success and allow the client to clear the cart.

A concurrent phone/address edit must serialize with order creation. The transaction must either use the fully confirmed pre-edit version or reject; it must never mix old confirmation with new values.

## 7. Required tests

- Missing/invalid phone; Myanmar digits; local, +95 and 95 formats.
- First confirmation required; unchanged normalized phone stays confirmed.
- Changed phone invalidates phone only; address confirmations remain valid.
- New address is unconfirmed; previously confirmed address remains confirmed when another is added.
- Ward/address/landmark edits invalidate only the edited address.
- Label/default-only edits do not invalidate content confirmation.
- Confirm endpoint cannot confirm another user's address ID.
- Forged client confirmation flags/version values do not bypass server validation.
- Concurrent confirm/edit/order operations serialize safely.
- Order creation rejects stale or missing confirmation and preserves cart on failure.
- Duplicate idempotency key does not create duplicate orders.
- Historical order snapshots remain unchanged after later profile/address edits.
- Migration tests cover existing addresses as unconfirmed by default; no silent auto-confirm.
- RLS and runtime-role tests prove cross-customer isolation and least privilege.

## 8. Migration and rollout gates

1. Review this logical model and the related customer checkout specification.
2. Obtain explicit approval for a Development-only schema migration.
3. Prepare a reversible migration with preflight counts, backup/export, constraints, triggers (if selected), and rollback plan.
4. Obtain separate approval before applying Development DDL.
5. Implement narrow APIs and authorization/RLS tests.
6. Implement frontend confirmation prompts and server-authoritative order gate.
7. Run real-account browser E2E, concurrency, IDOR, migration, and regression tests.
8. Verify exact-head CI Green.
9. Obtain separate approval before any Production migration or rollout.

## 9. Explicit non-goals

- No OTP/SMS, phone ownership proof, or third-party verification.
- No geocoding, GPS proof, or automatic address correctness inference.
- No schema changes, migration execution, grants, RLS, backfill, or API activation in this proposal.
- No Production DB access or changes.
