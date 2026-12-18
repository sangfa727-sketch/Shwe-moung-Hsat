# UI / Function Spec — ရွှေမိုင်းဆတ် (Shwe Moung Hsat)

> **Purpose.** The UI is being built section by section, functionally complete
> on-device first. When all sections are done, this document is handed to
> ChatGPT to build the database/backend **from the actual UI, pages and
> functions described here** — so every screen, field, action and state below
> is factual to the shipped UI, not aspirational.
>
> **Program order:** 1 Shop owner ✅ → 2 Admin ✅ → 3 Rider ✅ →
> 4 Customer final check ✅ → **backend spec/build (this document, final)**.
>
> **Current data reality:** on-device only (`localStorage`, store schema
> **v7**, key `shwe-moung-hsat-m1-v1`), clearly labelled **နမူနာ demo**.
> A Supabase layer exists in the repo but is **paused** by user direction;
> Section 1–4 fields marked ★ are not yet in `supabase/schema.sql` or the
> row mappers — the backend build must add them (listed per entity below).
> Money is MMK (integer ကျပ်). Times are epoch ms unless noted.
> City: မိုင်းဆတ်, organised by wards (ရပ်ကွက်).

---

## Design tokens — Palette B နနွင်း Turmeric (chosen 2026-12-19)

Replaces the earlier dark brown/black + gold scheme app-wide (layout/UX
unchanged). Tokens live in `tailwind.config.ts` + `app/globals.css`;
logo (`components/ui.tsx` LogoMark), `public/icon.svg`, PWA manifest
theme/background and `app/layout.tsx` themeColor match.

| Token | Hex | Use |
|---|---|---|
| `ivory` (bg) | `#FFF9EE` | app background (gradient to `#FDF3DD`/`#FAECD0`) |
| surface | `#FFFFFF` | cards (`card-premium` to `#FFFAF0`), sheets |
| `primary` | `#B97A08` | turmeric accents, prices, rings, focus |
| `primary-grad` | `#F5BE3C → #E3A81C → #C97F0A` | primary buttons, cart bar, active chips/tabs |
| `primary-ink` | `#3A2A08` | text on primary gradient |
| `primary-pale` | `#FBE3A1` | text/badges on teal bars |
| `primary-soft` | `#FBF0D3` | soft turmeric surfaces, demo badges |
| `teal` (hero/bar) | `#0C4A48` | hero/total cards, segmented bars, accents (header/nav are light glass, below) |
| `teal-accent` | `#0F5E5C` | hero gradient start, accents |
| `teal-soft` | `#E3EFEC` | soft teal surfaces |
| `ink` (text) | `#2E2417` | body text |
| `muted` | `#7D6F5A` | secondary text |
| `line` (border) | `#F0DFC0` | borders/dividers |
| `success` | `#2E8B57` (+soft `#E2F2E7`) | open, delivered, paid |
| `warning` | `#B45309` (+soft `#FDF0DD`) | pending/attention |
| `danger` | `#B42318` (+soft `#FDECEA`) | reject, overdue, errors, COD collect |

Category art thumbnails use turmeric/teal/green gradients (`art-*` in
`globals.css`). Premium style layer (user refinement 2026-12-19, reference food-app
finish, layout/placement unchanged): 22px card radii with pastel
turmeric/teal tinted surfaces (shop cards alternate), layered soft
shadows instead of hard borders, pill primary buttons/cart bar with
smooth turmeric gradient + coloured shadow, floating pill bottom-nav
with active pill highlight, pill search bar, 28px sheet radii, rounded
food-art thumbnails, gentle press scale + transitions.

Desktop ambient around the 440px app column is deep teal
(`#0E3A38 → #07211F`) with a turmeric glow.

### Liquid-glass hybrid style (user-chosen 2026-12-19)

After comparing mock screenshots the user chose a **hybrid** liquid-glass
finish over the premium style above (layout/placement/compactness
unchanged; utilities in `app/globals.css`):

- **Ambient:** turmeric/peach/teal gradient-mesh tints blended over ivory
  inside the app column (`.app-column`).
- **Glass:** sticky header (turmeric → pale-green/teal wash, blur +
  specular edge, `.glass-header`), floating bottom nav (frosted white
  pill `.glass-nav` with a **raised turmeric circular Order button**,
  5 real tabs), cart bar (turmeric gradient + glass sheen `.glass-cart`),
  pill search + form inputs (`.glass-input`), chips/badges (`.glass-chip`),
  sheets (`.glass-sheet`), toast (`.glass-toast`).
- **Home cues** (from the reference middle screen the user liked):
  ward/location row with a glass pin circle, circular category icon
  chips with labels underneath (real admin-managed categories, rich
  full-colour filled food illustrations in `components/ui.tsx`
  `CategoryIcon` on soft tinted circles — never thin line icons, no
  emoji, no fake discount/rating/calorie/heart badges).
- **Splash / loading:** turmeric + liquid-glass branded splash
  (logo, ရွှေမိုင်းဆတ်, shimmer bar) for first paint / route loading;
  ivory `html` background so no old brown page flashes. It is only a
  first-paint state — no artificial delay before the app.
