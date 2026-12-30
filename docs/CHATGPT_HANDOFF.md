# ChatGPT Handoff — Big Big (Shwe-moung-Hsat)

> Written by Muse on 2026-12-30 (Asia/Yangon) at the user's request, so ChatGPT
> knows exactly what Muse changed, what Muse could **not** connect or finish,
> and what to do next. Read this before continuing on this branch.
>
> - Repo: `sangfa727-sketch/Shwe-moung-Hsat` (note spelling: **moung**)
> - Branch: `port-pr37-ui-to-development` (PR #38, base `development`)
> - Head when this was written: `9967703`
> - **Do not merge, deploy, or touch Production without the user's explicit
>   approval for that exact step.** Approval to build/open a PR is not
>   approval to merge. Keep these states separate in every report:
>   built/tested → PR open → merged → deployed/live → device-verified.

---

## 1. What Muse changed

### PR #37 (merged to `main`, commit `15580b9`) — UI/performance pass
Muse originally applied this to `main`, which turned out to be the **demo**
surface. The real App Owner (login + App Owner Console + Neon) lives on
`development`. That wrong-base mistake was Muse's; the work was then ported.

- Lazy-load role surfaces (Owner/Admin/Rider/Auth/Checkout/Orders) with
  skeleton fallback. First Load JS 251 kB → 209 kB, page 139 kB → 96.9 kB.
- Cheaper glass: backdrop-blur only on header/nav/sheet/toast (16px → 12px);
  chips/inputs solid gradient; removed `background-attachment: fixed`;
  button motion transform/opacity only; `content-visibility` on cards.
- Tablet (768px): app column 440px → 720px, shop list 2-column, wider
  nav/sheet, zero horizontal overflow.
- Category photo crop editor: drag + zoom slider inside the exact circle
  preview; framing baked into a 256px `photoDataUrl` on save (old data
  format kept, customer circle shows the chosen framing).
- Palette/placement kept: palette B turmeric + liquid-glass hybrid, compact
  "ကျစ်ကျစ်လစ်လစ် ချစ်စရာ တည်ငြိမ်တဲ့ ခန့်ညားမှု" (compact, cute, stable,
  dignified). Layout placement was not redesigned.

### PR #38 (this branch) — port to `development`
- Muse's original port commit `0c33584` touched only 4 files
  (`app/globals.css`, `components/App.tsx`, `components/Admin.tsx`,
  `components/ui.tsx`): lazy-load incl. NeonAuthScreen/NeonAdmin/OwnerOrders,
  blur reduction, tablet layout, category crop. The `App.tsx` conflict was
  resolved keeping the Neon auth imports. **No backend/auth logic was
  changed, and no demo data/labels were reintroduced** (audited 2026-12-30).
- Known weakness of Muse's port: the crop editor existed only in the
  **local** Admin, because the server NeonAdmin category had no photo field
  yet (see §3.2).
- After Muse's port, ChatGPT continued on this same branch (~80 commits:
  category image server upload, OwnerApp shell, migration status/tab,
  APK workflow, guarded migration runner, etc. — see the PR #38 body).
  Those are ChatGPT's changes, not Muse's; verify them on their own merits.
- Muse audit fix `9967703`: `next.config.mjs` basePath had wrong case
  `/Shwe-moung-HSat` (capital S) → corrected to `/Shwe-moung-Hsat`.
  Wrong-case basePath breaks Pages asset paths and produces the unstyled
  splash / style-not-loading error. Tests/typecheck/Pages build passed and
  asset paths were verified after the fix.

### APK attempts by Muse (outside the repo; no repo changes)
- v1.0 wrapped the **main live demo** — wrong surface (user caught this).
- v1.1 embedded the `development` build (login + App Owner Console).
- v1.2 embedded the PR #38 branch build, but the old demo APK's service
  worker on the `github.io` origin intercepted the new CSS/JS, fetched them
  from the live site where those hashes don't exist → 404 → unstyled splash
  stuck on "ဖွင့်နေပါသည်...". PR #38 code itself was not broken.
- v1.3 switched origin to `https://localhost` to escape the poisoned service
  worker; splash fixed but **login then failed** on the user's phone
  (login had worked before). CORS preflight tests passed for both origins,
  so the likely cause is WebView session-cookie / trusted-origin behaviour,
  not CORS headers.
- v1.4 returned to the `https://sangfa727-sketch.github.io` origin (the one
  where login worked) and added: kill-switch service worker for `sw.js`
  (clear caches + unregister + reload), `ServiceWorkerClient` interception
  so service-worker asset fetches are served from embedded files with
  correct MIME types, and a one-time storage/cookie clear on first run.
- **v1.4 login is NOT device-verified.** The user still needs to install it
  and confirm login → App Owner Console. See §3.5.

### Earlier backend slices by Muse (already merged to `main`, for context)
Slices 1–6: CI/deploy gate repair, DB schema + Neon Function extraction,
catalogue read API, customer account API, order core API, rider API,
admin/settlement API, migration runner + `docs/BACKEND_DEPLOY.md`.
Migrations 0001–0011 were applied to the Neon **Development** branch and the
Neon Function deployed there with the user executing the manual steps
(2026-12-27). `/health` ok, database connected; catalogue wards still empty
(no real ward/shop data seeded yet).

---

## 2. Design standard (do not regress)

- Premium, studio/international-standard UI/UX; fast and lightweight;
  one tap triggers only its own action.
- Palette B turmeric + liquid-glass hybrid; content cards solid so Burmese
  text/prices stay readable; owner/admin/rider calmer solid with glass
  header/nav only.
- Overlays (cart bar, toast, sheets) must never cover or block what is
  under them; sheets open centred, above the bottom nav.
- Every visible button must actually perform its action. Hide actions that
  cannot perform yet. Never fake sync, payment, GPS, push notifications,
  ratings, discounts, or marketplace categories (future categories stay
  hidden until the user approves showing them).
- Do not invent commission, delivery-fee ownership, ward/shop data, or
  payment rules — all still undecided by the user.

---

## 3. What Muse could NOT connect / finish — exact instructions

### 3.1 Database connection, migrations, provisioning (Muse cannot enter Neon)
Muse has GitHub access only. Muse **cannot** open the Neon console, run
migrations against a real database, provision roles/users, insert secrets,
or dispatch deploys. Anything below needs the user (or ChatGPT with the
user) to execute, with Muse only guiding step by step.

Current verified DB facts (from PR #38 read-only inspection — re-verify
before acting, they may have changed):
- Development history is at v14; versions 13 and 14 have **NULL checksums**
  (source names match; migration 0013 Owner bootstrap function/ACL and
  0014 Shop Owner read grants verified read-only).
- Production history is at v5; the designated App Owner Auth identity and
  the `smh_api_runtime` role are **missing** there. (History: on 2026-12-27
  migrations 1–5 were applied to the Neon main/Production branch by mistake
  via the wrong connection string and stopped at migration 6 because the
  runtime role did not exist there. Do not assume Production is clean.)
- The App Owner DB Migration tab is read-only by design (no raw checksums,
  no SQL apply). Workflow definitions in this PR are source-only and cannot
  be dispatched until present on the default branch (`main`).

Instructions:
1. Before any apply: verify target project + branch + role from evidence
   (screenshot/console), never from assumption. Owner role
   (`shwe_mong_hsat_app`) is for migrations; `smh_api_runtime` is the
   limited runtime role for the API. Never ask the user to paste secret
   values or connection strings into chat.
2. Always dry-run / read-only preflight first and state the expected result.
   Stop and re-check on any contradiction (e.g. applied count not matching).
3. NULL-checksum adoption on Development only with the user's explicit
   approval phrase; **never** adopt NULL checksums on Production.
4. Production stays blocked until `smh_api_runtime` and the designated
   Owner Auth identity are provisioned and preflight passes. Production
   migration/deploy needs its own explicit user approval.
5. RLS is still disabled / no application policies on Development tables
   (API relies on scoped queries + least-privilege grants). Treat DB-level
   RLS, shop-membership/Staff persistence, Shop Owner invitation + Admin
   approval provisioning, Admin-only Rider provisioning, and clean-install
   reproducibility as **unproven** until negative tests prove them.
6. Public catalogue endpoints still lack IP rate limiting (pagination is
   bounded). Add limiting before real traffic.

### 3.2 Server category photo field
Muse's crop editor saved only to local Admin data because the server
category had no photo field. ChatGPT's later commits on this branch added
category image server upload — **verify end to end before claiming it
works**: DB column → API write/read with admin-only authorization → storage
→ customer category circle shows the same cropped framing → hide/show and
delete behave. If any link is missing, finish that link; do not present the
local-only editor as server-connected.

### 3.3 Workflow file case fix (Muse cannot push workflow files)
The Muse GitHub App has **no workflows permission**; pushing
`.github/workflows/*` returns `403 Resource not accessible by integration`.
Muse therefore could not fix the remaining wrong-case paths. Verified on
this branch on 2026-12-30: each file below still contains one
`Shwe-moung-HSat` (capital S) alongside correct occurrences:

- `.github/workflows/ci.yml` (password-reset URL, around line 124)
- `.github/workflows/android-owner-apk.yml` (around line 58)

Instruction: change every `Shwe-moung-HSat` → `Shwe-moung-Hsat` in those
two files via GitHub web (or ChatGPT if it has workflow access), then
confirm the password-reset URL and APK asset paths resolve. Do not change
anything else in those files in the same edit.

### 3.4 Neon deploy / workflow dispatch
Muse cannot dispatch GitHub Actions workflows. Pages deploy and Neon
Function deploy are manual user steps (Actions → workflow → Run workflow,
branch `main`, exact-SHA CI gate must pass first). After any merge, tell
the user the exact workflow name and branch, then verify live yourself
before claiming it is live. Merged ≠ deployed ≠ device-verified.

### 3.5 APK service worker / origin limits
- Keep the APK on the `https://sangfa727-sketch.github.io` origin — that is
  the origin where Neon Auth login worked and which the API CORS allowlist
  trusts. Do not switch to `localhost`/file origins casually; v1.3 proved
  login breaks there on a real phone even though CORS preflights pass.
- Keep the kill-switch `sw.js` and `ServiceWorkerClient` asset interception
  until every installed old APK has updated past the poisoned service
  worker; removing them early reintroduces the unstyled-splash 404s.
- Serve embedded assets with correct MIME types (CSS/JS especially) and
  keep basePath exactly `/Shwe-moung-Hsat` (case-sensitive).
- First run after origin/storage changes clears storage once, so the user
  must log in again — say so in the release note instead of letting it look
  like a bug.
- Muse's APKs are debug-signed (direct install only, "unknown source"
  prompt, not Play Store). A release keystore/signing setup is still needed
  before any store submission.
