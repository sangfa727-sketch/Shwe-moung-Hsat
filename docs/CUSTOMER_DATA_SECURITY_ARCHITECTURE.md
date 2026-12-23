# Customer Data Security Architecture

Status: design baseline; not an executable authorization implementation.
Scope: customer, shop-owner, rider, and administrator data boundaries for Shwe Mong Hsat.
Target branch: `feat/neon-backend-foundation`.

## 1. Security invariants

1. An authenticated identity is the UUID subject from a cryptographically verified Neon Auth access token. A user-supplied UUID, request body field, URL parameter, client role, or PostgreSQL custom GUC is never identity proof.
2. The API derives the actor UUID from the verified token and passes it as a bound SQL parameter. Every query that reads or mutates private data includes an ownership or assignment predicate.
3. Database RLS is defense in depth only after the database can independently verify the actor identity. Do not enable policies that trust caller-writable `request.jwt.claims`, `current_setting(...)`, or another ordinary custom GUC.
4. Role grants are server-controlled. Public signup creates only `customer`; shop-owner approval and rider provisioning are controlled administrative workflows. No role switching, combined roles, or public staff self-registration.
5. Authorization is deny-by-default. Missing, ambiguous, revoked, or stale ownership/assignment context denies access.
6. All cross-tenant denial tests must cover SELECT, INSERT, UPDATE, and DELETE, including attempts to change ownership columns.

## 2. Existing schema facts and implications

- `profiles.user_id` is the Auth user UUID.
- `customer_addresses.user_id` and `customer_favourite_shops.user_id` are direct customer ownership keys.
- `orders.customer_user_id` is the customer owner; `orders.shop_id` identifies the shop tenant; `orders.rider_id` is the current rider assignment.
- `shops.owner_user_id` is the current direct shop-owner link. If staff or multiple owners are introduced, replace/extend this with explicit shop-scoped membership; never infer membership from client state.
- `order_items` has a composite FK to `orders(id, shop_id)`, preserving shop/order consistency.
- `order_rider_notes` currently references `order_id` and `rider_id` independently. Add a composite integrity constraint only after confirming the intended historical-note semantics: a note may need to remain attributable to a rider after reassignment.
- `settlement_marks` uses a polymorphic `entity_kind/entity_id` pair and therefore cannot have a conventional FK to both shops and riders. Replace with typed nullable FKs plus a CHECK, or separate shop/rider settlement tables, before relying on referential integrity.
- The schema has no RLS policies at present. Enabling RLS without an independently verified database identity would either lock out legitimate access or create a false security boundary.

## 3. Authorization matrix

| Resource | Customer | Shop owner | Rider | Admin |
|---|---|---|---|---|
| Profile | Own row | Own row | Own row | Controlled support access, audited |
| Addresses | Own rows | Own rows if also customer is prohibited; otherwise none | Own rows if role model allows profile only | No routine access |
| Favourites | Own rows | None | None | No routine access |
| Public catalog | Approved/active shops and available items | Public catalog plus own shop management | Public catalog only if needed for delivery | Controlled management |
| Shop record | Public approved fields | Own shop only | Public approved fields | Provision/review/suspend |
| Menu | Public available items | Own shop only for writes; read own shop | Delivery-relevant snapshot only | Controlled support |
| Orders | Own customer orders | Orders for owned shop(s) | Only currently assigned delivery/order fields | Explicit privileged operations, audited |
| Rider notes | No | No, unless explicitly exposed as sanitized order status | Notes for own assigned delivery episode | Audited support access |
| Role grants | No | No | No | Server-side controlled provisioning |

The current account policy prohibits role combinations. The profile/address/favourite rows above are not a mechanism to add customer capability to a shop-owner or rider account.

## 4. Required API query predicates

All values below are parameters derived server-side, never copied from untrusted request fields.

- Customer profile: `WHERE user_id = $verified_subject`.
- Customer addresses: `WHERE user_id = $verified_subject`; INSERT forces `user_id = $verified_subject`; UPDATE/DELETE predicates include both `id` and `user_id`.
- Favourites: SELECT/DELETE predicates include `user_id = $verified_subject`; INSERT forces that same subject.
- Customer orders: `WHERE customer_user_id = $verified_subject`.
- Shop-owner resources: resolve active approved ownership from `shops.owner_user_id = $verified_subject`; every mutation additionally predicates by both resource ID and resolved `shop_id`. Never accept a shop ID as proof of ownership.
- Rider delivery: resolve rider row from `riders.user_id = $verified_subject`; read and mutate only orders whose `rider_id` matches that rider and whose status is in the permitted delivery state. Re-check assignment and state in the same transaction as each transition.
- Admin operations: require a separate server-side authorization gate, not a client-supplied `role` or GUC. Record actor, target, action, reason, and timestamp in an append-only audit record.