- **Solid on purpose:** content cards stay white/pastel with **no blur**
  (Burmese text/prices/statuses crisp, scroll cheap); primary buttons
  stay turmeric gradient pills; owner/admin/rider screens keep calm
  solid cards/segmented bars with glass header/nav only.
- **Accessibility/perf:** blur only on fixed/sticky bars + sheets
  (chips/inputs get a light blur); `@supports` solid-tint fallback when
  `backdrop-filter` is unavailable; `prefers-reduced-transparency`
  switches glass + mesh to solid; `prefers-reduced-motion` already
  honoured; 44px touch targets kept; header subtitle no longer
  truncates (demo badge sits inline with the subtitle instead of
  crowding the Rider button).

---

## Section 1 — Shop owner (ဆိုင်ရှင်)

Entry: bottom nav **ဆိုင်ရှင်** (badge = pending orders across shops in demo;
own shops when connected as `shop_owner`). **Shop registration (owner
applies → admin approves):** one owner account may own **many shops**
(branches); each shop is applied for separately via
“+ ဆိုင်ဖွင့်ရန် လျှောက်ထားရန်” and starts `approvalStatus: "pending"` —
invisible to customers, not orderable — until admin approves it in
§2.3. Rejection carries a reason the owner sees, with re-apply.
The owner section only ever lists/manages **their own shops**
(`shop.ownerId`); the switcher chips show pending/rejected state.
Demo mode uses a labelled demo owner who owns **one** seed shop
(ရွှေတောင်); the other seed shops belong to their own labelled demo
owners, so the owner page shows only the owner's own shop info —
never other shops' name buttons.
Four tabs: **Order · Menu · အရောင်း (Sales) · Setting**.

### 1.0 Owner header (always visible above the tabs)

| Element | Behaviour / data |
|---|---|
| Shop switcher chips | Shown **only when the owner owns more than one shop**, labelled “ကိုယ့်ဆိုင်ခွဲများ” (own branches). One shop = no name chips, just that shop's info. Switching re-scopes every tab. Pending/rejected suffix on the chip. “+ ဆိုင်ခွဲအသစ် ဖွင့်ရန် လျှောက်ထားရန်” opens the application form (Setting tab); submitting creates a **pending** shop, not a live one. |
| Cover thumb / art initial | `shop.coverPhotoDataUrl` if set, else category art + first letter. Dimmed when effectively closed. |
| Shop name + နမူနာ badge | `shop.name`, `shop.isDemo`. |
| Meta line | `shop.category · ward.name · openTime–closeTime` (hours only when set). |
| **Open/closed toggle** (prominent, calm) | Writes `shop.isOpen` immediately + toast. State label underneath: `● ဖွင့်ထားသည်` / `ပိတ်ထားသည်` / `ဒီနေ့ ပိတ်ရက်` / `ဖွင့်ချိန်ပြင်ပ`. |
| Today summary (4 cells) | Orders placed today · pending (red when >0) · kitchen (accepted+preparing) · ready (ready+assigned). Derived from orders, see §1.5. |
| Sales line | Delivered today count + sales today (food subtotal of delivered-today orders). |
| New-order alert | When pending > 0 and not on Order tab: dark banner “Order အသစ် N ခု…” tapping it opens Order tab. |
| Closed-by-hours notice | When toggle is ON but hours/closed-day make it effectively closed: explains customer cannot order + where to change it. |

**Effective open rule** (used by customer add-to-cart, checkout, shop badges):
`isOpen` is the master switch; `closedDays` and the `openTime–closeTime`
window can only close further. `closeTime ≤ openTime` = past midnight
(e.g. 17:00–02:00); the small-hours part belongs to the previous day's
session for closed-day purposes. No hours set = manual toggle only.

### 1.1 Orders tab

Status-grouped list, groups in work order, newest first inside a group,
empty groups hidden, count badge per group:

| Group | Statuses | Primary action (one per state) |
|---|---|---|
| Order အသစ် — လက်ခံရန် | `pending` | **လက်ခံမယ်** (+ prep adjust, below) · secondary ငြင်းမယ် |
| ပြင်ဆင်ရန် | `accepted` | **ပြင်ဆင်စမယ်** · secondary အသင့်ဖြစ်ပြီ |
| ပြင်ဆင်ရန် | `preparing` | **ယူရန် အသင့်ဖြစ်ပြီ** |
| အသင့်ဖြစ်ပြီ — Rider စောင့်နေသည် | `ready`, `assigned` | none (note: waiting admin/rider, rider name+phone when assigned) |
| ပို့ဆောင်နေသည် | `picked_up`, `delivery_failed` | none (note; failed shows reason, admin re-plans) |
| ပြီးဆုံးပြီး | `delivered`, `rejected`, `cancelled` | none; first 5 shown + “နောက်ထပ် N ခု ပြရန်” |