- Acceptance test still outstanding: install v1.4 (or its successor) over
  the old APK on the user's phone → styled login page → login succeeds →
  App Owner Console loads with server data. Do not claim the APK works
  until the user confirms this on device.

### 3.6 Frontend wiring / data still pending
- Customer order checkout/list, owner order actions, rider actions, and
  admin approval/settlement against the real APIs are not all wired in the
  live/demo surface; the App Owner Console on `development` is the real
  surface. Do not present demo interactions as server-persisted.
- Real မိုင်းဆတ် ward list + delivery fee/minutes, test shop/menu, and
  rider roster have not been provided/seeded yet (catalogue wards empty).
  Do not invent this data; ask the user when the login/order path is ready
  to test — data alone does not make ordering usable.
- App-split choice (one app with login-role separation recommended vs two
  vs four apps), commission model, and delivery-fee ownership remain the
  user's undecided choices.

---

## 4. Pending UI complaints from the user (2026-12-30) — fix these

The user said Muse's UI design is good, but errors that ChatGPT had fixed /
removed came back, and listed the following for the App Owner UI. Treat
each as an acceptance criterion; exercise the actual tap path headless
(mobile 390px + tablet 768px) and screenshot before/after:

1. **Add card expanded all at once** — add forms must start collapsed and
   open one at a time on tap (sheet or expand), not all unfolded.