For every mutation, use a single transaction and conditional UPDATE/DELETE predicates. Treat zero affected rows as not-found/forbidden without disclosing whether another tenant owns the target.

## 5. Database identity boundary decision

Current `authenticated-context.mjs` verifies the JWT in the Function and supplies the verified subject to parameterized SQL. That is an application-layer boundary. A normal custom PostgreSQL GUC is caller-writable by a SQL-capable role and cannot be elevated into proof of identity.

The existing signed-context design is not yet approved as an RLS identity primitive. Before database policies can trust it, all of the following need evidence:

- signing secret inaccessible to the runtime login and all roles it can assume;
- verifier executable only through a narrow, reviewed interface;
- cryptographic verification uses a vetted implementation with a documented constant-time comparison property, or explicitly documents residual timing risk and why the threat is acceptable;
- envelope binds issuer, audience, subject, expiry, nonce, and request/transaction scope;
- no SQL path lets runtime forge or replace the identity context;
- pooled connections cannot leak identity between transactions;
- negative tests prove direct GUC forgery and direct verifier misuse fail.

Do not assume pgcrypto HMAC comparison is constant-time. Do not implement bespoke cryptography in PL/pgSQL. Evaluate a supported Neon/PostgreSQL trusted identity mechanism or retain the application-layer predicates until a database-verifiable mechanism is demonstrated.

## 6. Security test plan

Use two customers (A/B), two shops (X/Y), two riders (R1/R2), and an admin test identity. Run against a disposable Neon branch only.

### Customer isolation
- A can read/update/delete only A's profile and addresses.
- A cannot read B's profile, address, favourites, or orders by guessing UUIDs.
- A cannot insert an address/favourite with B's user UUID.
- A cannot change an existing row's owner UUID to B.
- B's data remains byte-for-byte unchanged after every denied attempt.

### Shop isolation
- Owner X can manage only shop X and its menu.
- Owner X cannot read or mutate shop Y, its menu, or Y's order details.
- Forged shop IDs and changed owner IDs are denied.
- Pending/rejected/suspended shops cannot perform live merchant operations.

### Rider isolation
- R1 can see only orders currently assigned to R1.
- R1 cannot access R2's order, alter `rider_id`, self-assign, or write notes against an order outside the active assignment.
- Reassignment/revocation immediately removes old rider access.
- A stale request racing with reassignment cannot complete a delivery transition.

### Role and admin isolation
- Customer cannot grant roles or create shops/riders.
- Shop owner cannot grant roles or provision riders.
- Rider cannot self-assign or grant roles.
- Admin provisioning requires the server-side admin gate and produces an audit event.
- No account can hold more than one active global role.

### Database boundary
- Caller-written `request.jwt.claims` and arbitrary custom GUC values never authorize a row.
- Runtime cannot read signing keys or execute privileged provisioning functions directly.
- Runtime grants remain least-privilege; tests run using the actual runtime DB role, not only the database owner.

Each test must assert both the response/row count and the unchanged state of the other tenant's records. Include concurrent tests for assignment revocation, order state transitions, and idempotent retries.

## 7. Implementation gates

1. Confirm Neon-supported database identity verification mechanism and threat model.
2. Add missing ownership/assignment constraints and indexes as additive migrations, after compatibility review.
3. Implement API predicates and transaction-level rechecks.
4. Implement RLS only after the identity boundary passes its negative tests.
5. Run the full matrix on a disposable branch using the actual runtime role.
6. Review migration checksums, grants, rollback/recovery strategy, and CI on the exact commit.
7. Obtain explicit approval before applying any persistent Development DB migration, Production change, deployment, or merge.

## 8. Explicit non-goals for this design document

This document does not apply SQL, alter database grants, enable RLS, create users, provision roles, deploy Functions/Pages, or merge a pull request. It is a source-controlled security design baseline only.
