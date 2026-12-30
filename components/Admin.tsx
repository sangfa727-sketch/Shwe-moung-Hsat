"use client";
import React, { useMemo, useRef, useState } from "react";
import type { AppState, Shop, ShopCategory, Ward } from "@/lib/types";
import { clampCategoryPhotoOffset } from "@/lib/category-photo-crop";
import { deleteWard, formatMMK, shopOpenState, uid, upsertShop, upsertWard } from "@/lib/logic";
import {
  adminDashboard, adminSalesByDay, deleteShop, exportStateJson, moveWard,
  parseImportedState, reportCsv, reportForRange, setShopSuspended, shopStats, topShops,
} from "@/lib/admin-logic";
import { dayLabel } from "@/lib/rider-logic";
import {
  adminCreatedShop, approvalStatusOf, approveShop, isShopApproved,
  pendingApplications, rejectShop,
} from "@/lib/shop-registration";
import { migrateState, resetState } from "@/lib/store";
import type { Profile } from "@/lib/supabase";
import { AdminOrders, formatClock, useNow } from "./Orders";
import { AdminRiders, Settlement } from "./Rider";
import { ShopForm } from "./Owner";
import { ConnectionCard } from "./Auth";
import { CategoryIcon, Chip, ConfirmDialog, EmptyState, Field, PrimaryBtn, Sheet, artClass, inputCls } from "./ui";
import {
  CATEGORY_COLOR_OPTIONS, CATEGORY_ICON_OPTIONS, addShopCategory, categoryColor,
  categoryDeleteFallback, deleteShopCategory, ensureShopCategories,
  itemCountForCategory, shopCountForCategory, updateShopCategory,
  type CategoryDraft, type CategoryIconKey,
} from "@/lib/shop-categories";

type SetState = React.Dispatch<React.SetStateAction<AppState | null>>;
type AdminTab = "dashboard" | "orders" | "shops" | "categories" | "riders" | "wards" | "settlement" | "reports" | "settings";

const TABS: [AdminTab, string][] = [
  ["dashboard", "ပင်မ"],
  ["orders", "Order"],
  ["shops", "ဆိုင်များ"],
  ["categories", "အမျိုးအစား"],
  ["riders", "Rider"],
  ["wards", "ရပ်ကွက်"],
  ["settlement", "ငွေရှင်း"],
  ["reports", "အစီရင်ခံ"],
  ["settings", "Setting"],
];

export function Admin({ state, setState, showToast, connected, profile, onSignOut }: {
  state: AppState; setState: SetState; showToast: (m: string) => void;
  connected?: boolean; profile?: Profile | null; onSignOut?: () => void;
}) {
  const [tab, setTab] = useState<AdminTab>("dashboard");
  const now = useNow();
  const dash = useMemo(() => adminDashboard(state.orders, now), [state.orders, now]);
  const pendingCount = pendingApplications(state.shops).length;

  return (
    <div className="rise space-y-3">
      <div className="no-scrollbar -mx-3.5 flex gap-1 overflow-x-auto rounded-full bg-teal p-1 px-1 shadow-[0_14px_28px_-18px_rgba(7,46,44,0.8)]"
        role="tablist" aria-label="စီမံခန့်ခွဲမှု ရွေးရန်" style={{ marginLeft: 0, marginRight: 0 }}>
        {TABS.map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={tab === value} data-testid={`admin-tab-${value}`}
            onClick={() => setTab(value)}
            className={`min-h-[46px] shrink-0 rounded-full px-3.5 text-sm font-extrabold transition active:scale-[0.98] ${tab === value ? "primary-grad text-primary-ink shadow-primary" : "text-white/60"}`}>
            {label}{value === "orders" && dash.attention.length > 0 ? ` (${dash.attention.length})` : ""}{value === "shops" && pendingCount > 0 ? ` (${pendingCount})` : ""}
          </button>
        ))}
      </div>

      {tab === "dashboard" && <Dashboard state={state} now={now} go={setTab} />}
      {tab === "orders" && <AdminOrders state={state} setState={setState} showToast={showToast} />}
      {tab === "shops" && <AdminShops state={state} setState={setState} showToast={showToast} now={now} />}
      {tab === "categories" && <AdminCategories state={state} setState={setState} showToast={showToast} />}
      {tab === "riders" && <AdminRiders state={state} setState={setState} showToast={showToast} />}
      {tab === "wards" && <AdminWards state={state} setState={setState} showToast={showToast} />}
      {tab === "settlement" && <Settlement state={state} setState={setState} showToast={showToast} />}
      {tab === "reports" && <Reports state={state} showToast={showToast} />}
      {tab === "settings" && (
        <AdminSettings state={state} setState={setState} showToast={showToast}
          connected={connected} profile={profile} onSignOut={onSignOut} />
      )}
    </div>
  );
}

/* ------------------------------ Dashboard ------------------------------ */

function Dashboard({ state, now, go }: { state: AppState; now: number; go: (t: AdminTab) => void }) {
  const dash = useMemo(() => adminDashboard(state.orders, now), [state.orders, now]);
  const days = useMemo(() => adminSalesByDay(state.orders, 7, now), [state.orders, now]);
  const tops = useMemo(() => topShops(state.orders, 7, 5, now), [state.orders, now]);
  const maxOrders = Math.max(1, ...days.map((d) => d.orders));

  const stat = (label: string, value: string, testId: string, alert = false) => (
    <div className="rounded-[12px] bg-white/60 px-1 py-2.5" key={label}>
      <p className={`text-[15px] font-extrabold leading-tight ${alert ? "text-danger" : ""}`} data-testid={testId}>{value}</p>
      <p className="text-[11px] font-semibold leading-normal text-ink/55">{label}</p>
    </div>
  );

  return (
    <div className="space-y-3">
      <section className="card-premium rounded-[16px] p-3.5" aria-label="ဒီနေ့ အကျဉ်း" data-testid="admin-dashboard">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-[16px] font-extrabold tracking-tight">ဒီနေ့ · {state.cityName}</h2>
          <span className="text-[13px] font-semibold text-ink/55">{dayLabel(now)}</span>
        </div>
        <div className="mt-2.5 grid grid-cols-4 gap-2 text-center">
          {stat("Order", `${dash.ordersToday} ခု`, "dash-orders")}
          {stat("ပို့ပြီး", `${dash.deliveredToday} ခု`, "dash-delivered")}
          {stat("လက်ခံရန် စောင့်", `${dash.pending} ခု`, "dash-pending", dash.pending > 0)}
          {stat("ပယ်/ငြင်း", `${dash.cancelledToday} ခု`, "dash-cancelled")}
        </div>
        <div className="mt-2 grid grid-cols-3 gap-2 text-center">
          {stat("ဝင်ငွေ စုစု", formatMMK(dash.revenueToday), "dash-revenue")}
          {stat("COD ကောက်ထား", formatMMK(dash.codToday), "dash-cod")}
          {stat("KBZPay/Wave", formatMMK(dash.prepaidToday), "dash-prepaid")}
        </div>
      </section>

      {pendingApplications(state.shops).length > 0 && (
        <button type="button" data-testid="dash-pending-applications" onClick={() => go("shops")}
          className="flex min-h-[52px] w-full items-center justify-between gap-3 rounded-[16px] bg-primary-soft px-3.5 py-2.5 text-left ring-1 ring-primary/35 active:scale-[0.99]">
          <span className="text-sm font-extrabold text-teal">
            ဆိုင်ဖွင့်ရန် လျှောက်ထားမှု {pendingApplications(state.shops).length} ခု အတည်ပြုရန် စောင့်နေပါတယ်
          </span>
          <span className="shrink-0 text-sm font-bold text-teal">စစ်ရန် ›</span>
        </button>
      )}

      <section className="card-premium rounded-[16px] p-3.5" aria-label="ဆုံးဖြတ်ပေးရန်" data-testid="admin-attention">
        <h3 className="font-extrabold">ဆုံးဖြတ်ပေးရန် ({dash.attention.length})</h3>
        {dash.attention.length === 0 ? (
          <p className="mt-1.5 text-sm font-semibold text-success">✓ အခုအချိန်မှာ ဆုံးဖြတ်ပေးရမယ့် order မရှိပါ</p>
        ) : (
          <div className="mt-2 space-y-1.5">
            {dash.attention.slice(0, 6).map(({ order, label }) => (
              <button key={order.id} type="button" data-testid={`attention-${order.id}`} onClick={() => go("orders")}
                className="flex min-h-[48px] w-full items-center justify-between gap-3 rounded-[12px] bg-danger-soft px-3 py-2 text-left ring-1 ring-danger/20 active:scale-[0.99]">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-extrabold">{order.code} · {order.shopName}</span>
                  <span className="block text-[13px] font-semibold text-danger">{label}</span>
                </span>
                <span className="shrink-0 text-sm font-bold text-ink/55">{formatClock(order.etaDeadline)} ›</span>
              </button>
            ))}
            {dash.attention.length > 6 && (
              <button type="button" onClick={() => go("orders")}
                className="min-h-[44px] w-full rounded-full font-bold text-teal active:scale-[0.98]">
                နောက်ထပ် {dash.attention.length - 6} ခု ကြည့်ရန် ›
              </button>
            )}
          </div>
        )}
      </section>

      <section className="card-premium rounded-[16px] p-3.5" aria-label="၇ ရက် အကျဉ်း">
        <h3 className="font-extrabold">နောက်ဆုံး ၇ ရက်</h3>
        <div className="mt-3 flex items-end gap-2" data-testid="dash-chart">
          {days.map((d) => (
            <div key={d.dayTs} className="flex flex-1 flex-col items-center gap-1">
              <span className="text-[11px] font-extrabold">{d.orders}</span>
              <div className="flex h-20 w-full items-end rounded-[8px] bg-white/50">
                <div className="primary-grad w-full rounded-[8px] transition-all"
                  style={{ height: `${Math.max(6, (d.orders / maxOrders) * 100)}%` }} />
              </div>
              <span className="text-[11px] font-semibold text-ink/55">{d.label}</span>
            </div>
          ))}
        </div>
        <p className="mt-2 text-[13px] font-semibold text-ink/60">
          ၇ ရက် ဝင်ငွေ <b className="text-danger">{formatMMK(days.reduce((a, d) => a + d.revenue, 0))}</b>
          {" "}· ပို့ပြီး {days.reduce((a, d) => a + d.delivered, 0)} ခု
        </p>
      </section>

      <section className="card-premium rounded-[16px] p-3.5" aria-label="ရောင်းအားအကောင်းဆုံး ဆိုင်များ">
        <h3 className="font-extrabold">ရောင်းအားအကောင်းဆုံး ဆိုင်များ (၇ ရက်)</h3>
        {tops.length === 0 ? (
          <p className="mt-1.5 text-sm text-ink/60">ပို့ဆောင်ပြီး order မရှိသေးပါ။</p>
        ) : (
          <ol className="mt-2 space-y-1.5">
            {tops.map((t, i) => (
              <li key={t.shopId} className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate font-semibold">{i + 1}. {t.shopName} <span className="text-ink/50">· {t.orders} ခု</span></span>
                <b className="shrink-0 text-danger">{formatMMK(t.sales)}</b>
              </li>
            ))}
          </ol>
        )}
      </section>

      <div className="grid grid-cols-3 gap-2" aria-label="အမြန် သွားရန်">
        {([
          ["orders", "Order စီမံ"], ["shops", "ဆိုင်များ"], ["riders", "Rider"],
          ["wards", "ရပ်ကွက်/ပို့ခ"], ["settlement", "ငွေရှင်း"], ["reports", "အစီရင်ခံ"],
        ] as [AdminTab, string][]).map(([t, label]) => (
          <button key={t} type="button" data-testid={`dash-quick-${t}`} onClick={() => go(t)}
            className="card-premium min-h-[52px] rounded-[14px] px-2 text-sm font-extrabold text-teal active:scale-[0.98]">
            {label} ›
          </button>
        ))}
      </div>
    </div>
  );
}

