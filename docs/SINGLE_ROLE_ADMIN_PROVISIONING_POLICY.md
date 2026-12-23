# Single-Role Account and Admin-Provisioned Shop Owner Policy

**Status:** Approved product policy; implementation and migration are not yet complete.
**Scope:** Customer, Shop Owner, Rider, Shop Staff, Admin, and Super Admin identity provisioning.

## 1. Non-negotiable account invariant

An account has exactly one active application role at a time. Multi-role accounts are prohibited.

The following combinations must never exist:
- Customer + Shop Owner
- Customer + Rider
- Customer + Shop Staff
- Shop Owner + Rider
- Any other combination of two or more application roles

App-shell routing is presentation only. The API and database must enforce the same single-role invariant. A client must never be able to add, select, or change its own role.

## 2. Public registration

- Public self-registration creates a Customer account only.
- The Customer app is the only public signup flow.
- Shop, Rider, and Internal Admin app routes must not expose role selection or self-service role application.
- Query parameters, OAuth callback state, local storage, profile fields, and request bodies must never grant or request an elevated role.
- A Customer account cannot apply for Shop Owner or Rider status from inside the app.

## 3. Shop Owner onboarding

Shop Owner candidates are recruited/selected outside the application.

1. Admin selects the candidate and provides access to the Shop App.
2. Candidate signs up using their own email address.
3. The new account is not a Shop Owner and receives no Shop permissions merely because signup occurred from the Shop App.
4. Admin verifies the account identity and intended shop, then explicitly approves and provisions the account.
5. The authoritative role transition is a single-role replacement: Customer (or an unprovisioned account, if that is the approved bootstrap model) becomes Shop Owner. Customer must not remain assigned alongside Shop Owner.
6. The approval transaction must atomically establish the required Shop Owner-to-shop ownership/membership relationship. If provisioning fails, the role transition must roll back or remain inactive.
7. Before approval, the candidate cannot read or mutate private Shop data or use Shop operational APIs.

The Admin approval workflow must bind approval to the exact authenticated account UUID, not merely a caller-supplied email string. Email text is not proof of account ownership.

## 4. Rider and Shop Staff

- Rider accounts are recruited and provisioned by Admin out of band. There is no public Rider application or self-promotion.
- Shop Staff are hired outside the app. No public Staff signup or role application is available.
- If Staff access is later required, it must be a separate Admin/Shop Owner-controlled, shop-scoped membership process with explicit least-privilege permissions. Staff membership is not a second global role layered on top of Customer.
- Admin and Super Admin remain controlled internal provisioning only.

## 5. Required backend/database contract

Before activating the workflow:
- Enforce at most one active role per user with a database constraint/index or equivalent transaction-safe mechanism.
- Replace the current Customer-base-role assumption. Customer is not a permanent base role for Shop Owner/Rider/Admin accounts.
- Ensure profile bootstrap creates Customer only when the user has no assigned role; it must never re-add Customer to an already provisioned non-Customer account.
- Role transition must lock the target account, verify the current state, record actor/reason/time, revoke obsolete grants, and atomically assign the new single role.
- Admin authority must be capability-based and read from current server-side state; no client-supplied Admin flag.
- Bind Shop Owner provisioning to a single approved shop and enforce owner uniqueness/transfer rules.
- Deny by default when role state is missing, duplicated, unsupported, or inconsistent.
- Enforce the same invariant on reads, mutations, exports, background jobs, and any future realtime path.

## 6. Required negative and concurrency tests

- Customer cannot submit a Shop Owner or Rider application.
- Signup from /shop or /rider does not elevate or create a multi-role account.
- Customer + Shop Owner and Customer + Rider fixtures are rejected as invalid persisted state.
- A Shop Owner login/profile bootstrap never inserts Customer.
- Candidate cannot access Shop APIs before approval.
- Approval targets the exact authenticated account UUID and cannot be replayed or approved twice.
- Concurrent approvals/role changes cannot create two active roles or two active owners for one shop.
- Failed shop provisioning rolls back the role change.
- Staff cannot self-invite, self-grant, or cross shop boundaries.
- Admin cannot create or elevate another Admin/Super Admin unless the separately approved governance process allows it.

## 7. Current implementation blockers

The current source branch has removed public role-request flows, but the database migration history and live helper still require separate remediation:
- `GET /v1/me` still calls `public.ensure_customer_role($1::uuid)`, but no definition exists in tracked migrations. Verify its live Development definition after Neon re-authentication. It must never add Customer to an Admin-provisioned Shop Owner/Rider/Admin account. No DB change was made.
- Public `POST /v1/role-requests` and its frontend UI/client helper have been removed. The old `0002_role_registration_requests.sql` migration/table is retained as historical DB state; no DROP/DDL has been applied.
- OAuth callback no longer carries role-request intent. Customer signup is exposed only in Customer App; Shop/Rider app shells are sign-in-only.
- Frontend app-shell session handling now fails closed unless exactly one persisted role matches the selected app. Database constraints still permit multiple role rows.
- Existing migrations permit multiple role rows and do not implement Admin approval/provisioning or the required account-to-shop ownership transition.

These are blockers, not proof that the new policy is implemented. Do not claim production enforcement until the code, clean-install migrations, Development migration, and adversarial tests all match this contract.

## 8. Change-control boundary

This policy document does not apply DDL, change Development or Production data, alter grants/RLS/Auth, deploy the Function, or merge the PR. Any database migration or live role/data backfill requires a separate explicit approval.
