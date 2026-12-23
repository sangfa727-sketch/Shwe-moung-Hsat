# Big Big — Shwe Mong Hsat Food Delivery

မိုင်းဆတ်မြို့အတွက် multi-shop food-delivery platform ဖြစ်သည်။ GitHub repository အမည်ကို `Shwe-moung-Hsat` အတိုင်း ထားရှိထားသည်။

## Architecture

- Frontend: Next.js 15, React 19, TypeScript, Tailwind CSS.
- Backend: Neon PostgreSQL + Neon Managed Auth (Better Auth) + Neon Function API.
- Web frontend deployment target: GitHub Pages.
- Shared backend တစ်ခုကို Customer, Shop, Rider နှင့် Internal Admin app shells များက အသုံးပြုမည့်ပုံစံဖြစ်သည်။
- Client မှ PostgreSQL ကို တိုက်ရိုက်မချိတ်ရ။ Database credentials များကို server-side Function တွင်သာထားရမည်။
- UI route သည် authorization boundary မဟုတ်ပါ။ API နှင့် database က role, membership, resource ownership နှင့် tenant isolation ကို သီးခြားစစ်ဆေးရမည်။

## Current implementation status

### Frontend routes currently present

| Route | Current purpose |
|---|---|
| `/` | Customer-default app |
| `/customer` | Customer app context |
| `/shop` | Shop Owner / Shop Staff app context (UI context only; backend membership workflow not implemented) |
| `/rider` | Rider app context |
| Internal Admin | Admin UI component ရှိသော်လည်း Neon-backed protected route/workflow မပြီးသေးပါ |

လက်ရှိ route များသည် app context ကို ခွဲပေးထားခြင်းသာဖြစ်ပြီး Android APK လေးခု သီးခြားထုတ်ပေးနိုင်သည့် native packaging မဟုတ်သေးပါ။ PWA manifest/service worker ရှိသော်လည်း native APK/AAB build pipeline မတည်ဆောက်ရသေးပါ။

### Neon API currently implemented

| Endpoint | Purpose |
|---|---|
| `GET /health` | Database connectivity check |
| `GET /v1/me` | Authenticated user's own profile and assigned roles |
| `PATCH /v1/me` | Own display name and phone update |
| `POST /v1/role-requests` | Removed; retired route returns 404. Legacy DB migration/table is retained pending a separately reviewed forward migration. |

အခြား business endpoints များ မရှိသေးပါ။ ထို့ကြောင့် အောက်ပါလုပ်ငန်းများကို Neon-backed multi-device production workflow အဖြစ် မသုံးနိုင်သေးပါ။

- Shop registration approval, shop membership, Staff invitation and permissions
- Shop profile, menu/category/image CRUD
- Customer addresses and favourites
- Checkout, authoritative price/ward/open-hours validation, idempotent order creation
- Shop order inbox and order-state transitions
- Rider provisioning, assignment, pickup, delivery and failure handling
- COD collection/reconciliation and settlement
- Admin/Super Admin provisioning, review queues and protected management operations

### Role model target

Logical roles: `customer`, `shop_owner`, `shop_staff`, `rider`, `admin`, `super_admin`.

- Public registration: Customer only.
- Shop Owner: externally recruited; candidate signs up with their own email through the Shop App; Admin explicitly approves and provisions a single Shop Owner role.
- Rider: externally recruited and provisioned by Admin; no public Rider application.
- Shop Staff: hired outside the app; no public signup or role application. Any future access must use a controlled, shop-scoped least-privilege process.
- Admin and Super Admin: controlled internal provisioning only.
- Every account must have exactly one active application role. Customer + Shop Owner, Customer + Rider, and all other multi-role combinations are prohibited.
- Frontend and API no longer expose public role requests. The legacy role-request table/migration and current database multi-role constraint remain unchanged pending an approved forward migration; exact-one-role enforcement is not yet complete at database level.

## Security and readiness constraints

- JWT signature, issuer, audience, algorithm and subject validation are implemented in the Neon Function.
- User identity is derived from the verified token; SQL values are parameterized.
- CORS allowlist, request IDs, no-store responses, bounded request bodies and rate limits are present.
- These are source-level safeguards, not proof of complete production security.
- Operational business APIs and tenant-aware RLS are not implemented. Do not expose business tables until API authorization, RLS transaction context and adversarial cross-tenant tests are complete.
- Clean migration-only initialization still needs to reproduce required runtime-role provisioning before it can be considered independently reproducible.
- Google OAuth and real-account flows still need real-device/browser verification.

See `docs/NEON_API_CUTOVER_READINESS_AUDIT.md`, `docs/AUTHORIZATION_CONTRACT.md`, and the related security/data-model design documents for the current blockers and implementation order.

## Local development and verification

```bash
npm ci
npm run typecheck
npm test
npm run build:pages
```

Neon Function tests and bundle checks are part of GitHub Actions CI. Use the Node version specified in `.github/workflows/ci.yml` for local parity.

## Current release gate

The project is **not ready for user acceptance testing or APK distribution yet**. Before requesting phone installation testing:

1. Implement and verify all four app workflows against the shared Neon backend.
2. Complete the six-role provisioning and authorization model.
3. Implement operational RLS and tenant/resource isolation tests.
4. Complete transactional order, rider and COD/settlement workflows.
5. Verify real account registration/login and cross-device persistence.
6. Add four separate installable Android packages (or a verified PWA installation strategy, if explicitly chosen) and test release builds.
7. Require exact-head CI Green and complete the source/security audit.

Browser/device UI acceptance testing will be performed by the project owner after the four app packages are ready. No Production deployment, database privilege/schema change, or PR merge is authorized by this README.