/* -------------------------------- Shops -------------------------------- */

function AdminShops({ state, setState, showToast, now }: {
  state: AppState; setState: SetState; showToast: (m: string) => void; now: number;
}) {
  const [editing, setEditing] = useState<Shop | "new" | null>(null);
  const [menuShop, setMenuShop] = useState<Shop | null>(null);
  const [suspendShop, setSuspendShop] = useState<Shop | null>(null);
  const [suspendReason, setSuspendReason] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Shop | null>(null);
  const [rejectTarget, setRejectTarget] = useState<Shop | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [query, setQuery] = useState("");
  const applications = pendingApplications(state.shops);

  const shops = state.shops.filter((s) => s.name.toLowerCase().includes(query.trim().toLowerCase()));

  function saveShop(shop: Shop, msg: string) {
    setState((st) => (st ? { ...st, shops: upsertShop(st.shops, shop) } : st));
    showToast(msg);
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-extrabold">ဆိုင်များ ({state.shops.length})</h3>
        <button type="button" data-testid="admin-add-shop" onClick={() => setEditing("new")}
          className="primary-grad min-h-[44px] rounded-full px-5 font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.97]">
          + ဆိုင် ထည့်ရန်
        </button>
      </div>
      <input data-testid="admin-shop-search" value={query} onChange={(e) => setQuery(e.target.value)}
        placeholder="ဆိုင်နာမည် ရှာရန်" className={inputCls} type="search" aria-label="ဆိုင် ရှာရန်" />

      {applications.length > 0 && (
        <section className="space-y-2" aria-label="ဆိုင်ဖွင့်ရန် လျှောက်ထားမှုများ" data-testid="admin-applications">
          <h4 className="font-extrabold">လျှောက်ထားမှုများ — အတည်ပြုရန် စောင့်ဆိုင်းဆဲ ({applications.length})</h4>
          {applications.map((shop) => {
            const ward = state.wards.find((w) => w.id === shop.wardId);
            return (
              <article key={shop.id} className="card-premium rounded-[16px] p-3 ring-1 ring-primary/35" data-testid={`admin-application-${shop.id}`}>
                <h5 className="font-extrabold leading-normal">{shop.name}</h5>
                <p className="mt-0.5 text-[13px] font-semibold leading-relaxed text-ink/60">
                  {shop.category} · {ward?.name ?? "—"}
                  {shop.ownerName ? ` · ဆိုင်ရှင် ${shop.ownerName}` : ""}
                  {shop.phone ? ` · ${shop.phone}` : ""}
                </p>
                {(shop.address || shop.description) && (
                  <p className="mt-0.5 text-[13px] leading-relaxed text-ink/60">
                    {[shop.address, shop.landmark ? `(${shop.landmark})` : "", shop.description].filter(Boolean).join(" · ")}
                  </p>
                )}
                <p className="mt-0.5 text-[12px] font-semibold text-ink/45">
                  Menu {state.items.filter((i) => i.shopId === shop.id).length} မျိုး · အတည်ပြုပြီးမှ customer တွေဆီ ပေါ်ပါမယ်
                </p>
                <div className="mt-2.5 flex gap-1.5">
                  <button type="button" data-testid={`admin-approve-${shop.id}`}
                    onClick={() => saveShop(approveShop(shop), `${shop.name} အတည်ပြုပြီးပါပြီ — customer တွေဆီ ပေါ်ပါပြီ`)}
                    className="primary-grad min-h-[48px] flex-1 rounded-full px-3 text-sm font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]">
                    အတည်ပြုရန်
                  </button>
                  <button type="button" data-testid={`admin-reject-${shop.id}`}
                    onClick={() => { setRejectReason(""); setRejectTarget(shop); }}
                    className="min-h-[48px] flex-1 rounded-full bg-danger-soft px-3 text-sm font-extrabold text-danger ring-1 ring-danger/20 active:scale-[0.98]">
                    ပယ်ချရန်
                  </button>
                  <button type="button" data-testid={`admin-application-menu-${shop.id}`} onClick={() => setMenuShop(shop)}
                    className="min-h-[48px] rounded-full bg-teal-soft px-3 text-sm font-extrabold text-teal ring-1 ring-primary/30 active:scale-[0.98]">
                    Menu
                  </button>
                </div>
              </article>
            );
          })}
        </section>
      )}
      {shops.length === 0 && <EmptyState title="ဆိုင် မတွေ့ပါ" body="ရှာထားတဲ့ နာမည်နဲ့ ကိုက်ညီတဲ့ ဆိုင် မရှိပါ။" />}

      {shops.map((shop) => {
        const stats = shopStats(state, shop.id, now);
        const open = shopOpenState(shop, now);
        const ward = state.wards.find((w) => w.id === shop.wardId);
        return (
          <article key={shop.id} className="card-premium rounded-[16px] p-3" data-testid={`admin-shop-${shop.id}`}>
            <div className="flex items-start gap-3">
              {shop.coverPhotoDataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={shop.coverPhotoDataUrl} alt="" className="h-12 w-12 shrink-0 rounded-[12px] object-cover shadow-sm ring-1 ring-primary/25" />
              ) : (
                <span className={`art ${artClass(shop.category)} ${open.open ? "" : "art-dim"} flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] shadow-sm`} aria-hidden>
                  <span className="text-base font-extrabold text-white drop-shadow">{shop.name.slice(0, 1)}</span>
                </span>
              )}
              <div className="min-w-0 flex-1">
                <h4 className="truncate font-extrabold leading-normal">
                  {shop.name}
                  {shop.isDemo && <span className="ml-2 rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-bold text-primary ring-1 ring-primary/30">နမူနာ</span>}
                </h4>
                <p className="text-[13px] font-semibold text-ink/55">
                  {shop.category} · {ward?.name ?? "—"}{shop.phone ? ` · ${shop.phone}` : ""}
                </p>
                <p className={`mt-0.5 text-[13px] font-extrabold ${shop.isSuspended || approvalStatusOf(shop) === "rejected" ? "text-danger" : approvalStatusOf(shop) === "pending" ? "text-teal" : open.open ? "text-success" : "text-ink/50"}`}
                  data-testid={`admin-shop-state-${shop.id}`}>
                  {approvalStatusOf(shop) === "pending"
                    ? "◐ လျှောက်ထားမှု စောင့်ဆိုင်းဆဲ — customer ဆီ မပေါ်သေးပါ"
                    : approvalStatusOf(shop) === "rejected"
                      ? `✕ ပယ်ချထားသည်${shop.rejectionReason ? ` — ${shop.rejectionReason}` : ""}`
                      : shop.isSuspended
                        ? `⦸ ယာယီရပ်ထားသည်${shop.suspendReason ? ` — ${shop.suspendReason}` : ""}`
                        : open.open ? "● ဖွင့်ထားသည်" : "ပိတ်ထားသည်"}
                </p>
                {shop.ownerName && (
                  <p className="text-[12px] font-semibold text-ink/45">ဆိုင်ရှင် {shop.ownerName}</p>
                )}
              </div>
            </div>
            <div className="mt-2.5 grid grid-cols-4 gap-2 text-center">
              {[
                ["ဒီနေ့ order", `${stats.ordersToday}`],
                ["စောင့်နေ", `${stats.pending}`],
                ["ဒီနေ့ အရောင်း", formatMMK(stats.salesToday)],
                ["Menu", `${stats.menuCount}${stats.soldOutCount ? ` (ကုန် ${stats.soldOutCount})` : ""}`],
              ].map(([label, value]) => (
                <div key={label} className="rounded-[12px] bg-white/60 px-1 py-2">
                  <p className="truncate text-[13px] font-extrabold leading-tight">{value}</p>
                  <p className="text-[11px] font-semibold text-ink/55">{label}</p>
                </div>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <button type="button" data-testid={`admin-shop-menu-${shop.id}`} onClick={() => setMenuShop(shop)}
                className="min-h-[44px] flex-1 rounded-full bg-teal-soft px-3 text-sm font-extrabold text-teal ring-1 ring-primary/30 active:scale-[0.98]">Menu ကြည့်ရန်</button>
              <button type="button" data-testid={`admin-shop-edit-${shop.id}`} onClick={() => setEditing(shop)}
                className="min-h-[44px] flex-1 rounded-full bg-white px-3 text-sm font-extrabold text-teal ring-1 ring-primary/35 active:scale-[0.98]">ပြင်ရန်</button>
              {approvalStatusOf(shop) === "rejected" ? (
                <button type="button" data-testid={`admin-shop-approve-${shop.id}`}
                  onClick={() => saveShop(approveShop(shop), `${shop.name} အတည်ပြုပြီးပါပြီ — customer တွေဆီ ပေါ်ပါပြီ`)}
                  className="primary-grad min-h-[44px] flex-1 rounded-full px-3 text-sm font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]">အတည်ပြုရန်</button>
              ) : !isShopApproved(shop) ? null : shop.isSuspended ? (
                <button type="button" data-testid={`admin-shop-unsuspend-${shop.id}`}
                  onClick={() => saveShop(setShopSuspended(shop, false), `${shop.name} ပြန်ဖွင့်ခွင့်ပြုပြီးပါပြီ`)}
                  className="primary-grad min-h-[44px] flex-1 rounded-full px-3 text-sm font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]">ပြန်ဖွင့်ရန်</button>
              ) : (
                <button type="button" data-testid={`admin-shop-suspend-${shop.id}`}
                  onClick={() => { setSuspendReason(""); setSuspendShop(shop); }}
                  className="min-h-[44px] flex-1 rounded-full bg-danger-soft px-3 text-sm font-extrabold text-danger ring-1 ring-danger/20 active:scale-[0.98]">ယာယီရပ်ရန်</button>
              )}
              <button type="button" data-testid={`admin-shop-delete-${shop.id}`}
                onClick={() => {
                  const r = deleteShop(state, shop.id);
                  if (!r.ok) { showToast("Order မှတ်တမ်း ရှိနေလို့ ဖျက်လို့မရပါ — ယာယီရပ်ထားလိုက်ပါ"); return; }
                  setDeleteTarget(shop);
                }}
                className="min-h-[44px] rounded-full px-3 text-sm font-semibold text-ink/45 active:scale-[0.98]">ဖျက်ရန်</button>
            </div>
          </article>
        );
      })}

      {editing && (
        <Sheet title={editing === "new" ? "ဆိုင်အသစ် ထည့်ရန်" : "ဆိုင် ပြင်ရန်"} onClose={() => setEditing(null)}>
          <ShopForm state={state} initial={editing === "new" ? null : editing}
            submitLabel={editing === "new" ? "ဆိုင်အသစ် ထည့်ရန်" : "သိမ်းရန်"}
            onSubmit={(s) => {
              saveShop(
                editing === "new" ? adminCreatedShop(s) : s,
                editing === "new" ? "ဆိုင်အသစ် ထည့်ပြီးပါပြီ — customer တွေဆီ တန်းပေါ်ပါမယ်" : "ဆိုင် ပြင်ပြီးပါပြီ ✓",
              );
              setEditing(null);
            }} />
        </Sheet>
      )}

      {menuShop && (
        <Sheet title={`${menuShop.name} · Menu`} onClose={() => setMenuShop(null)}>
          <div className="space-y-1.5" data-testid="admin-shop-menu-list">
            {state.items.filter((i) => i.shopId === menuShop.id).length === 0 && (
              <p className="text-sm text-ink/60">Menu ပစ္စည်း မရှိသေးပါ။ ဆိုင်ရှင်က Menu tab မှာ ထည့်ရပါမယ်။</p>
            )}
            {state.items.filter((i) => i.shopId === menuShop.id).map((item) => (
              <div key={item.id} className="flex items-baseline justify-between gap-3 rounded-[12px] bg-white/70 px-3 py-2.5 ring-1 ring-primary/15">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-extrabold">{item.name}</span>
                  <span className="block text-[13px] font-semibold text-ink/55">
                    {item.category}{item.isPopular ? " · ★ လူကြိုက်များ" : ""}{item.isAvailable ? "" : " · ကုန်နေသည်"}
                  </span>
                </span>
                <b className="shrink-0 text-sm text-danger">{formatMMK(item.price)}</b>
              </div>
            ))}
            <p className="pt-1 text-[13px] text-ink/55">ကြည့်ရန်သာ — ပြင်ချင်ရင် ဆိုင်ရှင် Menu tab မှာ ပြင်ပါ။</p>
          </div>
        </Sheet>
      )}

      {suspendShop && (
        <Sheet title={`${suspendShop.name} ယာယီရပ်ရန်`} onClose={() => setSuspendShop(null)}>
          <div className="space-y-3">
            <p className="text-sm leading-relaxed text-ink/70">
              ရပ်ထားစဉ် customer တွေ ဒီဆိုင်က မှာလို့မရပါ။ ဆိုင်စာရင်းမှာ
              “ယာယီရပ်ထားသည်” လို့ ပြပါမယ်။ ဆောင်ရွက်ဆဲ order တွေတော့ ဆက်သွားပါမယ်။
            </p>
            <Field label="အကြောင်းရင်း (မထည့်လည်းရ)">
              <input data-testid="suspend-reason" value={suspendReason} onChange={(e) => setSuspendReason(e.target.value)}
                className={inputCls} placeholder="ဥပမာ — စစ်ဆေးနေသည်" />
            </Field>
            <button type="button" data-testid="suspend-confirm"
              onClick={() => {
                saveShop(setShopSuspended(suspendShop, true, suspendReason), `${suspendShop.name} ယာယီရပ်ထားပြီးပါပြီ`);
                setSuspendShop(null);
              }}
              className="min-h-[50px] w-full rounded-full bg-danger font-extrabold text-white shadow active:scale-[0.98]">
              ယာယီရပ်မယ်
            </button>
          </div>
        </Sheet>
      )}

      {rejectTarget && (
        <Sheet title={`${rejectTarget.name} ပယ်ချရန်`} onClose={() => setRejectTarget(null)}>
          <div className="space-y-3">
            <p className="text-sm leading-relaxed text-ink/70">
              ပယ်ချလိုက်ရင် ဆိုင် customer တွေဆီ မပေါ်ပါ။ အကြောင်းရင်းကို ဆိုင်ရှင် မြင်ရပြီး
              ပြင်ဆင်ပြီး ပြန်လျှောက်ထားလို့ရပါတယ်။
            </p>
            <Field label="ပယ်ချရသည့် အကြောင်းရင်း">
              <input data-testid="reject-reason" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)}
                className={inputCls} placeholder="ဥပမာ — လိပ်စာ/ဖုန်း မပြည့်စုံပါ" />
            </Field>
            <button type="button" data-testid="reject-confirm" disabled={!rejectReason.trim()}
              onClick={() => {
                const rejected = rejectShop(rejectTarget, rejectReason);
                if (!rejected) { showToast("ပယ်ချရသည့် အကြောင်းရင်း ထည့်ပေးပါ"); return; }
                saveShop(rejected, `${rejectTarget.name} ပယ်ချပြီးပါပြီ`);
                setRejectTarget(null);
              }}
              className="min-h-[50px] w-full rounded-full bg-danger font-extrabold text-white shadow active:scale-[0.98] disabled:opacity-40">
              ပယ်ချမယ်
            </button>
          </div>
        </Sheet>
      )}

      {deleteTarget && (
        <ConfirmDialog title="ဆိုင် ဖျက်မလား?"
          body={`${deleteTarget.name} နဲ့ သူ့ menu ပစ္စည်းတွေ ပျောက်သွားပါမယ်။ Order မှတ်တမ်း မရှိတဲ့ ဆိုင်မို့ ဖျက်လို့ရတာပါ။`}
          confirmLabel="ဖျက်မယ်" onCancel={() => setDeleteTarget(null)}
          onConfirm={() => {
            const r = deleteShop(state, deleteTarget.id);
            if (r.ok) {
              setState((st) => (st ? {
                ...st, shops: r.shops, items: r.items,
                cart: st.cart.shopId === deleteTarget.id ? { shopId: null, lines: [] } : st.cart,
              } : st));
              showToast(`${deleteTarget.name} ဖျက်ပြီးပါပြီ`);
            }
            setDeleteTarget(null);
          }} />
      )}
    </div>
  );
}

