# Big Big — slice-by-slice plan (from 2026-12-26)

Rule: one small slice = one PR = tests green = merge (separate approval)
= deploy (separate approval) = phone check. Never stack a 131-file PR again.

## Slice 1 — unblock CI / Pages gate (this PR)
Root cause found 2026-12-26: `main` has no `backend/` or `db/migrations/`
(they live only in draft PR #14), but `.github/workflows/ci.yml` on main
unconditionally runs `npm run migrations:check` (script does not exist on
main) and `npm ci --prefix backend/neon-function` (directory does not
exist). CI on main therefore cannot pass. `page.yml` requires a successful
main-branch push CI run for the exact SHA before publishing, so manual
Pages dispatch can never succeed either. Latest Pages run #17 failed
2026-12-23; live site still serves the earlier successful deployment.

Fix: guard backend/migration CI steps with `hashFiles(...)` so they run
only when those files exist; fix 7 stale unit tests (schema v9→v10
expectations, demo-owner assignment) so `npm test` passes on main.

After merge: push to main triggers CI; when it is green for that exact
SHA, publish via Actions → "Deploy to GitHub Pages" → Run workflow
(manual dispatch, branch main). Merging never auto-publishes.

## PR #14 split sequence (131 files)
Extract in this order, each its own PR from main, rebasing PR #14 after
each landing until it shrinks to nothing:
1. Docs/ADRs only (~50 files in `docs/`) — no code risk.
2. DB schema: `db/migrations/` (6) + `db/provisioning/` (1) +
   `scripts/validate-migrations.mjs` + migration tests — no runtime yet.
3. Neon Function core: `backend/neon-function/` (19) health/profile only,
   with its tests; CI backend steps start running automatically.
4. Frontend auth shell: `lib/neon-*.ts`, `lib/oauth-routes.ts`,
   `app/{admin,customer,rider,shop}/page.tsx`, Auth/App wiring — demo UI
   must stay usable when backend is absent.
5. Domain logic + tests (`lib/*-logic.ts`, `lib/__tests__/`).
6. Workflows: `deploy-neon-development.yml` last, manual-only.

## Slice 2 — customer read path
Wards/shops/menu read API + frontend reads real data; demo fallback labelled.
## Slice 3 — login + profile/addresses/favourites.
## Slice 4 — order core loop (customer → owner accept) + permission tests.
## Slice 5 — rider assign/pickup/deliver/COD.
## Slice 6 — admin approval/provisioning + settlement, then pilot.

Open business decisions (do not invent): commission rate, delivery-fee
ownership, real ward/shop/rider data, payment beyond COD/manual KBZ/Wave.