2. **Sections not in their own compartments** — each area gets a clear,
   separated section structure; tidy, stable placement
   (တည်တည်သန့်သန့် သပ်သပ်ရပ်ရပ်).
3. **Tap bleed** — tapping one card/button must not visually trigger the
   other cards. Fix nested handlers, active/ripple state only on the
   tapped item, no layout shift. One tap = only its own action.
4. **Not premium** — premium studio structure/design throughout, per §2.
5. **Landing / loading page not good** — premium, fast splash/landing, no
   unstyled flash (basePath case in §1/§3.3 is part of this), loading state
   must always progress to login/content or a clear Burmese error + retry.
6. **Category card actions** — hide/show (ဖျောက်မည်), close (ပိတ်မည်),
   and delete (ဖျက်ရန်) buttons present and working, **plus an edit pencil
   ✏️ icon at the card corner** for editing the image — do not show the
   text "ပြင်မည်" instead of the pencil.

Also keep: category image drag + zoom adjustment inside the circle
(§1), tablet layout, lazy-load performance, and overlay non-blocking (§2).

---

## 5. Verification checklist for whoever continues

- [ ] Tests + typecheck + production build + Pages build pass.
- [ ] Headless mobile 390px and tablet 768px: login, App Owner sections,
      add-form open/close, category hide/close/delete/pencil-edit, tap
      isolation, zero horizontal overflow, zero page errors. Screenshots.