/* ----------------------------- Categories ----------------------------- */

/** Admin-managed shop categories: add / edit / delete with icon +
 *  colour. Customer category row and shop forms read this same list.
 *  Deleting moves its shops to the fallback category (never orphan). */

/** Load an uploaded category photo as a data URL (downscaled to max
 *  1024px) so the user can drag/zoom it inside the circle preview.
 *  On save the framing is baked into a 256px square photoDataUrl —
 *  same stored format as before, so existing data stays compatible
 *  and the customer circle shows exactly the chosen framing. */
async function categoryPhotoSource(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("bad image"));
      img.src = url;
    });
    const scale = Math.min(1, 1024 / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas unavailable");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.88);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Bake drag offset (fraction of circle) + zoom into the final square. */
async function bakeCategoryPhoto(src: string, zoom: number, ox: number, oy: number): Promise<string> {
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("bad image"));
    img.src = src;
  });
  const side = Math.min(img.width, img.height) / zoom;
  const cx = img.width / 2 - ox * side;
  const cy = img.height / 2 - oy * side;
  const sx = Math.min(Math.max(cx - side / 2, 0), img.width - side);
  const sy = Math.min(Math.max(cy - side / 2, 0), img.height - side);
  const canvas = document.createElement("canvas");
  canvas.width = 256; canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");
  ctx.drawImage(img, sx, sy, side, side, 0, 0, 256, 256);
  return canvas.toDataURL("image/jpeg", 0.82);
}

