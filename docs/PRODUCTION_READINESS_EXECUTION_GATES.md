# Production Readiness Execution Gates

**Status:** Execution plan only. No database mutation, API exposure, deployment, or merge is authorized by this document.
**Target:** Shwe Mong Hsat Development branch first. Production remains separately gated.

## 1. Verified baseline

At source revision `b5ca6b42d9efec615e82d7d2584371ec44b5effa`:

- The committed core schema supports four persisted roles: `customer`, `shop_owner`, `rider`, and `admin`; this legacy schema does not yet enforce the approved single-role policy.
- The approved policy requires exactly one active global application role per account. Customer is not a permanent base role for Shop Owner, Rider, Admin, or Super Admin accounts.
- Public self-registration is Customer-only. Shop Owner candidates sign up with their own email after external selection and remain unprivileged until Admin approves the exact Auth user UUID and atomically provisions the role plus shop ownership. Rider and internal Admin/Super Admin accounts are provisioned through controlled Admin-only processes.
- Shop Staff is not a public/global role. If enabled later, it must be a controlled shop-scoped membership with least-privilege permissions.
- `shops.owner_user_id` remains the current owner reference; a future membership migration must preserve and reconcile it.
- `riders.user_id` is nullable and unique; Rider role activation must be tied transactionally to one canonical active Rider record.
- The Function exposes only `GET /health` and `GET/PATCH /v1/me`; the legacy public role-request endpoint has been removed. It does not expose operational Shop, Customer order, Rider delivery, Admin, or settlement APIs.
- The current runtime role has intentionally narrow access. Operational tables must remain inaccessible until matching RLS, grants, API authorization, and negative tests are reviewed together.
- COD and settlement design is not approved financial policy. The existing polymorphic `settlement_marks` table must not become the basis of new financial writes.

## 2. Dependency-ordered implementation gates

### Gate 0 — Freeze and capture

1. Reconfirm Development branch/database identity and current Git SHA.
2. Capture schema definitions, constraints, indexes, triggers, policies, ownership, grants, default privileges, role memberships, and row counts.
3. Inventory every existing reference to `shops.owner_user_id`, `riders.user_id`, role parsing, and browser-local business state.
4. Produce a restorable Development snapshot and rehearse restore on a disposable branch.
5. Stop if catalog state differs from the reviewed baseline; regenerate the plan from fresh evidence.

**Exit:** reproducible catalog snapshot, verified restore, zero inferred/backfilled records.

### Gate 1 — Authorization and tenant model

1. Enforce exactly one active global application role per account; reject missing, duplicate, or multi-role states by default.
2. Restrict public self-registration to Customer only. Do not expose public Shop Owner/Rider role applications, role switching, or role selection through app routes, OAuth parameters, or request bodies.
3. Provision a Shop Owner only after external selection, candidate signup with their own email, Admin verification of the exact Auth user UUID, and an atomic role replacement plus owner/shop binding consistent with `shops.owner_user_id`.
4. Provision Riders through a controlled, audited Admin-only process and bind each active Rider role to one canonical Rider row linked to the verified user.
5. Keep Admin and Super Admin internal-only with separately protected, audited provisioning and capability grants; never allow self-elevation or shop-owner delegation.
6. Model any future Shop Staff access as shop-scoped membership plus explicit allowlisted permissions; do not layer Staff onto a Customer or another global role.
7. Define owner transfer, membership revocation, invitation expiry, Admin support-access audit rules, and atomic role replacement/revocation semantics.

**Exit:** reviewed authorization contract and exhaustive role/resource/action matrix.

### Gate 2 — Additive Development schema migration

1. Add shop membership, membership permissions, membership event history, and hashed single-use invitation records.
2. Preserve `shops.owner_user_id` during compatibility rollout; enforce exactly one active owner membership that matches it.
3. Add canonical Rider identity/activation constraints only after auditing existing Rider rows.
4. Add canonical delivery assignment/episode history before financial attribution depends on a Rider assignment.
5. Add supporting indexes, uniqueness constraints, foreign keys, and lifecycle checks.
6. Backfill only from verified database facts. Quarantine ambiguous owner/Rider records; never infer from localStorage, demo fixtures, or client payloads.
7. Keep runtime operational grants closed during migration and backfill.

**Exit:** migration applies cleanly to a disposable Neon branch, invariants validate, and rollback/forward-recovery is rehearsed.

### Gate 3 — Transaction identity context and RLS