- [ ] Every changed button exercised, not just rendered.
- [ ] Auth/App Owner logic unchanged unless the task explicitly says so;
      negative tests for role/ownership boundaries still pass.
- [ ] No demo data/labels on the real App Owner surface.
- [ ] Report states separately: built/tested, PR open, merged,
      deployed/live, device-verified. Never claim a later state early.
- [ ] No merge/deploy/Production step without the user's explicit approval
      for that exact step.

## Muse UI structure pass (2026-12-30)
Done: add forms (ward/category/admin-appoint) collapsed, one open at a time (+/× toggle);
each tab wrapped in separated `.owner-section` compartment; tap isolation (stopPropagation
on buttons/tabs/pencil, card contain, tap-highlight off, focus-visible ring);
category card ✏️ pencil at top-right corner opens edit panel (name + photo upload/replace,
close ×, save via existing updateNeonAdminCategory/uploadNeonAdminCategoryImage);
hide/show (ဖျောက်မည်/ပြမည်), close/open (ပိတ်မည်/ဖွင့်မည်), delete with confirm kept;
OwnerApp loading now branded SplashScreen; layout inline critical background (no unstyled flash);
premium header gradient, max-w-5xl tablet column.
Verified: typecheck, Pages build (owner env), vitest 385 passed (2 backend integration files
need backend deps installed), headless login screenshots mobile 390 + tablet 768.
NOT connected/done by Muse: database migrations/deploy (Neon), workflow file case fixes
(ci.yml, android-owner-apk.yml password-reset URL `Shwe-moung-HSat`), server-side category
photo field existed via ChatGPT upload endpoint (reused, not changed), APK rebuild/device test,
merge of PR #38. ChatGPT: please fix workflow case, verify category edit save on device,
rebuild APK from this branch, then merge decision with user.

## 2026-12-30 Glassmorphism restore (Muse)
- Liquid glass restored on App Owner chrome only: `glass-owner-header`, `glass-owner-nav` (selected tab sheen/shadow), `glass-auth` login card, existing `glass-sheet`/`glass-toast`; content cards solid readable, blur capped 12–14px, never on scrolling list items (performance).
- Premium motion: button press scale .97, tab .96, `.pressable` cards .985, transform/opacity only, `btn-sheen` specular on primary/action buttons; `prefers-reduced-motion` and `prefers-reduced-transparency` fallbacks included.
- Structure fixes (collapsed add panels, compartments, tap isolation, category pencil) preserved; auth/backend untouched.
- Verified: typecheck, full tests, Pages build pass; headless login mobile/tablet + owner glass harness screenshots. Not device-verified; PR #38 not merged.