function AdminCategories({ state, setState, showToast }: {
  state: AppState; setState: SetState; showToast: (m: string) => void;
}) {
  const categories = ensureShopCategories(state.shopCategories, state.shops, state.items);
  const [editing, setEditing] = useState<ShopCategory | "new" | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ShopCategory | null>(null);
  const [categoryFormBusy, setCategoryFormBusy] = useState(false);
  const fallback = deleteTarget ? categoryDeleteFallback(categories, deleteTarget.id) : null;
  const deleteCount = deleteTarget ? shopCountForCategory(state.shops, deleteTarget.name) : 0;
  const deleteItemCount = deleteTarget ? itemCountForCategory(state.items, deleteTarget.name) : 0;

  function apply(
    next: { categories: ShopCategory[]; shops: Shop[]; items?: AppState["items"] },
    msg: string,
  ) {
    setState((st) => (st ? {
      ...st,
      shopCategories: next.categories,
      shops: next.shops,
      items: next.items ?? st.items,
    } : st));
    showToast(msg);
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-extrabold">အမျိုးအစားများ ({categories.length})</h3>
        <button type="button" data-testid="admin-add-category" onClick={() => setEditing("new")}
          className="primary-grad min-h-[44px] rounded-full px-5 font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.97]">
          + အမျိုးအစား ထည့်ရန်
        </button>
      </div>
      <p className="text-[13px] leading-relaxed text-ink/60">
        ဒီစာရင်းတစ်ခုတည်းကို Customer စက်ဝိုင်း၊ ဆိုင်အမျိုးအစားနဲ့
        ဆိုင်ရှင် menu အမျိုးအစားအားလုံး သုံးပါတယ်။ ဆိုင်ရှင် အသစ်ထည့်ရင်လည်း ဒီထဲ တန်းရောက်ပါတယ်။
      </p>

      {categories.map((cat) => {
        const col = categoryColor(cat.color);
        const count = shopCountForCategory(state.shops, cat.name);
        const itemCount = itemCountForCategory(state.items, cat.name);
        return (
          <article key={cat.id} className="card-premium flex items-center gap-3 rounded-[16px] p-3" data-testid={`admin-category-${cat.id}`}>
            <span className="cat-circle flex h-[52px] w-[52px] shrink-0 items-center justify-center overflow-hidden rounded-full"
              style={{ background: `linear-gradient(150deg, #ffffff 0%, ${col.bg} 55%, ${col.bg} 100%)` }} aria-hidden>
              <CategoryIcon category={cat.name} icon={cat.icon} photoDataUrl={cat.photoDataUrl} size={cat.photoDataUrl ? 52 : 36} />
            </span>
            <div className="min-w-0 flex-1">
              <h4 className="truncate font-extrabold leading-normal">{cat.name}</h4>
              <p className="text-[13px] font-semibold text-ink/55">ဆိုင် {count} ဆိုင် · menu {itemCount} မျိုး</p>
            </div>
            <button type="button" data-testid={`admin-category-edit-${cat.id}`} onClick={() => setEditing(cat)}
              className="min-h-[44px] shrink-0 rounded-full bg-white px-4 text-sm font-extrabold text-teal ring-1 ring-primary/35 active:scale-[0.98]">
              ပြင်ရန်
            </button>
            <button type="button" data-testid={`admin-category-delete-${cat.id}`}
              onClick={() => {
                if (categories.length <= 1) { showToast("နောက်ဆုံး အမျိုးအစားတစ်ခုကို ဖျက်လို့မရပါ"); return; }
                setDeleteTarget(cat);
              }}
              className="min-h-[44px] shrink-0 rounded-full px-3 text-sm font-semibold text-ink/45 active:scale-[0.98]">
              ဖျက်ရန်
            </button>
          </article>
        );
      })}

      {editing && (
        <Sheet title={editing === "new" ? "အမျိုးအစား အသစ် ထည့်ရန်" : "အမျိုးအစား ပြင်ရန်"} onClose={() => setEditing(null)} canClose={!categoryFormBusy}>
          <CategoryFormSheet
            initial={editing === "new" ? null : editing}
            onClose={() => setEditing(null)}
            onBusyChange={setCategoryFormBusy}
            onSubmit={(draft) => {
              if (editing === "new") {
                const r = addShopCategory(categories, draft, uid("cat"));
                if (!r.ok) { showToast(r.error); return false; }
                apply({ categories: r.categories, shops: state.shops }, `“${draft.name.trim()}” အမျိုးအစား ထည့်ပြီးပါပြီ`);
              } else {
                const r = updateShopCategory(categories, state.shops, editing.id, draft, state.items);
                if (!r.ok) { showToast(r.error); return false; }
                apply(r, `“${draft.name.trim()}” ပြင်ပြီးပါပြီ`);
              }
              setEditing(null);
              return true;
            }} />
        </Sheet>
      )}

      {deleteTarget && fallback && (
        <ConfirmDialog title="အမျိုးအစား ဖျက်မလား?"
          body={deleteCount + deleteItemCount > 0
            ? `“${deleteTarget.name}” ကို ဖျက်လိုက်ရင် ဆိုင် ${deleteCount} ဆိုင်နဲ့ menu ${deleteItemCount} မျိုးကို “${fallback.name}” ထဲ ရွှေ့ပေးပါမယ်။ ဘာမှ မပျောက်ပါ။`
            : `“${deleteTarget.name}” အမျိုးအစားကို ဖျက်ပါမယ်။ ဒီအမျိုးအစားမှာ ဆိုင်/menu မရှိပါ။`}
          confirmLabel="ဖျက်မယ်" onCancel={() => setDeleteTarget(null)}
          onConfirm={() => {
            const r = deleteShopCategory(categories, state.shops, deleteTarget.id, state.items);
            if (!r.ok) { showToast(r.error); setDeleteTarget(null); return; }
            apply(r, r.movedCount + r.movedItemCount > 0
              ? `“${deleteTarget.name}” ဖျက်ပြီး ဆိုင် ${r.movedCount} ဆိုင်၊ menu ${r.movedItemCount} မျိုးကို “${r.movedTo}” ထဲ ရွှေ့ပြီးပါပြီ`
              : `“${deleteTarget.name}” ဖျက်ပြီးပါပြီ`);
            setDeleteTarget(null);
          }} />
      )}
    </div>
  );
}