1. Derive actor identity only from the verified Neon Auth JWT subject.
2. Set identity context transaction-locally for every database transaction; never use session-level pooled connection state.
3. Ensure missing/malformed context denies access.
4. Implement non-recursive, least-privilege RLS for each operational table and child-resource relationship.
5. Keep application runtime non-owner and without BYPASSRLS.
6. Recheck exact table/column/function/sequence privileges and role-membership edges after provisioning.
7. Test pooled-connection context clearing and all direct, nested, search, count, aggregate, export, upsert, and RETURNING paths.

**Exit:** positive and negative RLS tests pass under the actual restricted runtime identity; cross-tenant probes are denied.

### Gate 4 — Operational APIs, in dependency order

1. Public catalog: approved shops, active menu items, wards, and safe public settings.
2. Shop management: shop application/approval, profile, hours, menu categories, menu items, image lifecycle.
3. Customer: addresses, favourites, cart validation, checkout price recomputation, minimum-order/open-hours checks, idempotent order creation.
4. Shop order lifecycle: accept/reject, preparation, ready, permitted updates, append-only status history.
5. Rider lifecycle: canonical provisioning, availability, assignment offers, acceptance, pickup, delivery completion/failure, notes, reassignment and custody history.
6. Admin operations: audited review queues, shop/rider management, ward/fee configuration, reports and support access.
7. Financial operations remain disabled until the product owner approves COD custody, partial/over-collection, remittance, fees/commission, payout, refund, reconciliation, and separation-of-duties policies.

**Exit:** each endpoint has schema validation, server-derived identity/scope, idempotency where retryable, transactional invariants, audit events where sensitive, and integration/negative tests.

### Gate 5 — Frontend and four app entrypoints

1. Remove remaining legacy backend execution paths only after pure domain logic and regression tests are extracted.
2. Connect all business workflows to Neon APIs; no operational workflow may report success from local React state or localStorage alone.
3. Build distinct Customer, Shop, Rider, and Internal Admin app entrypoints over the shared identity/API/database.
4. Resolve role and shop membership from trusted API state; app-shell routing is UX only, never authorization.
5. Implement loading, empty, offline, stale, retry, conflict, validation, and permission-denied states.
6. Preserve unsynced local data during cutover; never silently erase browser data.

**Exit:** all four app shells and six logical role workflows are connected to server-authoritative data and pass regression tests.

### Gate 6 — Release qualification

- Unit, API integration, database integration, concurrency, migration, RLS, tenant-isolation, auth, and build tests pass.
- CI is Green on the exact latest PR head SHA.
- Full diff and dependency/security audit are complete.
- Development release is explicitly approved and its deployed revision/runtime identity/smoke evidence are verified.
- Production changes require a separate plan and separate explicit approval.
- Generate the four install packages only after all gates pass; do not ask for phone testing before then.

## 3. Mandatory negative and edge-case suite

- Customer A cannot read/change Customer B addresses, favourites, or orders.
- Shop A owner/staff cannot read/change Shop B resources through path, query, body, nested IDs, joins, counts, search, or exports.
- Staff with one permission cannot invoke another action; revoked/suspended membership is denied on the next request.
- A pending/rejected role request never grants elevated access.
- Public signup cannot create or request Shop Owner, Rider, Staff, Admin, or Super Admin roles; app-route/OAuth intent cannot elevate access.
- Customer + Shop Owner, Customer + Rider, or any other multi-role account state is rejected; role replacement must be atomic and leave exactly one active role.
- A Shop Owner candidate signing up from the Shop App receives no Shop role or Shop permissions before Admin approval of the exact Auth user UUID.
- A Rider cannot access another Rider's unassigned/currently reassigned delivery episode.
- Duplicate checkout and concurrent status/assignment/financial commands cannot create duplicate effects.
- Invalid order transitions, stale versions, missing identity context, and pooled-connection context leakage fail closed.
- COD/settlement records cannot be marked complete without verified collection, custody transfer, recipient acknowledgement, and approved reconciliation policy.

## 4. Current blockers and approval boundary

- No six-role operational authorization or Shop Staff membership is implemented in the database/API.
- No business RLS policies or operational business APIs are implemented.
- No canonical delivery assignment/episode and financial ledger cutover is complete.
- COD and settlement policy decisions remain open.
- The Admin app route/shell is absent.
- Neon Auth browser round-trip and full multi-device business persistence remain unverified.

This plan authorizes documentation and source-only work only. Before Gate 2 or Gate 3, present the exact Development migration SQL, catalog diff, grants/RLS changes, data impact, backup/restore evidence, rollback/forward-recovery procedure, and test plan for explicit approval. Do not touch Production. Do not merge PR #14 or trigger its Development deployment without explicit approval.
