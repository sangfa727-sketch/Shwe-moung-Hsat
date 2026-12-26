# Slice 1 — manual workflow edit (Muse GitHub App has no workflows permission)

Pushing `.github/workflows/ci.yml` via the Muse GitHub App returned
`403 Resource not accessible by integration` on 2026-12-26. A human with
repo access must apply this edit on GitHub web (or grant the app the
workflows permission), ideally on branch `slice-1-ci-gate` before merging,
or directly on `main` in the same change window.

In `.github/workflows/ci.yml`, add an `if:` guard to each backend step:

- "Validate migration source sequence and metadata":
  `if: hashFiles('db/migrations/**') != ''`
- "Install locked Neon Function dependencies",
  "Neon Function dependency security audit",
  "Bundle Neon Function for Node 24",
  "Upload Neon Function deployment bundle":
  `if: hashFiles('backend/neon-function/package.json') != ''`

Nothing else in the workflow changes. After this edit + this PR merged,
push CI on main can pass (tests fixed in this PR), and then Pages can be
published manually: Actions → "Deploy to GitHub Pages" → Run workflow →
branch `main`. The gate requires that exact main SHA to have a successful
main-branch push CI run first.