function CategoryFormSheet({ initial, onClose, onSubmit, onBusyChange }: {
  initial: ShopCategory | null;
  onClose: () => void;
  onSubmit: (draft: CategoryDraft) => boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [icon, setIcon] = useState<CategoryIconKey>((initial?.icon as CategoryIconKey) ?? "bowl");
  const [color, setColor] = useState(initial?.color ?? "turmeric");
  const [photoDataUrl, setPhotoDataUrl] = useState(initial?.photoDataUrl ?? "");
  const [photoSrc, setPhotoSrc] = useState(initial?.photoDataUrl ?? "");
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const photoInputRef = useRef<HTMLInputElement>(null);

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) { setError("ဓာတ်ပုံဖိုင်ပဲ ရွေးပေးပါ"); return; }
    setPhotoBusy(true);
    onBusyChange(true);
    try {
      const src = await categoryPhotoSource(file);
      setPhotoSrc(src); setZoom(1); setOffset({ x: 0, y: 0 });
      setPhotoDataUrl(await bakeCategoryPhoto(src, 1, 0, 0));
      setError("");
    } catch {
      setError("ပုံ ဖတ်လို့မရပါ — တခြားပုံ ရွေးပေးပါ");
    } finally {
      setPhotoBusy(false);
      onBusyChange(false);
    }
  }
  const col = categoryColor(color);

  async function submit() {
    if (photoBusy || saving) return;
    if (!name.trim()) { setError("အမျိုးအစား နာမည် ထည့်ပေးပါ"); return; }
    setSaving(true);
    onBusyChange(true);
    try {
      const finalPhoto = photoSrc
        ? await bakeCategoryPhoto(photoSrc, zoom, offset.x, offset.y)
        : (photoDataUrl || undefined);
      if (onSubmit({ name, icon, color, photoDataUrl: finalPhoto })) setError("");
      else setError("သိမ်းလို့မရပါ — နာမည် ထပ်နေလား စစ်ပေးပါ");
    } catch {
      setError("ပုံ ပြင်လို့မရပါ — တခြားပုံ ရွေးပေးပါ");
    } finally {
      setSaving(false);
      onBusyChange(false);
    }
  }

  return (
    <div className="space-y-3.5">
      <div className="flex items-center gap-3">
        <span className="cat-circle flex h-[60px] w-[60px] shrink-0 items-center justify-center overflow-hidden rounded-full"
          style={{ background: `linear-gradient(150deg, #ffffff 0%, ${col.bg} 55%, ${col.bg} 100%)` }} aria-hidden>
          <CategoryIcon category={name} icon={icon} photoDataUrl={photoDataUrl || undefined} size={photoDataUrl ? 60 : 42} />
        </span>
        <div className="min-w-0">
          <p className="truncate text-[15px] font-extrabold leading-normal">{name.trim() || "အမျိုးအစား နာမည်"}</p>
          <p className="text-[13px] font-semibold text-ink/55">Customer ဘက်မှာ ဒီပုံစံ ပေါ်ပါမယ်</p>
        </div>
      </div>
      <Field label="အမျိုးအစား နာမည်">
        <input data-testid="category-name" value={name} onChange={(e) => setName(e.target.value)}
          className={inputCls} placeholder="ဥပမာ — ပင်လယ်စာ" />
      </Field>

      <div>
        <span className="mb-1.5 block text-sm font-semibold tracking-wide text-ink/75">အဝိုင်းထဲ ထည့်မယ့် ဓာတ်ပုံ (မထည့်လည်းရ)</span>
        <input ref={photoInputRef} data-testid="category-photo-input" type="file" accept="image/*" className="hidden"
          onChange={(e) => { void pickPhoto(e.target.files?.[0]); e.target.value = ""; }} />
        <div className="flex flex-wrap gap-2">
          <button type="button" data-testid="category-photo-upload" disabled={photoBusy}
            onClick={() => photoInputRef.current?.click()}
            className="min-h-[46px] rounded-full bg-teal px-4 text-sm font-extrabold text-primary-pale shadow transition active:scale-[0.98] disabled:opacity-50">
            {photoBusy ? "ပုံ ပြင်နေပါသည်…" : photoDataUrl ? "ဓာတ်ပုံ ပြောင်းရန်" : "ဓာတ်ပုံ ရွေးရန်"}
          </button>
          {photoDataUrl && (
            <button type="button" data-testid="category-photo-remove" disabled={photoBusy}
              onClick={() => { setPhotoDataUrl(""); setPhotoSrc(""); }}
              className="min-h-[46px] rounded-full bg-white px-4 text-sm font-extrabold text-danger ring-1 ring-danger/25 transition active:scale-[0.98] disabled:opacity-50">
              ပုံ ဖယ်ပြီး ပုံသင်္ကေတ သုံးရန်
            </button>
          )}
        </div>
        <p className="mt-1.5 text-[13px] leading-relaxed text-ink/55">
          ဓာတ်ပုံ ထည့်ထားရင် အဝိုင်းထဲမှာ ပုံ ပေါ်ပါမယ်။ ပုံ ဖယ်လိုက်ရင် အောက်က ပုံသင်္ကေတ ပြန်ပေါ်ပါမယ်။
        </p>
        {photoSrc && (
          <div className="mt-3 flex flex-col items-center gap-2.5">
            <div data-testid="category-photo-crop" role="img" aria-label="ပုံနေရာ ညှိရန် — ဆွဲရွှေ့ပါ"
              className="relative h-[180px] w-[180px] touch-none select-none overflow-hidden rounded-full ring-2 ring-primary/50"
              style={{ cursor: "grab" }}
              onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); dragRef.current = { px: e.clientX, py: e.clientY, ox: offset.x, oy: offset.y }; }}
              onPointerMove={(e) => {
                const d = dragRef.current; if (!d) return;
                setOffset({
                  x: clampCategoryPhotoOffset(d.ox + (e.clientX - d.px) / 180, zoom),
                  y: clampCategoryPhotoOffset(d.oy + (e.clientY - d.py) / 180, zoom),
                });
              }}
              onPointerUp={() => { dragRef.current = null; }}
              onPointerCancel={() => { dragRef.current = null; }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photoSrc} alt="" draggable={false}
                className="pointer-events-none absolute left-1/2 top-1/2 h-full w-full object-cover"
                style={{ transform: `translate(calc(-50% + ${offset.x * 180}px), calc(-50% + ${offset.y * 180}px)) scale(${zoom})` }} />
            </div>
            <p className="text-[13px] font-semibold text-ink/55">ပုံကို ဆွဲပြီး နေရာညှိပါ · အောက်က အချောင်းနဲ့ ချဲ့/ချုံ့ပါ</p>
            <input data-testid="category-photo-zoom" type="range" min={1} max={3} step={0.01} value={zoom}
              aria-label="ပုံ ချဲ့ရန်" className="w-full max-w-[260px] accent-[#b97a08]"
              onChange={(e) => setZoom(Number(e.target.value))} />
          </div>
        )}
      </div>

      <div>
        <span className="mb-1.5 block text-sm font-semibold tracking-wide text-ink/75">ပုံသင်္ကေတ</span>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="ပုံသင်္ကေတ ရွေးရန်">
          {CATEGORY_ICON_OPTIONS.map((opt) => (
            <button key={opt.key} type="button" role="radio" aria-checked={icon === opt.key}
              data-testid={`category-icon-${opt.key}`} aria-label={opt.label}
              onClick={() => setIcon(opt.key)}
              className="cat-circle flex h-[52px] w-[52px] items-center justify-center rounded-full transition active:scale-95"
              style={{
                background: `linear-gradient(150deg, #ffffff 0%, ${col.bg} 55%, ${col.bg} 100%)`,
                boxShadow: icon === opt.key ? `0 0 0 2.5px ${col.ink}` : undefined,
              }}>
              <CategoryIcon icon={opt.key} size={36} />
            </button>
          ))}
        </div>
      </div>
      <div>
        <span className="mb-1.5 block text-sm font-semibold tracking-wide text-ink/75">အရောင်</span>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="အရောင် ရွေးရန်">
          {CATEGORY_COLOR_OPTIONS.map((opt) => (
            <button key={opt.key} type="button" role="radio" aria-checked={color === opt.key}
              data-testid={`category-color-${opt.key}`} aria-label={opt.label}
              onClick={() => setColor(opt.key)}
              className="h-11 w-11 rounded-full ring-1 ring-black/10 transition active:scale-95"
              style={{
                background: opt.bg,
                boxShadow: color === opt.key ? `0 0 0 2.5px ${opt.ink}` : undefined,
              }} />
          ))}
        </div>
      </div>
      {error && <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 font-medium text-danger">{error}</p>}
      <div className="grid grid-cols-2 gap-3">
        <button type="button" onClick={onClose} disabled={photoBusy || saving} className="glass-chip min-h-[50px] rounded-full font-bold active:scale-[0.98] disabled:opacity-50">
          မလုပ်တော့ပါ
        </button>
        <PrimaryBtn testId="category-save" disabled={photoBusy || saving} onClick={submit}>
          {photoBusy ? "ပုံ ပြင်နေပါသည်…" : saving ? "သိမ်းနေပါသည်…" : initial ? "သိမ်းရန်" : "ထည့်ရန်"}
        </PrimaryBtn>
      </div>
    </div>
  );
}