- **New-order alert banner** at top when pending > 0.
- **Order card** (tap body → detail sheet; action buttons are separate tap
  targets and never open the sheet): customer name (+နမူနာ), code ·
  placed time · ward, item lines summary, payment label · total,
  prep-extra note, ETA promise; pending cards show a **live accept
  countdown** `လက်ခံရန် M:SS ကျန်` (red ≤ 2:00) to `acceptDeadline`;
  overdue active orders get a red ring + “အချိန်ကျော်နေသည်”.
- **Prep-time adjustment on accept:** chips `ပုံမှန် / +5 / +10 / +15 မိနစ်`
  on each pending card (and in the detail sheet). Accepting writes
  `status=accepted`, `prepExtraMinutes`, and moves `etaMinutes` +
  `etaDeadline` by the same amount, so customer/rider see one honest ETA.
  History event records “ပြင်ဆင်ချိန် +N မိနစ်”.
- **Reject:** sheet with reason chips (ပစ္စည်းကုန်နေပါတယ် / ဆိုင်
  အလုပ်များနေပါတယ် / ဒီနေ့ ပိတ်တော့မှာပါ) + free text; reason is stored as
  `endReason` and shown to the customer. Cancel ≠ reject.
- **Auto-cancel** (existing): pending past `acceptDeadline` → `cancelled`
  with a fixed Burmese reason; checked every 15 s while the app is open.
- **Order detail sheet:** code, customer, placed/ETA times, status pill,
  item lines with option + line totals, subtotal, delivery fee (ward),
  total, payment method, phone, address + landmark + ward, note, rider
  (when assigned), full status timeline with event times, state note,
  **Customer ကို ခေါ်ရန်** (`tel:` link), **အကျဉ်း ကူးရန်** (copies a
  plain-text summary: code/shop/status, items, subtotal, fee, total +
  payment, customer + phone, address, note, prep-extra, ETA — clipboard
  API with fallback, toast only on real success), and the same primary
  action as the card.
- Empty state when the shop has no orders.

### 1.2 Menu tab