/* -------------------------------- Wards -------------------------------- */

function AdminWards({ state, setState, showToast }: {
  state: AppState; setState: SetState; showToast: (m: string) => void;
}) {
  const [editing, setEditing] = useState<Ward | "new" | null>(null);

  function tryDelete(ward: Ward) {
    const result = deleteWard(state, ward.id);
    if (!result.ok) {
      showToast(result.reason === "in-use"
        ? `${ward.name} မှာ ဆိုင်တွေ ရှိနေလို့ ဖျက်လို့မရပါ`
        : "နောက်ဆုံး ရပ်ကွက်ကို ဖျက်လို့မရပါ");
      return;
    }
    setState((st) => (st ? {
      ...st, wards: result.wards,
      selectedWardId: st.selectedWardId === ward.id ? result.wards[0].id : st.selectedWardId,
    } : st));
    showToast(`${ward.name} ဖျက်ပြီးပါပြီ`);
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-extrabold">ရပ်ကွက်များ ({state.wards.length})</h3>
        <button type="button" data-testid="admin-add-ward" onClick={() => setEditing("new")}
          className="primary-grad min-h-[44px] rounded-full px-5 font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.97]">
          + ရပ်ကွက် ထည့်ရန်
        </button>
      </div>
      <p className="text-sm leading-relaxed text-ink/65">
        ပို့ဆောင်ခနဲ့ ပို့ဆောင်ချိန်က customer မှာတဲ့အခါ တန်းပေါ်ပါတယ်။
        ↑↓ နဲ့ အစီအစဉ် ပြောင်းလို့ရပြီး customer ရပ်ကွက်ရွေးတဲ့နေရာမှာ အဲဒီအစီအစဉ်အတိုင်း ပေါ်ပါမယ်။
      </p>
      {state.wards.map((ward, idx) => {
        const shopCount = state.shops.filter((s) => s.wardId === ward.id).length;
        const orderCount = state.orders.filter((o) => o.wardId === ward.id).length;
        return (
          <article key={ward.id} className="card-premium rounded-[16px] p-3" data-testid={`admin-ward-row-${ward.id}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h4 className="font-extrabold leading-normal">
                  {ward.name}
                  {ward.isDemo && <span className="ml-2 rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-bold text-primary ring-1 ring-primary/30">နမူနာ</span>}
                </h4>
                <p className="mt-0.5 text-sm text-ink/65">
                  ပို့ဆောင်ခ <b className="text-danger">{formatMMK(ward.deliveryFee)}</b> · {ward.deliveryMinutes} မိနစ်
                  {" "}· ဆိုင် {shopCount} ဆိုင် · order {orderCount} ခု
                </p>
                <p className="text-[13px] font-semibold text-teal">
                  ဥပမာ — ပြင်ဆင် ၁၅ မိနစ် ဆိုင်ဆိုရင် စုစုပေါင်း {15 + ward.deliveryMinutes} မိနစ်၊ ပို့ခ {formatMMK(ward.deliveryFee)}
                </p>
              </div>
              <div className="flex shrink-0 flex-col gap-1">
                <button type="button" data-testid={`ward-up-${ward.id}`} aria-label={`${ward.name} အပေါ်ရွှေ့ရန်`}
                  disabled={idx === 0}
                  onClick={() => setState((st) => (st ? { ...st, wards: moveWard(st.wards, ward.id, -1) } : st))}
                  className="flex h-11 w-11 items-center justify-center rounded-full bg-teal-soft font-extrabold text-teal ring-1 ring-primary/30 active:scale-95 disabled:opacity-30">↑</button>
                <button type="button" data-testid={`ward-down-${ward.id}`} aria-label={`${ward.name} အောက်ရွှေ့ရန်`}
                  disabled={idx === state.wards.length - 1}
                  onClick={() => setState((st) => (st ? { ...st, wards: moveWard(st.wards, ward.id, 1) } : st))}
                  className="flex h-11 w-11 items-center justify-center rounded-full bg-teal-soft font-extrabold text-teal ring-1 ring-primary/30 active:scale-95 disabled:opacity-30">↓</button>
              </div>
            </div>
            <div className="mt-1 flex items-center gap-1">
              <button type="button" data-testid={`ward-edit-${ward.id}`} onClick={() => setEditing(ward)}
                className="min-h-[44px] rounded-full px-3 text-sm font-extrabold text-teal active:scale-[0.98]">ပြင်ရန်</button>
              <button type="button" data-testid={`ward-delete-${ward.id}`} onClick={() => tryDelete(ward)}
                className="min-h-[44px] rounded-full px-3 text-sm font-semibold text-ink/45 active:scale-[0.98]">ဖျက်ရန်</button>
            </div>
          </article>
        );
      })}

      {editing && (
        <WardFormSheet initial={editing === "new" ? null : editing} onClose={() => setEditing(null)}
          onSubmit={(ward) => {
            setState((st) => (st ? { ...st, wards: upsertWard(st.wards, ward) } : st));
            setEditing(null);
            showToast(editing === "new" ? "ရပ်ကွက် အသစ် ထည့်ပြီးပါပြီ" : "ရပ်ကွက် ပြင်ပြီးပါပြီ ✓");
          }} />
      )}
    </div>
  );
}

function WardFormSheet({ initial, onClose, onSubmit }: {
  initial: Ward | null; onClose: () => void; onSubmit: (w: Ward) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [fee, setFee] = useState(initial ? String(initial.deliveryFee) : "");
  const [minutes, setMinutes] = useState(initial ? String(initial.deliveryMinutes) : "");
  const [error, setError] = useState("");
  const feeNum = Number(fee);
  const minNum = Number(minutes);

  function submit() {
    if (!name.trim()) { setError("ရပ်ကွက် နာမည် ထည့်ပေးပါ"); return; }
    if (!Number.isFinite(feeNum) || feeNum < 0) { setError("ပို့ဆောင်ခကို မှန်အောင် ထည့်ပေးပါ"); return; }
    if (!Number.isFinite(minNum) || minNum <= 0 || minNum > 240) { setError("ပို့ဆောင်ချိန်ကို ၁–၂၄၀ မိနစ်အတွင်း ထည့်ပေးပါ"); return; }
    onSubmit({
      id: initial?.id ?? uid("ward"), name: name.trim(),
      deliveryFee: Math.round(feeNum), deliveryMinutes: Math.round(minNum), isDemo: initial?.isDemo,
    });
  }

  return (
    <Sheet title={initial ? "ရပ်ကွက် ပြင်ရန်" : "ရပ်ကွက် အသစ် ထည့်ရန်"} onClose={onClose}>
      <div className="space-y-3">
        <Field label="ရပ်ကွက် နာမည်">
          <input data-testid="ward-name" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} placeholder="ဥပမာ — ရပ်ကွက် (၁)" />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="ပို့ဆောင်ခ (ကျပ်)">
            <input data-testid="ward-fee" value={fee} onChange={(e) => setFee(e.target.value)} className={inputCls} inputMode="numeric" type="number" min={0} placeholder="1000" />
          </Field>
          <Field label="ပို့ဆောင်ချိန် (မိနစ်)">
            <input data-testid="ward-minutes" value={minutes} onChange={(e) => setMinutes(e.target.value)} className={inputCls} inputMode="numeric" type="number" min={1} max={240} placeholder="20" />
          </Field>
        </div>
        {Number.isFinite(feeNum) && fee !== "" && Number.isFinite(minNum) && minNum > 0 && (
          <p className="rounded-[12px] bg-primary-soft px-3.5 py-2.5 text-sm font-semibold text-teal ring-1 ring-primary/30" data-testid="ward-preview">
            Customer မြင်ရမှာ — ပို့ခ {formatMMK(Math.round(feeNum))} · ပြင်ဆင် ၁၅ မိနစ် ဆိုင်ဆိုရင် စုစုပေါင်း {15 + Math.round(minNum)} မိနစ်
          </p>
        )}
        {error && <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 font-medium text-danger">{error}</p>}
        <PrimaryBtn testId="ward-save" onClick={submit}>{initial ? "ပြင်ထားတာ သိမ်းရန်" : "ရပ်ကွက် ထည့်ရန်"}</PrimaryBtn>
      </div>
    </Sheet>
  );
}

/* ------------------------------- Reports -------------------------------- */

type RangePreset = "7" | "30" | "month" | "custom";

function Reports({ state, showToast }: { state: AppState; showToast: (m: string) => void }) {
  const [preset, setPreset] = useState<RangePreset>("7");
  const [fromValue, setFromValue] = useState(() => dayLabel(Date.now() - 6 * 24 * 3600_000));
  const [toValue, setToValue] = useState(() => dayLabel(Date.now()));

  const { fromTs, toTs } = useMemo(() => {
    const now = Date.now();
    if (preset === "7") return { fromTs: now - 6 * 24 * 3600_000, toTs: now };
    if (preset === "30") return { fromTs: now - 29 * 24 * 3600_000, toTs: now };
    if (preset === "month") {
      const d = new Date(now);
      return { fromTs: new Date(d.getFullYear(), d.getMonth(), 1).getTime(), toTs: now };
    }
    const parse = (v: string, fallback: number) => {
      const [y, m, d] = v.split("-").map(Number);
      return y && m && d ? new Date(y, m - 1, d, 12).getTime() : fallback;
    };
    return { fromTs: parse(fromValue, now), toTs: parse(toValue, now) };
  }, [preset, fromValue, toValue]);

  const report = useMemo(() => reportForRange(state.orders, fromTs, toTs), [state.orders, fromTs, toTs]);

  function downloadCsv() {
    const blob = new Blob([reportCsv(report, dayLabel)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `bigbig-report-${dayLabel(fromTs)}-${dayLabel(toTs)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("အစီရင်ခံစာ CSV ဒေါင်းလုဒ် စတင်ပါပြီ");
  }

  const row = (label: string, value: string, testId?: string) => (
    <div className="flex items-baseline justify-between gap-3 text-sm" key={label}>
      <span className="text-ink/65">{label}</span>
      <span className="shrink-0 font-bold" data-testid={testId}>{value}</span>
    </div>
  );

  return (
    <div className="space-y-3">
      <section className="card-premium space-y-3 rounded-[16px] p-3.5" aria-label="အစီရင်ခံစာ ကာလ">
        <h3 className="font-extrabold">အစီရင်ခံစာ — order တင်တဲ့နေ့အလိုက်</h3>
        <div className="flex flex-wrap gap-1.5">
          {([["7", "နောက်ဆုံး ၇ ရက်"], ["30", "နောက်ဆုံး ၃၀ ရက်"], ["month", "ဒီလ"], ["custom", "ကိုယ်တိုင် ရွေးရန်"]] as [RangePreset, string][]).map(([v, label]) => (
            <Chip key={v} testId={`report-preset-${v}`} active={preset === v} onClick={() => setPreset(v)}>{label}</Chip>
          ))}
        </div>
        {preset === "custom" && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="စသည့်နေ့">
              <input data-testid="report-from" type="date" value={fromValue} onChange={(e) => e.target.value && setFromValue(e.target.value)} className={inputCls} />
            </Field>
            <Field label="ဆုံးသည့်နေ့">
              <input data-testid="report-to" type="date" value={toValue} onChange={(e) => e.target.value && setToValue(e.target.value)} className={inputCls} />
            </Field>
          </div>
        )}
        <p className="text-[13px] font-semibold text-ink/55">{dayLabel(fromTs)} မှ {dayLabel(toTs)} အထိ</p>
      </section>

      <section className="card-premium space-y-1.5 rounded-[16px] p-3.5" aria-label="စုစုပေါင်း" data-testid="report-summary">
        {row("Order တင်ထား", `${report.placed} ခု`, "report-placed")}
        {row("ပို့ဆောင်ပြီး", `${report.delivered} ခု`, "report-delivered")}
        {row("ပယ်/ငြင်း", `${report.cancelled} ခု`)}
        {row("အစားအစာ တန်ဖိုး (ပို့ပြီး)", formatMMK(report.foodSubtotal), "report-subtotal")}
        {row("ပို့ဆောင်ခ (ပို့ပြီး၊ သီးသန့်)", formatMMK(report.deliveryFees))}
        {row("COD ကောက်ထား", formatMMK(report.codCollected))}
        {row("KBZPay/Wave", formatMMK(report.prepaid))}
      </section>

      <section className="card-premium space-y-1.5 rounded-[16px] p-3.5" aria-label="အခြေအနေအလိုက်">
        <h3 className="font-extrabold">အခြေအနေအလိုက်</h3>
        {report.byStatus.length === 0 && <p className="text-sm text-ink/60">ဒီကာလမှာ order မရှိပါ။</p>}
        {report.byStatus.map((s) => row(s.label, `${s.count} ခု`))}
      </section>

      <section className="card-premium space-y-1.5 rounded-[16px] p-3.5" aria-label="ရပ်ကွက်အလိုက်">
        <h3 className="font-extrabold">ရပ်ကွက်အလိုက်</h3>
        {report.byWard.length === 0 && <p className="text-sm text-ink/60">ဒီကာလမှာ order မရှိပါ။</p>}
        {report.byWard.map((w) => row(
          w.wardName,
          `order ${w.placed} · ပို့ပြီး ${w.delivered} · ${formatMMK(w.sales)}`,
        ))}
      </section>

      <section className="card-premium space-y-1.5 rounded-[16px] p-3.5" aria-label="ဆိုင်အလိုက်">
        <h3 className="font-extrabold">ဆိုင်အလိုက်</h3>
        {report.byShop.length === 0 && <p className="text-sm text-ink/60">ဒီကာလမှာ order မရှိပါ။</p>}
        {report.byShop.map((s) => row(
          s.shopName,
          `order ${s.placed} · ပို့ပြီး ${s.delivered} · ${formatMMK(s.sales)}`,
        ))}
      </section>

      <button type="button" data-testid="report-csv" onClick={downloadCsv}
        className="primary-grad min-h-[50px] w-full rounded-full font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]">
        CSV ဒေါင်းလုဒ်
      </button>
    </div>
  );
}

/* ------------------------------- Settings ------------------------------- */

function AdminSettings({ state, setState, showToast, connected, profile, onSignOut }: {
  state: AppState; setState: SetState; showToast: (m: string) => void;
  connected?: boolean; profile?: Profile | null; onSignOut?: () => void;
}) {
  const [cityName, setCityName] = useState(state.cityName);
  const [timeoutInput, setTimeoutInput] = useState(String(state.settings.acceptTimeoutMinutes));
  const [commissionInput, setCommissionInput] = useState(
    state.settings.commissionPercent === null ? "" : String(state.settings.commissionPercent));
  const [confirmReset, setConfirmReset] = useState(false);
  const [pendingImport, setPendingImport] = useState<AppState | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  function exportBackup() {
    const blob = new Blob([exportStateJson(state)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `bigbig-backup-${dayLabel(Date.now())}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("Backup ဖိုင် ဒေါင်းလုဒ် စတင်ပါပြီ");
  }

  async function onImportFile(file: File) {
    const result = parseImportedState(await file.text());
    if (!result.ok) { showToast(result.error); return; }
    setPendingImport(migrateState(result.state));
  }

  return (
    <div className="space-y-3">
      <ConnectionCard connected={Boolean(connected)} profile={profile ?? null} onSignOut={onSignOut} />

      <section className="card-premium space-y-2.5 rounded-[16px] p-3.5" aria-label="မြို့နှင့် လက်ခံချိန်">
        <h3 className="font-extrabold">မြို့နာမည်</h3>
        <div className="flex gap-2">
          <input data-testid="city-name" value={cityName} onChange={(e) => setCityName(e.target.value)}
            className={inputCls} placeholder="မြို့နာမည် ထည့်ပါ" aria-label="မြို့နာမည်" />
          <button type="button" data-testid="city-save"
            onClick={() => {
              if (!cityName.trim()) { showToast("မြို့နာမည် ထည့်ပေးပါ"); return; }
              setState((st) => (st ? { ...st, cityName: cityName.trim() } : st));
              showToast("မြို့နာမည် သိမ်းပြီးပါပြီ ✓");
            }}
            className="primary-grad min-h-[48px] shrink-0 rounded-full px-6 font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]">
            သိမ်းရန်
          </button>
        </div>
        <h3 className="pt-1 font-extrabold">ဆိုင် လက်ခံရမည့် အချိန်</h3>
        <p className="text-sm leading-relaxed text-ink/60">
          ဆိုင်က ဒီမိနစ်အတွင်း လက်မခံရင် order အလိုအလျောက် ပယ်သွားပါမယ်။
          အခု · {state.settings.acceptTimeoutMinutes} မိနစ်
        </p>
        <div className="flex gap-2">
          <input data-testid="accept-timeout" value={timeoutInput} onChange={(e) => setTimeoutInput(e.target.value)}
            className={inputCls} inputMode="numeric" type="number" min={1} max={120} aria-label="လက်ခံရမည့် မိနစ်" />
          <button type="button" data-testid="accept-timeout-save"
            onClick={() => {
              const n = Number(timeoutInput);
              if (!Number.isFinite(n) || n < 1 || n > 120) { showToast("၁–၁၂၀ မိနစ်အတွင်း ထည့်ပေးပါ"); return; }
              setState((st) => (st ? { ...st, settings: { ...st.settings, acceptTimeoutMinutes: Math.round(n) } } : st));
              showToast(`လက်ခံချိန် ${Math.round(n)} မိနစ် သတ်မှတ်ပြီးပါပြီ ✓`);
            }}
            className="primary-grad min-h-[48px] shrink-0 rounded-full px-6 font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]">
            သိမ်းရန်
          </button>
        </div>
      </section>

      <section className="card-premium space-y-2.5 rounded-[16px] p-3.5" aria-label="Commission">
        <h3 className="font-extrabold">ဆိုင် Commission %</h3>
        <p className="text-sm leading-relaxed text-ink/60">
          {state.settings.commissionPercent === null
            ? "မသတ်မှတ်ရသေးပါ — ငွေရှင်းတမ်းမှာ commission မတွက်ထားပါ။"
            : `အခု ${state.settings.commissionPercent}% (အစားအစာ တန်ဖိုးပေါ်ပဲ၊ ပို့ဆောင်ခ မပါ)`}
          {" "}အလွတ်ထားပြီး သိမ်းရင် မသတ်မှတ်ရသေး ပြန်ဖြစ်ပါမယ်။
        </p>
        <div className="flex gap-2">
          <input data-testid="settings-commission" value={commissionInput}
            onChange={(e) => setCommissionInput(e.target.value)}
            className={inputCls} inputMode="decimal" type="number" min={0} max={100}
            placeholder="ဥပမာ 10" aria-label="Commission ရာခိုင်နှုန်း" />
          <button type="button" data-testid="settings-commission-save"
            onClick={() => {
              const raw = commissionInput.trim();
              if (raw === "") {
                setState((st) => (st ? { ...st, settings: { ...st.settings, commissionPercent: null } } : st));
                showToast("Commission မသတ်မှတ်ထားတဲ့ အခြေအနေ ပြန်ထားပြီးပါပြီ");
                return;
              }
              const n = Number(raw);
              if (!Number.isFinite(n) || n < 0 || n > 100) { showToast("Commission ကို ၀–၁၀၀% အတွင်း ထည့်ပေးပါ"); return; }
              setState((st) => (st ? { ...st, settings: { ...st.settings, commissionPercent: n } } : st));
              showToast(`Commission ${n}% သတ်မှတ်ပြီးပါပြီ ✓`);
            }}
            className="primary-grad min-h-[48px] shrink-0 rounded-full px-6 font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]">
            သိမ်းရန်
          </button>
        </div>
      </section>

      {!connected && (
        <section className="card-premium space-y-2.5 rounded-[16px] p-3.5" aria-label="Backup">
          <h3 className="font-extrabold">အချက်အလက် Backup (JSON)</h3>
          <p className="text-sm leading-relaxed text-ink/65">
            ဆိုင်၊ menu၊ ရပ်ကွက်၊ order၊ rider အကုန်လုံးကို ဖိုင်အဖြစ် သိမ်းထားလို့ရပါတယ်။
            ပြန်သွင်းရင် လက်ရှိအချက်အလက်တွေ အစားထိုးသွားပါမယ်။
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" data-testid="backup-export" onClick={exportBackup}
              className="min-h-[48px] rounded-full bg-teal font-extrabold text-primary-pale shadow active:scale-[0.98]">
              Backup ထုတ်ရန်
            </button>
            <button type="button" data-testid="backup-import" onClick={() => fileRef.current?.click()}
              className="primary-grad min-h-[48px] rounded-full font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]">
              Backup ပြန်သွင်းရန်
            </button>
          </div>
          <input ref={fileRef} type="file" accept="application/json,.json" className="hidden"
            aria-label="Backup ဖိုင် ရွေးရန်" data-testid="backup-file"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void onImportFile(f); e.target.value = ""; }} />
        </section>
      )}

      {!connected && (
        <section className="card-premium rounded-[16px] p-3.5">
          <h3 className="font-extrabold">နမူနာ အချက်အလက်</h3>
          <p className="mt-1 text-sm leading-relaxed text-ink/65">
            အခုအဆင့်မှာ အချက်အလက်တွေက ဒီဖုန်း/စက်ထဲမှာပဲ သိမ်းထားပါတယ်။
          </p>
          <button type="button" data-testid="admin-reset" onClick={() => setConfirmReset(true)}
            className="mt-3 min-h-[50px] w-full rounded-full bg-teal-soft font-bold text-teal ring-1 ring-primary/30 active:scale-[0.99]">
            နမူနာအတိုင်း ပြန်စရန်
          </button>
        </section>
      )}

      {pendingImport && (
        <ConfirmDialog title="Backup ပြန်သွင်းမလား?"
          body={`ဆိုင် ${pendingImport.shops.length} ဆိုင်၊ order ${pendingImport.orders.length} ခု၊ ရပ်ကွက် ${pendingImport.wards.length} ခု ပါတဲ့ backup နဲ့ လက်ရှိအချက်အလက်တွေ အစားထိုးသွားပါမယ်။`}
          confirmLabel="ပြန်သွင်းမယ်" onCancel={() => setPendingImport(null)}
          onConfirm={() => {
            setState(pendingImport);
            setCityName(pendingImport.cityName);
            setTimeoutInput(String(pendingImport.settings.acceptTimeoutMinutes));
            setCommissionInput(pendingImport.settings.commissionPercent === null
              ? "" : String(pendingImport.settings.commissionPercent));
            setPendingImport(null);
            showToast("Backup ပြန်သွင်းပြီးပါပြီ ✓");
          }} />
      )}

      {confirmReset && (
        <ConfirmDialog title="နမူနာအတိုင်း ပြန်စမလား?"
          body="ထည့်ထားတဲ့ ဆိုင်၊ menu၊ ရပ်ကွက်၊ order တွေနဲ့ ခြင်းထဲက ပစ္စည်းတွေ ပျောက်ပြီး နမူနာအချက်အလက် ပြန်ပေါ်လာပါမယ်။"
          confirmLabel="ပြန်စမယ်" onCancel={() => setConfirmReset(false)}
          onConfirm={() => {
            setConfirmReset(false);
            const fresh = resetState();
            setState(fresh);
            setCityName(fresh.cityName);
            setTimeoutInput(String(fresh.settings.acceptTimeoutMinutes));
            setCommissionInput("");
            showToast("နမူနာအတိုင်း ပြန်စပြီးပါပြီ");
          }} />
      )}
    </div>
  );
}