- Header: `Menu (N မျိုး · ကုန်နေ M)` + **+ အစားအစာ ထည့်ရန်**.
- **Search** own menu (name/description/category) + **category filter
  chips** (အားလုံး + this shop's categories in shared-list order) +
  **အမျိုးအစားများ** sheet.
- **Bulk actions** (confirm dialog, shop-wide): အားလုံး ကုန်ပြီ မှတ်ရန် /
  အားလုံး ပြန်ရောင်းရန် → sets `isAvailable` on every item of the shop.
- Items **grouped by category** in shared-list order (popular first
  within a group) when unfiltered; flat list when searching/filtering.
- **Item row:** photo or category art, name (+ ★ လူကြိုက်များ badge),
  category · price · option count, ရောင်းနေသည်/ကုန်ပြီ, availability
  **toggle** (immediate + toast), actions **ပြင်ရန် / မိတ္တူ / ဖျက်ရန်**
  (44px targets). Duplicate creates “name (မိတ္တူ)”, copies options/prices,
  never demo-flagged. Delete asks confirm; past orders keep their snapshot.
- **Category sheet (shared list):** the one Admin/customer category
  list with this shop's item count per category. Owner may **add** a
  new category — it joins the Admin list immediately. Rename, delete,
  icon, colour and photo are Admin-only (§2.3b), so one owner cannot
  rewrite another shop's categories.
- **Item add/edit sheet fields:**
  - name (required), price MMK (required, > 0)
  - category (shared-list chips + free text; a new name joins the
    shared Admin category list in the same save and appears as a
    customer circle; “အားလုံး” is reserved)
  - description
  - **options editor:** rows of option name + **price delta** (+ကျပ်,
    ≥ 0, max 8, duplicates rejected). Customer picks one option; the delta
    is added to the unit price everywhere (option sheet chip shows
    `(+N ကျပ်)`, cart, checkout, order snapshot `unitPrice`).
  - photo (device pick, downscaled ≤800px JPEG data URL; replace/remove)
  - ရောင်းနေသည်/ကုန်ပြီ toggle, **★ လူကြိုက်များ** toggle (badged and
    listed first in its category on the customer menu)
  - Burmese validation errors inline; save toast.
- Empty states: no menu yet (CTA button), no search results (clear-search).

### 1.3 Sales tab (အရောင်း) — read-only, derived from orders

- **Today card:** orders placed today, delivered today, sales today
  (food subtotal of delivered-today; delivery fee excluded — labelled).
- **Last 7 days:** per-day delivered sales bars (by `deliveredAt` date),
  7-day delivered count + sales total.
- **Top items (7 days):** by qty among delivered orders, with amount.
- **Own-shop settlement (today, read-only):** delivered count, food
  subtotal, delivery fees (shown separately — ownership undecided, never
  merged into shop money), COD collected by riders, KBZPay total, Wave
  total, commission: `မသတ်မှတ်ရသေး` while `settings.commissionPercent`
  is null (never invented); when set, commission = % of food subtotal and
  net = subtotal − commission. **ငွေရှင်းတမ်း ကူးရန်** copies it as text.
- No editing here; commission rate itself is an Admin setting (Section 2).

### 1.4 Setting tab (shop settings)

Grouped calm form; one save button; **✓ သိမ်းပြီးပါပြီ** feedback + toast;
editing after save clears the saved banner. Create-shop uses the same form.

| Group | Fields |
|---|---|
| ဆိုင်အချက်အလက် | cover photo (wide preview, upload/replace/remove; shown full-card to customers), name (required), ward chips (required), shop category chips (admin-managed list, §2.3b), description, **phone** (Myanmar mobile validated + normalised; shown on customer shop detail as `tel:`), **address**, **landmark** |
| ဖွင့်ချိန်နှင့် မှာယူမှု | open/closed toggle, **open time / close time** (`HH:MM`; both or neither; equal rejected; overnight allowed; “အချိန် ရှင်းရန်” clears), **closed days** chips (တနင်္ဂနွေ…စနေ), prep minutes (0–240), **minimum order** MMK (food subtotal; empty = none; enforced in cart + checkout + order creation) |

Customer-visible effects (layout unchanged): cover thumb on shop card/detail,
effective-open badge, minimum-order label on shop card + cart warning with
remaining amount + checkout blocked, address/landmark/hours/phone line on
shop detail, category order + popular badge/order on the menu, option deltas
in prices.

### 1.5 Entities & fields this section needs (backend build list)

Existing entities are in `lib/types.ts`; **Section-1 additions are marked ★**
(all optional in the on-device model for migration safety; backend should
model them properly, e.g. `menu_categories` and `menu_item_options` tables
instead of name-keyed JSON).

**Shop** — `id, name, wardId→Ward, category, description, prepMinutes,
isOpen, isDemo`, ★`phone, address, landmark, openTime "HH:MM", closeTime
"HH:MM", closedDays int[0..6], minOrder MMK, coverPhoto (storage URL),
menuCategories string[] (ordered)`, plus owner link `ownerId→Profile`
(already in paused schema).

**MenuItem** — `id, shopId→Shop, name, price MMK, category (name),
description, photo (storage URL), isAvailable, options string[], isDemo`,
★`optionPrices {optionName: deltaMMK}, isPopular bool`.
Backend note: options want their own rows `(itemId, name, priceDelta,
sortOrder)`; an order line must snapshot name + unit price (already does).

**Order** (owner-relevant fields) — `id, code, shopId, shopName snapshot,
customerName, phone, wardId, wardName snapshot, address, landmark, note,
paymentMethod cod|kbzpay|wave, items[{itemId, name, option, unitPrice, qty}]
snapshots, subtotal, deliveryFee, total, etaMinutes, placedAt, etaDeadline,
acceptDeadline, status, history[{status, at, reason}], endReason,
riderId/riderName/riderPhone snapshots, assignedAt, readyAt, pickedUpAt,
deliveredAt, codCollected, codNote, deliveryFailReason, failedAt, isDemo`,
★`prepExtraMinutes`.
Statuses: `pending → accepted → preparing → ready → assigned → picked_up →
delivered`, plus `rejected, cancelled, delivery_failed` (see order-logic
transitions; ready-with-early-rider goes straight to `assigned`).

**Derived (no storage needed, but backend queries must support):**
today summary, 7-day sales by delivered date, top items, own-shop daily
settlement, pending counts/badges. `settings.commissionPercent (null =
unset)` and `settings.acceptTimeoutMinutes` are global (Admin section).

**Rules the backend must enforce server-side** (today client-side):
only the owning `shop_owner` (or admin) can mutate a shop/menu/its orders;
accept only from `pending` (with optional prep-extra moving ETA);
reject only from `pending` with reason; category delete blocked while
items reference it; option delta ≥ 0; minimum order + effective-open +
sold-out checked at order creation; accept-deadline auto-cancel needs a
server job (today it only runs while a client is open).

### 1.6 Honest limits of this section today

- On-device/demo only: owner actions persist in this browser's
  `localStorage`; another phone does not see them. No push notification
  for new orders (in-app banner/badge only, app must be open).
- Connected (Supabase) mode is paused: Section-1 fields would not survive
  a remote refetch until the backend build adds them.
- Photos are data URLs on-device (storage later); large photos can hit
  storage quota (save failures are swallowed to keep the app usable).
- Sales/settlement derive from orders stored on this device.
- Not device-verified: verified headless at 390×844 + unit tests only.

---

---

## Section 2 — Admin (စီမံခန့်ခွဲ)

Built 2026-12-19. Tabs (scrollable pill bar): **ပင်မ · Order · ဆိုင်များ ·
Rider · ရပ်ကွက် · ငွေရှင်း · အစီရင်ခံ · Setting**. Calm solid cards,
glass header/nav only; every control performs on-device.

### 2.1 Dashboard (ပင်မ)
- Today: orders placed, delivered, pending, cancelled+rejected;
  revenue split **COD collected vs KBZPay/Wave prepaid** (delivered only).
- **Needs-attention queue**, ranked: delivery_failed → ready-unassigned →
  overdue (past ETA, active) → pending too long (≥5 min placed or ≤2 min
  to auto-cancel). Tap → Order tab.
- Last-7-days bar chart (orders/day + delivered + revenue), top shops
  by delivered food subtotal (7 days), quick-action tiles to each tab.

### 2.2 Orders
- Search (code/phone/name/shop/rider), status chips with counts,
  filter sheet: **date (today / 7 days / custom range)**, ward, shop.
- Results **grouped**: ဆုံးဖြတ်ပေးရန် / ဆောင်ရွက်ဆဲ / ပို့ဆောင်ပြီး /
  ပယ်-ငြင်းထားသည်; overdue ring + pill.
- Detail (expand): timeline, items, totals, payment, customer/address.
  Actions: **call customer / shop (if phone) / rider (if assigned)**,
  **copy summary** (real clipboard), assign/reassign/unassign rider,
  failed-delivery retry or cancel, **admin cancel with reason** for any
  active order except picked_up (reason shown to customer).
- **Bulk assign**: select assignable orders (accepted/preparing/ready/
  assigned/failed) + one active rider → assign all; ineligible skipped
  and reported by count.

### 2.3 Shops (ဆိုင်များ)
- Search; per shop: open state, today orders/pending, today delivered
  sales, menu count + sold-out count.
- **Application queue** on top of Shops (badge on the ဆိုင်များ tab and a
  dashboard alert when >0): each pending application shows shop, ward,
  owner, phone, address, menu count, with **အတည်ပြုရန်** (shop goes
  live to customers) / **ပယ်ချရန်** (reason required, owner sees it and
  can re-apply) / Menu preview. Customers only ever see
  `approvalStatus: "approved"` shops (home, search, favourites, detail).
- **Add shop / edit profile** (same form as owner settings; admin-added
  shops are approved immediately), **view menu
  read-only**, **suspend/activate**: suspended shop blocks ordering
  everywhere (cart/checkout/reorder) and is labelled
  `ယာယီရပ်ထားသည်` to customers, with optional reason; owner sees a
  suspended banner. In-flight orders continue.
- **Delete guard**: shop with any order history cannot be deleted
  (suspend instead); never-ordered shop deletes with its menu items.

### 2.3b Shop categories (အမျိုးအစား)
- Admin CRUD for the shop category list (`shopCategories`: name,
  icon key, colour key, optional uploaded `photoDataUrl`) with live
  preview; 24 filled food icons are selectable, or the admin can
  upload a photo (centre-cropped square on-device) that fills the
  category circle instead — removing the photo returns to the icon.
  This **one list** drives the customer category circles, shop
  category chips (owner application / owner settings / admin shop
  forms) **and owner menu-item categories**. An owner creating a
  category while adding a menu item (or in the owner category sheet)
  adds it to this list immediately; Admin then manages its
  icon/colour/photo/rename/delete. Legacy menu-item categories join
  the list on migration (schema v10) — there is no disconnected
  per-shop category list. Customer circle filtering matches a shop
  whose shop category **or any menu item's category** equals the
  tapped circle.
- Rename rewrites every shop **and menu item** using the old name.
  Delete moves its shops and menu items to the fallback category
  (“အခြား” when present, else the first remaining) with a confirm
  naming both counts — nothing is orphaned; the last remaining
  category cannot be deleted. Duplicate names and the reserved
  “အားလုံး” are rejected.
- App entry must show the latest deployed UI without a manual refresh:
  `public/sw.js` is network-first (`no-store`) for the HTML shell,
  cache-first only for hashed `/_next/static/` assets, activates via
  skipWaiting/clients.claim, and registration checks for updates on
  entry/foreground/online. Demo data in localStorage is untouched.

### 2.4 Riders
- **Assign board** on top: ready-unassigned orders with one-tap rider
  chips. Roster: add/edit, active toggle (inactive cannot be assigned),
  today deliveries + COD held, active deliveries list, delete guard
  while delivering.

### 2.5 Wards & fees (ရပ်ကွက်)
- CRUD fee/minutes with live customer preview (fee + example ETA),
  **↑↓ reorder** (customer ward selector follows this order),
  delete guards (shop inside / last ward), shop+order counts per ward.

### 2.6 Settlement (ငွေရှင်း)
- Date prev/next/today + date input; per-shop and per-rider tables
  (food subtotal, delivery fees separate, COD, KBZPay, Wave);
  commission only when admin set % (unset = shown as မသတ်မှတ်ရသေး,
  never invented; 0% is a real setting).
- **Mark settled/paid** per shop and per rider per day (toggle,
  persisted), copy-as-text, CSV download.

### 2.7 Reports (အစီရင်ခံ)
- Range presets 7 / 30 days / this month / custom dates (placed date).
- Totals (placed, delivered, cancelled+rejected, food subtotal,
  delivery fees, COD, prepaid), by-status, by-ward, by-shop tables;
  CSV export of the same numbers.

### 2.8 Settings
- City name, accept timeout (1–120 min), commission % (blank = unset).
- Connection status card (demo labelled while Supabase unconfigured).
- **JSON backup export/import** (demo mode): full state file, validated
  before applying, confirm dialog with counts; import replaces state
  and runs migrations. Reset-to-demo with confirm.

### 2.9 Entities & fields this section adds (backend build list)
- ★ `shops.is_suspended boolean`, `shops.suspend_reason text null` —
  server must block order creation for suspended shops and expose the
  label/reason to customers/owner.
- ★ `settlement_marks (date, kind shop|rider, entity_id, paid_at,
  marked_by)` unique per (date, kind, entity_id); admin-only write.
- ★ `wards.sort_order int` (UI keeps array order today).
- Derived (no storage): dashboard aggregates, attention queue rules
  (failed / ready-unassigned / overdue / pending ≥5min or ≤2min to
  deadline), 7-day series, top shops, range reports — implement as
  queries/views; revenue = COD collected + prepaid totals of delivered.
- Server rules: admin cancel allowed from pending/accepted/preparing/
  ready/assigned/delivery_failed with mandatory reason, never
  picked_up/delivered/ended; bulk assign must re-check rider active +
  order assignable per row; shop delete forbidden when orders exist;
  ward delete forbidden while shops reference it or it is the last ward.

### 2.10 Honest limits of this section today
- On-device/demo only until backend exists; backup is a local JSON file.
- New Section-2 fields are not in `supabase/schema.sql`/row mappers yet
  (Supabase paused by user direction) — listed above for the backend.
- Not device-verified: headless 390×844 flow + unit tests only.

---


## Section 3 — Rider (ပို့ဆောင်သူ)

Built 2026-12-19. Outdoor/motorbike use: big type, huge primary
actions (56–64px), minimal taps, turmeric liquid-glass. Tabs:
**ပို့ရန် · ဝင်ငွေ · ကိုယ်ရေး**. Demo mode: rider picker labelled
on-device preview; connected mode: account rider locked to own work.

### 3.0 Rider home header
- Identity (name/phone/vehicle), **Online/Offline switch**: offline
  riders cannot be assigned (admin assign board / order assign / bulk
  assign only list online riders and label offline ones); going offline
  with active orders asks to confirm — current orders must still finish.
- Today summary: delivered, COD to hand in, delivery-fee total
  (ownership undecided — total only), on-time % (— when none delivered).
- **New-assignment alert banner** when assigned orders wait at shops;
  tap opens the first one.

### 3.1 Queue (ပို့ရန်)
- Grouped **သွားယူရန်** (accepted/preparing/ready/assigned) →
  **ပို့နေဆဲ** (picked_up) → **ဒီနေ့ ပြီးဆုံး** (delivered today),
  each sorted by promised ETA deadline; pickup list sub-grouped by
  customer ward (no fake GPS/distance).
- Cards: shop → ward, code/customer/item count, ETA clock + minutes
  left (overdue = red ring + minutes over), COD collect amount big
  or prepaid KBZPay/Wave note.

### 3.2 Order detail
- Step timeline: ဆိုင်မှာ ယူရန် → ပို့နေဆဲ → ပို့ပြီး.
- Shop pickup card: name/ward/address/landmark, **call shop** (if
  phone), **maps search link** (address text → Google Maps search;
  explicitly not GPS/tracking).
- **Items checklist**: tap each line to tick picked (persisted on the
  order); pickup with unticked items warns with count and asks confirm.
- Customer card: name/ward/address/landmark/note, big **call** button,
  **copy address** (real clipboard), maps search link.
- Payment big: COD collect amount or prepaid note; totals breakdown.
- **Change calculator**: customer-given input + 5k/10k/20k/50k chips →
  change due or shortfall, also inside the delivered sheet.
- **Contact log**: quick notes (ဖုန်းမကိုင် / ရောက်ပြီ) + free note,
  timestamped, persisted on the order.
- Actions: picked up (assigned only), delivered sheet (COD collected
  prefilled with total, note required when different; prepaid = 0),
  cannot-deliver with preset/custom reason → admin attention.

### 3.3 Earnings (ဝင်ငွေ)
- Today and last-7-days cards: deliveries, on-time %, COD to hand in,
  delivery-fee total (labelled not-yet-owned).
- **COD handed-in state** for today from admin settlement marks.
- 7-day delivery-fee bar chart, **copy daily summary** text,
  7-day history list with on-time/late per order (tap → detail).

### 3.4 Profile (ကိုယ်ရေး)
- Edit own name/phone (Myanmar phone validated/normalised)/vehicle;
  live orders' rider name/phone snapshots stay in sync.
- Online/Offline toggle (same switch as header); admin-rested state
  explained. Demo mode: change rider; connected: locked.

### 3.5 Entities & fields this section adds (backend build list)
- ★ `riders.is_online boolean default true` — server must reject
  assignment when `is_active=false OR is_online=false`; admin lists
  must show online/offline/resting distinctly.
- ★ `orders.picked_item_keys text[]` (checklist line keys
  `index:item_id:option`) — rider-writable only on own assigned order.
- ★ `orders.rider_notes jsonb[] {at, text}` or a child table
  `order_rider_notes(order_id, rider_id, at, text)`; rider appends
  only on own orders; admin/owner read.
- Derived: queue groups + ETA sort, today/7-day stats, on-time %
  (delivered_at ≤ eta_deadline), earnings-by-day, change calculation,
  COD handed-in = settlement_marks(date,'rider',rider_id) exists.
- Server rules: pickup only from assigned by the assigned rider;
  deliver only from picked_up; COD collected ≠ total requires note;
  fail requires reason; rider profile edits own row only.

### 3.6 Honest limits of this section today
- On-device/demo only; no push notification for new assignments
  (in-app banner/badge, app must be open), no GPS/live tracking —
  maps buttons are address-search links only.
- New Section-3 fields are not in `supabase/schema.sql`/row mappers
  yet (Supabase paused by user direction) — listed above for backend.
- Not device-verified: headless 390×844 flow + unit tests only.

---

## Section 4 — Customer (ဝယ်သူ) — final check

Layout/placement was already user-approved; this section polished and
completed functions only. No fake promo/discount/rating/calories.

### 4.1 Home (ဆိုင်များ)
- Ward selector chips (fee + minutes banner for the selected ward;
  fee is by **customer ward**), search across shops **and menu items**
  (item results list with shop + price + sold-out/closed state, tap →
  shop), category circles, "ဒီရပ်ကွက်က ဆိုင်များသာ" toggle.
- **Sort chips (real fields only):** ဖွင့်ထားတာ အရင် (default) /
  အမြန်ဆုံး ရောက်မည် (prep + ward delivery minutes) / အနည်းဆုံး
  မှာရတာ နည်းတာ (min-order ascending). Open shops always above closed.
- **♥ favourite toggle** on every shop card (persisted), "♥ အကြိုက်ဆုံးသာ"
  filter; **recently-ordered shops** shortcut row from real order
  history (cancelled/rejected skipped).
- Shop card: **full-card cover photo** when the shop uploaded one
  (name/category·ward overlaid on a bottom gradient, open badge +
  ♥ on the photo, description/ETA below); without a photo, the
  compact gradient-initial row. State pill
  (ဖွင့်ထားသည် / ပိတ်ထားသည် / ယာယီရပ်ထားသည် / ဖွင့်ချိန် HH:MM–HH:MM /
  ဒီနေ့ ပိတ်ရက်), ETA chip, delivery fee, min-order.
- **Cart bar (non-blocking):** compact floating pill (max 340px, not
  full-width), shows item count + total + min-order remaining; page
  gets extra bottom scroll padding while it is visible so the last
  card always scrolls fully clear and stays tappable.

### 4.2 Shop detail
- Cover banner (full-width photo with name overlay) when uploaded,
  then header card: name, category·ward, state pill, ♥ favourite,
  description, address/landmark, hours, ETA breakdown, fee, min-order,
  big **call shop** button when a phone exists.
- **Menu search** within the shop + **sticky category chip nav**
  (tap scrolls to the category section).
- Item rows: photo/art, name, ★ လူကြိုက်များ, description, price,
  sold-out/closed state, quick add / stepper. Tapping the item opens
  the **item detail sheet**: photo, description, options with price
  deltas, **per-item note**, quantity, total-priced add button;
  blocked state explained instead of a dead button.
- One-shop cart rule: adding from another shop asks to clear first.

### 4.3 Cart (ခြင်း)
- Lines with option + per-item note shown; quantity stepper, remove,
  **edit sheet** (change option/note; duplicates merge), clear-cart
  confirm, sold-out line warning.
- Totals card: subtotal, ward delivery fee, total, ETA; closed-shop
  alert; **min-order progress bar** + remaining amount; checkout
  button disabled with the reason visible above it.
- Empty state with browse CTA.

### 4.4 Checkout
- Order summary (items incl. notes, fee, total, ETA breakdown).
- **Saved-address picker** (label chips + "လိပ်စာ အသစ်"); selecting one
  fills ward/address/landmark and updates fee/total. Name/phone
  prefilled from the customer profile; default address prefilled.
- Ward chips (fee shown, totals update live), address/landmark/note,
  **"ဒီလိပ်စာ သိမ်းထားမယ်"** toggle + label for new addresses.
- Payment: COD / KBZPay / Wave — manual confirmation only, honest
  note that in-app transfer is not possible yet (no gateway).
- **Review card** before submit (name/phone/address/ward/payment/
  total/ETA), Burmese validation errors, **duplicate-submit guard**
  (button disables while submitting), accept-timeout explanation.
- On success the profile (name/phone) and optionally the address are
  saved for next time.

### 4.5 Orders (Order)
- Grouped **ဆောင်ရွက်ဆဲ → ပို့ဆောင်ပြီး (5 + more) → ပယ်ပြီး/ငြင်းပြီး**.
- Most recent active order is prominent: status + **live ETA countdown**
  banner (minutes left, or minutes overdue in red), expanded timeline.
- Timeline all states with timestamps, rider name + tappable phone,
  delivered on-time/late vs promised ETA, reject/cancel/fail reasons.
- Actions: big **call rider** when assigned, cancel (pending only,
  confirm), **copy order summary** (real clipboard), **reorder**
  (respects sold-out/closed/one-shop/min-order via cart rules, skipped
  items reported by name). Empty state with CTA.

### 4.6 Customer profile (ကိုယ်ရေး — header button, no extra tab)
- Honest demo/connected note (data on this device).
- Name/phone edit (Myanmar phone validated/normalised), default
  address shown, **address book** (add/edit/delete/set-default, ward +
  fee per address), ♥ favourite shops (tap → shop, ♥ to remove),
  recently-ordered shortcuts, orders shortcut.

### 4.7 Notifications & overlays (app-wide rule)
- **Toasts never block:** single small pill below the header,
  `pointer-events: none`, auto-dismiss ~2.6s, replaced (never stacked)
  by the next toast. Taps pass through to cards beneath.
- Floating bars (cart bar, bottom nav) are compact pills and the page
  always carries enough bottom scroll padding for the last card to
  clear them. Banners/alerts are in-flow.
- **Sheets/forms (all sections):** rendered through a portal to
  `<body>` at z-80 — above bottom nav, cart bar and header (previously
  the animated page container's stacking context trapped sheets under
  the nav, which floated over form fields). Bottom-anchored on phone
  (centred ≥sm), max-height 92dvh with internal scroll, safe-area
  padding, backdrop tap / × / Escape closes, body scroll locked while
  open, dim+light blur backdrop with no tap leak to cards beneath.

### 4.8 Entities & fields this section adds (backend build list)
- ★ `customer_profiles(user_id, name, phone)` — or columns on
  `profiles`; customer reads/writes own row only.
- ★ `customer_addresses(id, user_id, label, ward_id, address,
  landmark, is_default)` — exactly one default per user (partial
  unique index); ward must exist; fee/minutes always derived from the
  ward row at order time, never stored on the address.
- ★ `customer_favourite_shops(user_id, shop_id, created_at)` PK
  (user_id, shop_id); own rows only.
- ★ `order_items.note text` (per-item note snapshot) and cart lines
  carry `note` client-side; lines differing only by note are separate.
- Derived: shop sort modes, item search, recently-ordered shops,
  min-order progress, ETA countdown, customer order groups.
- Server rules: order creation re-validates shop open (manual toggle +
  hours + closed days + suspension), item availability, option
  validity, min-order, ward fee, phone format — never trust client
  totals; snapshot item name/option/note/unit price; one shop per
  order; duplicate-submit protection (idempotency key per checkout).

### 4.9 Honest limits of this section today
- On-device/demo only: favourites/addresses/profile live in
  `localStorage`; orders do not reach another phone until the backend
  is connected. No push notifications, no payment gateway, no GPS.
- Not device-verified: headless 390×844 journey + unit tests only.

---

## Backend build summary (for ChatGPT)

**Entities:** `profiles` (role customer/shop_owner/rider/admin),
`wards` (fee, minutes, sort_order), `shops` (owner, ward, category,
description, phone, address, landmark, cover, is_open, open/close
time, closed_days, prep_minutes, min_order, is_suspended +
suspend_reason, menu_categories), `menu_items` (shop, name, price,
category, description, photo, is_available, options + option_prices,
is_popular), `riders` (name, phone, vehicle, is_active, is_online,
user_id), `orders` (code, shop, customer snapshot, ward snapshot,
address/landmark/note, payment_method, subtotal, delivery_fee, total,
eta/accept deadlines, status, history, rider snapshot + timestamps,
prep_extra_minutes, cod_collected + cod_note, fail/cancel reasons,
picked_item_keys, rider_notes), `order_items` (snapshots incl. note),
`settings` (city, accept_timeout, commission_percent nullable),
`settlement_marks` (date × shop/rider, paid_at),
`customer_addresses`, `customer_favourite_shops`.

**Order status flow:** pending → accepted → preparing → ready →
assigned → picked_up → delivered; side exits rejected (pending),
cancelled (pending by customer; admin with reason; auto-cancel on
accept timeout — server job), delivery_failed (rider, reason) →
reassign (assigned) or admin cancel. Early rider assignment while
accepted/preparing is allowed; ready then goes straight to assigned.
Every transition is role-checked server-side (customer own pending
cancel; owner own shop accept/reject/preparing/ready; admin assign/
reassign/unassign/cancel/suspend/settle; rider own assigned pickup/
deliver/fail) and appended to history with timestamp + reason.

**Money rules:** integer MMK; total = item subtotal (option deltas
included) + customer-ward delivery fee; ETA = shop prep (+ owner
prep-extra on accept) + ward delivery minutes; COD collected ≠ total
requires a note; KBZPay/Wave are manual-confirmation records only.
Commission is calculated **only** when admin sets a percent, on item
subtotal; delivery fees are always reported separately.

**Open business questions (owner must decide — do not invent):**
1. Commission rate/model (currently unset; UI shows မသတ်မှတ်ရသေး).
2. Who keeps the delivery fee (platform / rider / split).
3. Real ward list with fees/minutes, real shops/menus, rider roster.
4. Payment beyond COD + manual KBZPay/Wave (gateway? QR?).
5. Notifications (push / Telegram bot) and account auth method.
6. Backend hosting choice (Supabase layer exists in-repo, paused;
   schema/RLS in `supabase/schema.sql`, setup in
   `docs/SUPABASE_SETUP.md` — Sections 1–4 ★ fields must be added).

