"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type { AppState, MenuItem, Order, Shop } from "@/lib/types";
import {
  formatMMK, shopOpenState, uid,
} from "@/lib/logic";
import { isValidMyanmarPhone, normalizePhone, type OrderAction } from "@/lib/order-logic";
import {
  WEEKDAY_LABELS, buildOptions, bulkSetAvailable,
  deleteShopMenuItem, duplicateItem, filterMenuItems, patchShopMenuItem, replaceShopMenuItemIfUnchanged, upsertOwnerShop, upsertShopMenuItem,
  ownerSettlement, ownerTodaySummary, parseTimeToMinutes, isValidShopWard,
  salesByDay, topItems, type OptionDraft,
} from "@/lib/owner-logic";
import {
  APPROVAL_LABEL, DEMO_OWNER_ID, DEMO_OWNER_NAME, applyForShop,
  approvalStatusOf, isShopApproved, reapplyShop, shopsForOwner,
} from "@/lib/shop-registration";
import { OwnerOrders } from "./Orders";
import {
  CategoryIcon, Chip, ConfirmDialog, EmptyState, Field, PrimaryBtn, Sheet, Toggle,
  artClass, copyToClipboard, inputCls,
} from "./ui";
import {
  categoryColor, categoryNamesForShop, ensureSharedCategory,
  ensureShopCategories,
} from "@/lib/shop-categories";
import type { ShopCategory } from "@/lib/types";

type SetState = React.Dispatch<React.SetStateAction<AppState | null>>;
type OwnerTab = "orders" | "menu" | "sales" | "settings";

/** Downscale a picked photo to an on-device data URL so localStorage
 *  stays healthy: menu photos max 800px, shop cover max 1200px. */
async function photoToDataUrl(file: File, maxPx = 800): Promise<string> {
  const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);
  const maxBytes = 10 * 1024 * 1024;
  const maxSourcePixels = 40_000_000;
  if (!allowedTypes.has(file.type) || file.size <= 0 || file.size > maxBytes) {
    throw new Error("unsupported image file");
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("bad image"));
      img.src = url;
    });
    if (!img.naturalWidth || !img.naturalHeight
      || img.naturalWidth * img.naturalHeight > maxSourcePixels) {
      throw new Error("image dimensions exceed limit");
    }
    const scale = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("image processing unavailable");
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.82);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Section 1 — shop owner, complete on-device:
 * header (identity, open/closed, today summary, new-order alert),
 * orders, menu + categories, sales/settlement, shop settings.
 * Demo mode: every shop is previewable; connected shop_owner sees only
 * their own shop (ownShopId) — PR #5 role gating unchanged.
 */
export function Owner({ state, setState, showToast, persistenceResult, onOrderAction, ownShopId, ownerId, ownerName, neonReadOnly = false }: {
  state: AppState; setState: SetState; showToast: (m: string) => void;
  /** Neon identity is live, but shop operations are not yet backed by Neon APIs. */
  neonReadOnly?: boolean;
  onOrderAction: (order: Order, action: OrderAction, reason?: string, prepExtraMinutes?: number) => void;
  ownShopId?: string | null;
  /** Connected account id/name; demo mode uses the on-device demo owner. */
  ownerId?: string; ownerName?: string;
  persistenceResult?: { state: AppState; ok: boolean; reason?: "conflict" | "unavailable" } | null;
}) {
  const myOwnerId = ownerId || state.currentOwnerId || DEMO_OWNER_ID;
  const myOwnerName = ownerName || state.currentOwnerName || DEMO_OWNER_NAME;
  // One owner may own many shops; only their own shops are manageable here.
  const visibleShops = shopsForOwner(state.shops, myOwnerId, ownShopId);
  const [tab, setTab] = useState<OwnerTab>("orders");
  const [shopId, setShopId] = useState(ownShopId ?? visibleShops[0]?.id ?? "");
  const [creatingShop, setCreatingShop] = useState(visibleShops.length === 0);
  const [pendingShopSave, setPendingShopSave] = useState<{ expected: Shop; message: string; token: string } | null>(null);
  const handledShopSaveRef = useRef<string | null>(null);
  const shop = visibleShops.find((s) => s.id === shopId) ?? visibleShops[0];
  const summary = useMemo(
    () => (shop ? ownerTodaySummary(state.orders, shop.id) : null),
    [state.orders, shop],
  );
  const openState = shop ? shopOpenState(shop) : null;
  const ward = shop ? state.wards.find((w) => w.id === shop.wardId) : undefined;

  function saveShop(next: Shop, msg: string) {
    if (pendingShopSave) {
      showToast("ဆိုင်အချက်အလက် ပြောင်းလဲမှု လုပ်ဆောင်ဆဲဖြစ်ပါတယ် — ခဏစောင့်ပါ");
      return;
    }
    const allowedShopIds = visibleShops.map((s) => s.id);
    const validatedShops = upsertOwnerShop(state.shops, next, myOwnerId, allowedShopIds);
    if (validatedShops === state.shops) {
      showToast("ဆိုင်အချက်အလက် သိမ်းမရပါ — ပိုင်ဆိုင်မှုနှင့် ဆိုင်အချက်အလက်ကို ပြန်စစ်ပါ");
      return;
    }
    const expected = validatedShops.find((candidate) => candidate.id === next.id);
    if (!expected) {
      showToast("ဆိုင်အချက်အလက် သိမ်းမရပါ — နောက်ဆုံးအချက်အလက်ကို ပြန်စစ်ပါ");
      return;
    }
    setPendingShopSave({ expected, message: msg, token: uid("shopsave") });
    setState((st) => {
      if (!st) return st;
      const shops = upsertOwnerShop(st.shops, next, myOwnerId, allowedShopIds);
      // Always publish a fresh operation snapshot, even if a concurrent update
      // already applied the requested value. This prevents an old acknowledgement
      // from being mistaken for this save and guarantees the pending operation resolves.
      return { ...st, shops };
    });
  }

  useEffect(() => {
    if (!pendingShopSave || !persistenceResult || persistenceResult.state !== state || handledShopSaveRef.current === pendingShopSave.token) return;
    const persistedShop = persistenceResult.state.shops.find((candidate) => candidate.id === pendingShopSave.expected.id);
    const matchesExpected = !!persistedShop && JSON.stringify(persistedShop) === JSON.stringify(pendingShopSave.expected);
    handledShopSaveRef.current = pendingShopSave.token;
    if (persistenceResult.ok && matchesExpected) {
      showToast(pendingShopSave.message);
    } else {
      showToast("ဆိုင်အချက်အလက် မသိမ်းနိုင်ပါ — သိမ်းဆည်းမှုအခြေအနေကို ပြန်စစ်ပြီး ထပ်ကြိုးစားပါ");
    }
    setPendingShopSave(null);
  }, [persistenceResult, pendingShopSave, showToast, state]);

  // Never present device-local demo data as a real Neon-backed shop workspace.
  // Shop application, menu, order and settlement APIs are not implemented yet.
  if (neonReadOnly) {
    return (
      <section role="status" data-testid="neon-shop-workflows-locked" className="card-premium rounded-[18px] p-5 space-y-3">
        <h2 className="text-lg font-extrabold text-ink">Shop App — Backend မချိတ်ဆက်ရသေးပါ</h2>
        <p className="text-sm leading-6 text-ink/70">
          Neon account နှင့် role authentication အလုပ်လုပ်နေသော်လည်း Shop application၊ ဆိုင်အချက်အလက်၊ Menu၊ Order နှင့် Settlement API များ မပြီးစီးသေးပါ။
          လက်ရှိတွင် ဤအချက်အလက်များကို ဖုန်း/Browser local storage ထဲတွင်သာ သိမ်းနိုင်ပြီး အခြားစက်များနှင့် မျှဝေမရပါ။
        </p>
        <p className="text-sm font-bold text-ink">
          Backend နှင့် tenant security ပြည့်စုံပြီးမှ Shop လုပ်ငန်းဆောင်တာများကို ဖွင့်ပေးပါမည်။ ယခုအချိန်တွင် Demo data ကို အစစ်အဖြစ် မသုံးပါနှင့်။
        </p>
      </section>
    );
  }

  return (
    <div className="rise space-y-3">
      {/* ကိုယ့်ဆိုင်ပဲ ပြသည် — တခြားဆိုင် နာမည်ခလုပ် မရှိ။ ကိုယ့်ဆိုင်ခွဲ
          များစွာ ပိုင်မှသာ ရွေးစရာ ပေါ်ပြီး “ကိုယ့်ဆိုင်ခွဲများ” လို့ ရှင်းရှင်း ပြသည်။ */}
      {visibleShops.length > 1 && (
        <div>
          <p className="mb-1.5 text-[13px] font-extrabold text-ink/55">ကိုယ့်ဆိုင်ခွဲများ</p>
          <div className="no-scrollbar -mx-3.5 flex gap-1.5 overflow-x-auto px-3.5 pb-1" aria-label="ကိုယ့်ဆိုင်ခွဲများ ရွေးရန်">
            {visibleShops.map((s) => (
              <Chip key={s.id} testId={`owner-shop-${s.id}`} active={!creatingShop && shop?.id === s.id}
                onClick={() => { setShopId(s.id); setCreatingShop(false); }}>
                {s.name}{approvalStatusOf(s) === "pending" ? " · စောင့်ဆိုင်းဆဲ" : approvalStatusOf(s) === "rejected" ? " · ပယ်ချထား" : ""}
              </Chip>
            ))}
          </div>
        </div>
      )}
      <div className="flex">
        <Chip testId="owner-new-shop" active={creatingShop}
          onClick={() => { setCreatingShop(true); setTab("settings"); }}>
          + ဆိုင်ခွဲအသစ် ဖွင့်ရန် လျှောက်ထားရန်
        </Chip>
      </div>

      {/* ဆိုင်အကျဉ်း — အမည်၊ ဖွင့်/ပိတ်၊ ဒီနေ့ အခြေအနေ */}
      <section className="card-premium rounded-[16px] p-3.5" aria-label="ဆိုင်အကျဉ်း" data-testid="owner-header">
        <div className="flex items-center gap-3">
          {shop?.coverPhotoDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shop.coverPhotoDataUrl} alt={shop.name} className="h-12 w-12 shrink-0 rounded-[12px] object-cover shadow-sm ring-1 ring-primary/25" />
          ) : (
            <div className={`art ${artClass(shop?.category ?? "")} ${openState?.open ? "" : "art-dim"} flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] shadow-sm`} aria-hidden>
              <span className="text-base font-extrabold text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.5)]">
                {shop ? shop.name.slice(0, 1) : "ဆိုင်"}
              </span>
            </div>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="text-[16px] font-extrabold leading-normal tracking-tight">
              {creatingShop ? "ဆိုင်ဖွင့်ရန် လျှောက်ထားရန်" : shop ? shop.name : "ဆိုင် မရှိသေးပါ"}
              {shop?.isDemo && !creatingShop && (
                <span className="ml-2 rounded-full bg-primary-soft px-2 py-0.5 align-middle text-[11px] font-bold text-primary ring-1 ring-primary/30">နမူနာ</span>
              )}
            </h2>
            <p className="truncate text-[13px] font-semibold text-ink/55">
              {creatingShop
                ? "ဖြည့်ပြီး တင်လိုက်ပါ — Admin အတည်ပြုမှ customer တွေဆီ ပေါ်ပါမယ်"
                : shop
                  ? `${shop.category} · ${ward?.name ?? ""}${shop.openTime && shop.closeTime ? ` · ${shop.openTime}–${shop.closeTime}` : ""}`
                  : "ဆိုင် setting မှာ ဆိုင်အရင် ဖွင့်ပေးပါ"}
            </p>
          </div>
          {shop && !creatingShop && !isShopApproved(shop) && (
            <span data-testid="owner-approval-state"
              className={`shrink-0 rounded-full px-2.5 py-1.5 text-[11px] font-extrabold ring-1 ${approvalStatusOf(shop) === "pending" ? "bg-primary-soft text-teal ring-primary/30" : "bg-danger-soft text-danger ring-danger/25"}`}>
              {approvalStatusOf(shop) === "pending" ? "စောင့်ဆိုင်းဆဲ" : "ပယ်ချထားသည်"}
            </span>
          )}
          {shop && !creatingShop && isShopApproved(shop) && (
            <div className="flex shrink-0 flex-col items-center gap-0.5">
              <Toggle testId="owner-open-toggle" label="ဆိုင် ဖွင့်/ပိတ်" on={shop.isOpen}
                onChange={(v) => saveShop({ ...shop, isOpen: v },
                  v ? "ဆိုင် ဖွင့်ပြီးပါပြီ — order လက်ခံနေပါပြီ" : "ဆိုင် ပိတ်ပြီးပါပြီ — order အသစ် မဝင်တော့ပါ")} />
              <span className={`text-[11px] font-extrabold ${openState?.open ? "text-success" : "text-ink/50"}`}
                data-testid="owner-open-state">
                {openState?.open
                  ? "● ဖွင့်ထားသည်"
                  : openState?.reason === "suspended"
                    ? "ယာယီရပ်ထားသည်"
                    : openState?.reason === "closed-day"
                    ? "ဒီနေ့ ပိတ်ရက်"
                    : openState?.reason === "outside-hours"
                      ? "ဖွင့်ချိန်ပြင်ပ"
                      : "ပိတ်ထားသည်"}
              </span>
            </div>
          )}
        </div>

        {shop && !creatingShop && summary && (
          <>
            <div className="mt-3 grid grid-cols-4 gap-2 text-center" data-testid="owner-today-summary">
              {([
                ["ဒီနေ့ order", summary.ordersToday, false],
                ["လက်ခံရန် စောင့်", summary.pending, summary.pending > 0],
                ["ပြင်ဆင်နေ", summary.kitchen, false],
                ["အသင့်ဖြစ်", summary.ready, false],
              ] as [string, number, boolean][]).map(([label, count, alert]) => (
                <div key={label} className="rounded-[12px] bg-white/60 px-1 py-2">
                  <p className={`text-[16px] font-extrabold leading-tight ${alert ? "text-danger" : ""}`}>{count}</p>
                  <p className="text-[11px] font-semibold leading-normal text-ink/55">{label}</p>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[13px] font-semibold text-ink/60">
              ဒီနေ့ ပို့ပြီး {summary.deliveredToday} ခု · အရောင်း{" "}
              <b className="text-danger">{formatMMK(summary.salesToday)}</b>
            </p>
            {summary.pending > 0 && tab !== "orders" && (
              <button type="button" data-testid="owner-new-order-alert" onClick={() => setTab("orders")}
                className="mt-2 min-h-[44px] w-full rounded-[12px] bg-teal px-3.5 text-left text-sm font-extrabold text-primary-pale active:scale-[0.99]">
                ● Order အသစ် {summary.pending} ခု လက်ခံရန် စောင့်နေပါတယ် — ကြည့်ရန် ›
              </button>
            )}
            {shop.isSuspended && (
              <p className="mt-2 rounded-[12px] bg-danger-soft px-3.5 py-2.5 text-[13px] font-semibold leading-relaxed text-danger ring-1 ring-danger/25" role="alert" data-testid="owner-suspended">
                Admin က ဆိုင်ကို ယာယီရပ်ထားပါတယ်{shop.suspendReason ? ` — ${shop.suspendReason}` : ""}။
                Customer မှာလို့မရပါ။ ပြန်ဖွင့်ဖို့ admin ကို ဆက်သွယ်ပါ။
              </p>
            )}
            {approvalStatusOf(shop) === "pending" && (
              <p className="mt-2 rounded-[12px] bg-primary-soft px-3.5 py-2.5 text-[13px] font-semibold leading-relaxed text-teal ring-1 ring-primary/30" role="status" data-testid="owner-pending-banner">
                လျှောက်ထားမှု Admin အတည်ပြုရန် စောင့်ဆိုင်းဆဲပါ။ အတည်ပြုပြီးမှ customer တွေဆီ ပေါ်ပြီး
                order လက်ခံနိုင်ပါမယ်။ စောင့်နေစဉ် Menu ကို ကြိုပြင်ထားလို့ရပါတယ်။
              </p>
            )}
            {approvalStatusOf(shop) === "rejected" && (
              <div className="mt-2 rounded-[12px] bg-danger-soft px-3.5 py-2.5 ring-1 ring-danger/25" role="alert" data-testid="owner-rejected-banner">
                <p className="text-[13px] font-semibold leading-relaxed text-danger">
                  လျှောက်ထားမှုကို Admin က ပယ်ချထားပါတယ်{shop.rejectionReason ? ` — ${shop.rejectionReason}` : ""}။
                  အချက်အလက် ပြင်ပြီး ပြန်လျှောက်ထားလို့ရပါတယ်။
                </p>
                <button type="button" data-testid="owner-reapply"
                  onClick={() => saveShop(reapplyShop(shop), "ပြန်လျှောက်ထားပြီးပါပြီ — Admin အတည်ပြုရန် စောင့်ဆိုင်းဆဲပါ")}
                  className="primary-grad mt-2 min-h-[44px] rounded-full px-5 text-sm font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]">
                  ပြန်လျှောက်ထားရန်
                </button>
              </div>
            )}
            {isShopApproved(shop) && !shop.isSuspended && shop.isOpen && openState && !openState.open && (
              <p className="mt-2 rounded-[12px] bg-primary-soft px-3.5 py-2.5 text-[13px] font-semibold leading-relaxed text-teal ring-1 ring-primary/30" role="status">
                {openState.reason === "closed-day"
                  ? "ဒီနေ့က သတ်မှတ်ထားတဲ့ ပိတ်ရက်ဖြစ်လို့ customer မှာလို့မရပါ။ Setting မှာ ပိတ်ရက် ပြင်လို့ရပါတယ်။"
                  : `အခုက ဖွင့်ချိန် (${shop.openTime}–${shop.closeTime}) ပြင်ပဖြစ်လို့ customer မှာလို့မရပါ။`}
              </p>
            )}
          </>
        )}
      </section>

      <div className="grid grid-cols-4 gap-1 rounded-full bg-teal p-1 shadow-[0_14px_28px_-18px_rgba(7,46,44,0.8)]" role="tablist" aria-label="ဆိုင်ရှင် အပိုင်း ရွေးရန်">
        {([
          ["orders", summary && summary.pending > 0 ? `Order (${summary.pending})` : "Order"],
          ["menu", "Menu"],
          ["sales", "အရောင်း"],
          ["settings", "Setting"],
        ] as [OwnerTab, string][]).map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={tab === value} data-testid={`owner-tab-${value}`}
            onClick={() => setTab(value)}
            className={`min-h-[46px] rounded-full px-1 text-sm font-extrabold transition active:scale-[0.98] ${tab === value ? "primary-grad text-primary-ink shadow-primary" : "text-white/60"}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === "orders" && (shop && !creatingShop
        ? <OwnerOrders key={shop.id} state={state} shop={shop} onAction={onOrderAction} showToast={showToast} />
        : <EmptyState title="ဆိုင် မရှိသေးပါ" body="Setting မှာ ဆိုင်ဖွင့်ရန် အရင် လျှောက်ထားပေးပါ။" />)}

      {tab === "menu" && (shop && !creatingShop
        ? <OwnerMenu state={state} setState={setState} shop={shop} showToast={showToast} persistenceResult={persistenceResult} />
        : <EmptyState title="ဆိုင် မရှိသေးပါ" body="Setting မှာ ဆိုင်ဖွင့်ရန် အရင် လျှောက်ထားပေးပါ။" />)}

      {tab === "sales" && (shop && !creatingShop
        ? <OwnerSales state={state} shop={shop} showToast={showToast} />
        : <EmptyState title="ဆိုင် မရှိသေးပါ" body="Setting မှာ ဆိုင်ဖွင့်ရန် အရင် လျှောက်ထားပေးပါ။" />)}

      {tab === "settings" && (
        creatingShop || !shop ? (
          <ShopForm state={state} initial={null} submitLabel="လျှောက်ထားရန် တင်ရန်"
            onSubmit={(s) => {
              const applied = applyForShop(s, { id: myOwnerId, name: myOwnerName });
              saveShop(applied, "လျှောက်ထားပြီးပါပြီ — Admin အတည်ပြုရန် စောင့်ဆိုင်းဆဲပါ");
              setShopId(applied.id); setCreatingShop(false); setTab("menu");
            }} />
        ) : (
          <ShopForm key={shop.id} state={state} initial={shop} submitLabel="ဆိုင်အချက်အလက် သိမ်းရန်"
            onSubmit={(s) => saveShop(s, "ဆိုင်အချက်အလက်ကို App ထဲတွင် အပ်ဒိတ်လုပ်ပြီးပါပြီ")} />
        )
      )}
    </div>
  );
}

/* -------------------------------- Menu -------------------------------- */

function OwnerMenu({ state, setState, shop, showToast, persistenceResult }: {
  state: AppState; setState: SetState; shop: Shop; showToast: (m: string) => void;
  persistenceResult?: { state: AppState; ok: boolean; reason?: "conflict" | "unavailable" } | null;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("အားလုံး");
  const [editingItem, setEditingItem] = useState<MenuItem | "new" | null>(null);
  const [deleteItemId, setDeleteItemId] = useState<string | null>(null);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [bulkConfirm, setBulkConfirm] = useState<boolean | null>(null);
  const [pendingMenuSave, setPendingMenuSave] = useState<{ expected: MenuItem; categoryMessage: string; successMessage: string; token: string } | null>(null);
  const handledMenuSaveRef = useRef<string | null>(null);
  const [pendingMenuMutation, setPendingMenuMutation] = useState<{
    token: string; message: string; verify: (items: MenuItem[]) => boolean;
  } | null>(null);
  const handledMenuMutationRef = useRef<string | null>(null);
  const [pendingCategoryAdd, setPendingCategoryAdd] = useState<{ name: string; token: string } | null>(null);
  const handledCategoryAddRef = useRef<string | null>(null);

  const shopItems = state.items.filter((i) => i.shopId === shop.id);
  // One shared category list with Admin + customer circles.
  const sharedCategories = ensureShopCategories(
    state.shopCategories, state.shops, state.items,
  );
  const categories = categoryNamesForShop(sharedCategories, state.items, shop.id);
  const visible = filterMenuItems(state.items, shop.id, query, category);
  const grouped = category === "အားလုံး" && !query.trim();
  const soldOutCount = shopItems.filter((i) => !i.isAvailable).length;

  useEffect(() => {
    if (!pendingMenuSave || !persistenceResult || persistenceResult.state !== state || handledMenuSaveRef.current === pendingMenuSave.token) return;
    const persistedItem = persistenceResult.state.items.find((candidate) =>
      candidate.id === pendingMenuSave.expected.id && candidate.shopId === pendingMenuSave.expected.shopId);
    const matchesExpected = !!persistedItem && JSON.stringify(persistedItem) === JSON.stringify(pendingMenuSave.expected);
    handledMenuSaveRef.current = pendingMenuSave.token;
    if (persistenceResult.ok && matchesExpected) {
      setEditingItem(null);
      showToast(pendingMenuSave.categoryMessage
        ? `${pendingMenuSave.successMessage} — ${pendingMenuSave.categoryMessage}`
        : pendingMenuSave.successMessage);
    } else {
      showToast("Menu မသိမ်းနိုင်ပါ — သိမ်းဆည်းမှုအခြေအနေကို ပြန်စစ်ပြီး ထပ်ကြိုးစားပါ");
    }
    setPendingMenuSave(null);
  }, [persistenceResult, pendingMenuSave, showToast, state]);

  useEffect(() => {
    if (!pendingMenuMutation || !persistenceResult || persistenceResult.state !== state || handledMenuMutationRef.current === pendingMenuMutation.token) return;
    const matchesExpected = pendingMenuMutation.verify(persistenceResult.state.items);
    handledMenuMutationRef.current = pendingMenuMutation.token;
    showToast(persistenceResult.ok && matchesExpected
      ? pendingMenuMutation.message
      : "Menu ပြောင်းလဲမှု မသိမ်းနိုင်ပါ — နောက်ဆုံးအချက်အလက်ကို ပြန်စစ်ပြီး ထပ်ကြိုးစားပါ");
    setPendingMenuMutation(null);
  }, [persistenceResult, pendingMenuMutation, showToast, state]);

  useEffect(() => {
    if (!pendingCategoryAdd || !persistenceResult || persistenceResult.state !== state || handledCategoryAddRef.current === pendingCategoryAdd.token) return;
    const latestCategories = ensureShopCategories(
      persistenceResult.state.shopCategories, persistenceResult.state.shops, persistenceResult.state.items,
    );
    const exists = latestCategories.some((category) => category.name === pendingCategoryAdd.name);
    handledCategoryAddRef.current = pendingCategoryAdd.token;
    showToast(persistenceResult.ok && exists
      ? `“${pendingCategoryAdd.name}” ကို Admin shared အမျိုးအစားစာရင်းတွင် သိမ်းဆည်းပြီးပါပြီ`
      : `“${pendingCategoryAdd.name}” အမျိုးအစား မသိမ်းနိုင်ပါ — ထပ်ကြိုးစားပါ`);
    setPendingCategoryAdd(null);
  }, [persistenceResult, pendingCategoryAdd, showToast, state]);

  function applyItems(
    update: (items: MenuItem[]) => MenuItem[],
    message: string,
    verify: (items: MenuItem[]) => boolean,
  ) {
    if (pendingMenuMutation || pendingMenuSave) {
      showToast("Menu ပြောင်းလဲမှု လုပ်ဆောင်နေပါတယ် — ခဏစောင့်ပါ");
      return;
    }
    // Resolve no-op updates before creating a pending persistence operation.
    // React will not run App's persistence effect when the state object is unchanged,
    // so waiting for an acknowledgement here could leave the UI pending forever or
    // consume an acknowledgement from an earlier save.
    const previewItems = update(state.items);
    if (previewItems === state.items) {
      showToast("ပြောင်းလဲမှုမရှိပါ — Menu အချက်အလက်သည် လက်ရှိအတိုင်းဖြစ်နေပါသည်");
      return;
    }
    setPendingMenuMutation({ token: uid("menumutation"), message, verify });
    setState((st) => {
      if (!st) return st;
      const items = update(st.items);
      return { ...st, items };
    });
  }

  function itemRow(item: MenuItem) {
    return (
      <article key={item.id} className="p-3" data-testid={`owner-item-${item.id}`}>
        <div className="flex items-center gap-3">
          {item.photoDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={item.photoDataUrl} alt={item.name} className="h-12 w-12 shrink-0 rounded-[12px] object-cover shadow-sm ring-1 ring-primary/25" />
          ) : (
            <div className={`art ${artClass(item.category)} ${item.isAvailable ? "" : "art-dim"} flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] shadow-sm`} aria-hidden>
              <span className="text-base font-extrabold text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.5)]">{item.name.slice(0, 1)}</span>
            </div>
          )}
          <div className="min-w-0 flex-1">
            <h4 className="font-bold leading-normal">
              {item.name}
              {item.isPopular && (
                <span className="ml-2 rounded-full bg-primary-soft px-2 py-0.5 align-middle text-[11px] font-extrabold text-primary ring-1 ring-primary/30">★ လူကြိုက်များ</span>
              )}
            </h4>
            <p className="mt-0.5 text-[13px] text-ink/60">
              {item.category} · <b className="text-danger">{formatMMK(item.price)}</b>
              {item.options?.length ? ` · ရွေးစရာ ${item.options.length} မျိုး` : ""}
            </p>
            <p className={`mt-0.5 text-[13px] font-bold ${item.isAvailable ? "text-success" : "text-danger"}`}>
              {item.isAvailable ? "ရောင်းနေသည်" : "ကုန်ပြီ"}
            </p>
          </div>
          <Toggle label={`${item.name} ရောင်း/ကုန်`} testId={`owner-item-toggle-${item.id}`} on={item.isAvailable}
            onChange={(v) => {
              applyItems(
                (items) => patchShopMenuItem(items, shop.id, item.id, { isAvailable: v }),
                v ? `${item.name} ပြန်ရောင်းပါပြီ` : `${item.name} ကုန်ပြီလို့ မှတ်ပြီးပါပြီ`,
                (items) => items.some((candidate) =>
                  candidate.id === item.id && candidate.shopId === shop.id && candidate.isAvailable === v),
              );
            }} />
        </div>
        <div className="mt-1 flex items-center gap-1 pl-[60px]">
          <button type="button" data-testid={`owner-item-edit-${item.id}`} onClick={() => setEditingItem(item)}
            className="min-h-[44px] rounded-full px-3 text-sm font-extrabold text-teal active:scale-[0.98]">ပြင်ရန်</button>
          <button type="button" data-testid={`owner-item-duplicate-${item.id}`}
            onClick={() => {
              const copy = duplicateItem(item);
              applyItems(
                (items) => upsertShopMenuItem(items, shop.id, copy),
                `“${copy.name}” မိတ္တူ ဖန်တီးပြီးပါပြီ — ပြင်ပြီး သုံးလို့ရပါတယ်`,
                (items) => {
                  const committed = items.find((candidate) => candidate.id === copy.id && candidate.shopId === shop.id);
                  return !!committed && JSON.stringify(committed) === JSON.stringify(copy);
                },
              );
            }}
            className="min-h-[44px] rounded-full px-3 text-sm font-semibold text-ink/60 active:scale-[0.98]">မိတ္တူ</button>
          <button type="button" data-testid={`owner-item-delete-${item.id}`} onClick={() => setDeleteItemId(item.id)}
            className="min-h-[44px] rounded-full px-3 text-sm font-semibold text-ink/45 active:scale-[0.98]">ဖျက်ရန်</button>
        </div>
      </article>
    );
  }

  return (
    <section aria-label="Menu စီမံရန်" className="space-y-2.5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-extrabold">Menu ({shopItems.length} မျိုး{soldOutCount ? ` · ကုန်နေ ${soldOutCount}` : ""})</h3>
        <button type="button" data-testid="owner-add-item" onClick={() => setEditingItem("new")}
          className="primary-grad min-h-[44px] shrink-0 rounded-full px-4 text-sm font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 transition active:scale-[0.97]">
          + အစားအစာ ထည့်ရန်
        </button>
      </div>

      <input data-testid="owner-menu-search" value={query} onChange={(e) => setQuery(e.target.value)}
        placeholder="ကိုယ့် menu ထဲ ရှာရန်" className={inputCls} type="search" aria-label="Menu ရှာရန်" />

      <div className="no-scrollbar -mx-3.5 flex gap-1.5 overflow-x-auto px-3.5 pb-1" aria-label="Menu အမျိုးအစား စစ်ထုတ်ရန်">
        <Chip testId="owner-menu-cat-all" active={category === "အားလုံး"} onClick={() => setCategory("အားလုံး")}>အားလုံး</Chip>
        {categories.map((c) => (
          <Chip key={c} testId={`owner-menu-cat-${c}`} active={category === c} onClick={() => setCategory(c)}>{c}</Chip>
        ))}
        <Chip testId="owner-category-manage" onClick={() => setCategoryOpen(true)}>အမျိုးအစားများ</Chip>
      </div>

      {shopItems.length > 0 && (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" data-testid="owner-bulk-soldout" onClick={() => setBulkConfirm(false)}
            className="min-h-[44px] rounded-full bg-white/85 text-[13px] font-extrabold text-danger shadow-sm ring-1 ring-danger/25 active:scale-[0.98]">
            အားလုံး ကုန်ပြီ မှတ်ရန်
          </button>
          <button type="button" data-testid="owner-bulk-available" onClick={() => setBulkConfirm(true)}
            className="min-h-[44px] rounded-full bg-white/85 text-[13px] font-extrabold text-success shadow-sm ring-1 ring-success/30 active:scale-[0.98]">
            အားလုံး ပြန်ရောင်းရန်
          </button>
        </div>
      )}

      {shopItems.length === 0 ? (
        <>
          <EmptyState title="Menu မရှိသေးပါ" body="ပထမဆုံး အစားအစာကို တင်လိုက်ပါ — customer တွေ မြင်ရပါမယ်။" />
          <PrimaryBtn testId="owner-add-item-empty" onClick={() => setEditingItem("new")}>+ အစားအစာ ထည့်ရန်</PrimaryBtn>
        </>
      ) : visible.length === 0 ? (
        <>
          <EmptyState title="မတွေ့ပါ" body="ရှာထားတဲ့ စာလုံး/အမျိုးအစားနဲ့ ကိုက်ညီတဲ့ menu မရှိပါ။" />
          <button type="button" onClick={() => { setQuery(""); setCategory("အားလုံး"); }}
            className="min-h-[48px] w-full rounded-full bg-teal font-extrabold text-primary-pale shadow active:scale-[0.98]">
            ရှာထားတာ ရှင်းရန်
          </button>
        </>
      ) : grouped ? (
        categories
          .filter((c) => visible.some((i) => (i.category || "အခြား") === c))
          .map((c) => (
            <div key={c} className="space-y-2">
              <h4 className="flex items-center gap-2 pt-1 text-[14px] font-extrabold tracking-tight">
                <span className="primary-grad h-4 w-1 rounded-full" aria-hidden />{c}
              </h4>
              <div className="card-premium divide-y divide-primary/15 overflow-hidden rounded-[16px]">
                {visible
                  .filter((i) => (i.category || "အခြား") === c)
                  .sort((a, b) => Number(b.isPopular ?? false) - Number(a.isPopular ?? false))
                  .map(itemRow)}
              </div>
            </div>
          ))
      ) : (
        <div className="card-premium divide-y divide-primary/15 overflow-hidden rounded-[16px]">
          {visible.map(itemRow)}
        </div>
      )}

      {categoryOpen && (
        <CategorySheet shop={shop} items={state.items}
          sharedCategories={sharedCategories} showToast={showToast}
          onClose={() => setCategoryOpen(false)}
          onAddCategory={(name) => {
            if (pendingCategoryAdd) {
              showToast("အမျိုးအစား ထည့်သွင်းနေပါတယ် — ခဏစောင့်ပါ");
              return;
            }
            const currentCategories = ensureShopCategories(state.shopCategories, state.shops, state.items);
            if (currentCategories.some((category) => category.name === name)) {
              showToast(`“${name}” အမျိုးအစား ရှိပြီးသားဖြစ်ပါတယ်`);
              return;
            }
            const categoryId = uid("cat");
            const preview = ensureSharedCategory(currentCategories, name, categoryId);
            if (!preview.created) {
              showToast(`“${name}” အမျိုးအစား ရှိပြီးသားဖြစ်ပါတယ်`);
              return;
            }
            setPendingCategoryAdd({ name, token: uid("categoryadd") });
            setState((st) => {
              if (!st) return st;
              const latestCategories = ensureShopCategories(st.shopCategories, st.shops, st.items);
              const result = ensureSharedCategory(latestCategories, name, categoryId);
              // Publish a fresh snapshot even if a concurrent operation added the same
              // category first; the acknowledgement effect will verify actual persisted state.
              return { ...st, shopCategories: result.categories };
            });
          }} />
      )}

      {editingItem && (
        <ItemFormSheet shop={shop} initial={editingItem === "new" ? null : editingItem}
          categories={sharedCategories.map((c) => c.name)}
          onClose={() => setEditingItem(null)}
          onSubmit={(item) => {
            if (pendingMenuSave) {
              showToast("Menu ပြောင်းလဲမှု လုပ်ဆောင်ဆဲဖြစ်ပါတယ် — ခဏစောင့်ပါ");
              return;
            }
            // A new category name joins the shared Admin list in the
            // same save — never a disconnected per-shop category.
            const originalItem = editingItem === "new" ? null : editingItem;
            const nextItems = originalItem
              ? replaceShopMenuItemIfUnchanged(state.items, shop.id, originalItem, item)
              : upsertShopMenuItem(state.items, shop.id, item);
            if (nextItems === state.items) {
              showToast("Menu ကို အခြားနေရာမှ ပြင်ထားပြီးပါပြီ။ နောက်ဆုံးအချက်အလက်ကို ပြန်ဖွင့်ပြီး ပြင်ပါ");
              return;
            }
            const categoryId = uid("cat");
            const expected = nextItems.find((candidate) => candidate.id === item.id && candidate.shopId === shop.id);
            if (!expected) {
              showToast("Menu မသိမ်းနိုင်ပါ — Menu အချက်အလက်ကို ပြန်စစ်ပါ");
              return;
            }
            setPendingMenuSave({
              expected,
              categoryMessage: `“${item.category}” အမျိုးအစားကို shared စာရင်းနှင့် ချိတ်ဆက်ပြီးပါပြီ`,
              successMessage: originalItem ? "Menu ကို App ထဲတွင် အပ်ဒိတ်လုပ်ပြီးပါပြီ" : "Menu အသစ်ကို App ထဲတွင် ထည့်ပြီးပါပြီ",
              token: uid("menusave"),
            });
            setState((st) => {
              if (!st) return st;
              const committedItems = originalItem
                ? replaceShopMenuItemIfUnchanged(st.items, shop.id, originalItem, item)
                : upsertShopMenuItem(st.items, shop.id, item);
              const latestCategories = ensureShopCategories(st.shopCategories, st.shops, st.items);
              const categoryResult = ensureSharedCategory(latestCategories, item.category, categoryId);
              return {
                ...st,
                items: committedItems,
                shopCategories: categoryResult.categories,
              };
            });
          }} />
      )}

      {deleteItemId && (
        <ConfirmDialog title="Menu ဖျက်မလား?"
          body={`“${shopItems.find((i) => i.id === deleteItemId)?.name ?? ""}” ကို menu ကနေ ဖျက်လိုက်ပါမယ်။ မှာပြီးသား order တွေထဲမှာတော့ ကျန်နေပါမယ်။`}
          confirmLabel="ဖျက်မယ်"
          onCancel={() => setDeleteItemId(null)}
          onConfirm={() => {
            const targetId = deleteItemId;
            applyItems(
              (items) => deleteShopMenuItem(items, shop.id, targetId),
              "Menu ဖျက်ပြီးပါပြီ",
              (items) => !items.some((candidate) => candidate.id === targetId && candidate.shopId === shop.id),
            );
            setDeleteItemId(null);
          }} />
      )}

      {bulkConfirm !== null && (
        <ConfirmDialog
          title={bulkConfirm ? "အားလုံး ပြန်ရောင်းမလား?" : "အားလုံး ကုန်ပြီ မှတ်မလား?"}
          body={bulkConfirm
            ? `${shop.name} ရဲ့ menu ${shopItems.length} မျိုးလုံး ပြန်ရောင်းတဲ့ အခြေအနေ ဖြစ်သွားပါမယ်။`
            : `${shop.name} ရဲ့ menu ${shopItems.length} မျိုးလုံး ကုန်ပြီလို့ မှတ်လိုက်ပါမယ်။ Customer မှာလို့မရတော့ပါ။`}
          confirmLabel={bulkConfirm ? "ပြန်ရောင်းမယ်" : "ကုန်ပြီ မှတ်မယ်"}
          onCancel={() => setBulkConfirm(null)}
          onConfirm={() => {
            const targetAvailability = bulkConfirm;
            const expectedCount = shopItems.length;
            applyItems(
              (items) => bulkSetAvailable(items, shop.id, targetAvailability),
              targetAvailability ? "Menu အားလုံး ပြန်ရောင်းပါပြီ" : "Menu အားလုံး ကုန်ပြီလို့ မှတ်ပြီးပါပြီ",
              (items) => {
                const committed = items.filter((candidate) => candidate.shopId === shop.id);
                return committed.length === expectedCount &&
                  committed.every((candidate) => candidate.isAvailable === targetAvailability);
              },
            );
            setBulkConfirm(null);
          }} />
      )}
    </section>
  );
}

function CategorySheet({ shop, items, sharedCategories, showToast, onClose, onAddCategory }: {
  shop: Shop; items: MenuItem[]; sharedCategories: ShopCategory[];
  showToast: (m: string) => void;
  onClose: () => void;
  /** Queues a shared category add; completion is confirmed from committed state. */
  onAddCategory: (name: string) => void;
}) {
  const [newName, setNewName] = useState("");
  const countOf = (name: string) =>
    items.filter((i) => i.shopId === shop.id && (i.category || "အခြား") === name).length;

  return (
    <Sheet title="အမျိုးအစားများ" onClose={onClose}>
      <div className="space-y-3" data-testid="owner-category-sheet">
        <p className="text-sm leading-relaxed text-ink/60">
          ဒီစာရင်းက Admin နဲ့ customer စက်ဝိုင်းတွေသုံးတဲ့ စာရင်းတစ်ခုတည်းပါ။
          အသစ်ထည့်ရင် Admin စာရင်းထဲ တန်းရောက်ပါတယ်။ ပုံ/အရောင်/နာမည်ပြောင်း/ဖျက်တာကို Admin က စီမံပါတယ်။
        </p>
        <div className="space-y-2">
          {sharedCategories.map((c) => (
            <div key={c.id} className="flex items-center gap-3 rounded-[14px] bg-white/80 p-2.5 ring-1 ring-primary/20"
              data-testid={`category-row-${c.name}`}>
              <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full"
                style={{ background: categoryColor(c.color).bg }} aria-hidden>
                <CategoryIcon category={c.name} icon={c.icon} photoDataUrl={c.photoDataUrl}
                  size={c.photoDataUrl ? 44 : 30} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold leading-normal">{c.name}</p>
                <p className="text-[12px] font-semibold text-ink/50">
                  ကိုယ့် menu {countOf(c.name)} မျိုး
                </p>
              </div>
            </div>
          ))}
        </div>
        <div className="flex gap-2 border-t border-dashed border-primary/40 pt-3">
          <input data-testid="category-new-input" value={newName} onChange={(e) => setNewName(e.target.value)}
            className={inputCls} placeholder="အမျိုးအစား အသစ် — ဥပမာ အချိုပွဲ" aria-label="အမျိုးအစား အသစ်" />
          <button type="button" data-testid="category-add"
            onClick={() => {
              const name = newName.trim();
              if (!name || name === "အားလုံး") {
                showToast("အမျိုးအစား နာမည် မှန်အောင် ထည့်ပေးပါ");
                return;
              }
              if (sharedCategories.some((c) => c.name === name)) {
                showToast("ဒီအမျိုးအစား Admin စာရင်းထဲမှာ ရှိပြီးသားပါ");
                return;
              }
              onAddCategory(name);
              setNewName("");
            }}
            className="primary-grad min-h-[48px] shrink-0 rounded-full px-5 font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]">
            ထည့်ရန်
          </button>
        </div>
      </div>
    </Sheet>
  );
}

function ItemFormSheet({ shop, initial, categories, onClose, onSubmit }: {
  shop: Shop; initial: MenuItem | null; categories: string[];
  onClose: () => void; onSubmit: (i: MenuItem) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [price, setPrice] = useState(initial ? String(initial.price) : "");
  const [category, setCategory] = useState(initial?.category ?? categories[0] ?? "အဓိက");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [photo, setPhoto] = useState<string | undefined>(initial?.photoDataUrl);
  const [isAvailable, setIsAvailable] = useState(initial?.isAvailable ?? true);
  const [isPopular, setIsPopular] = useState(initial?.isPopular ?? false);
  const [options, setOptions] = useState<OptionDraft[]>(
    (initial?.options ?? []).map((o) => ({ name: o, delta: initial?.optionPrices?.[o] ?? 0 })),
  );
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  async function onPhoto(file: File) {
    try {
      setPhoto(await photoToDataUrl(file));
    } catch {
      setError("ပုံကို ဖတ်လို့မရပါ။ တခြားပုံ ရွေးကြည့်ပါ");
    }
  }

  function submit() {
    if (!name.trim()) { setError("အစားအစာ နာမည် ထည့်ပေးပါ"); return; }
    const priceNum = Number(price);
    if (!Number.isSafeInteger(priceNum) || priceNum <= 0) { setError("ဈေးနှုန်းကို ကျပ်ပြည့်ကိန်းဂဏန်းဖြင့် မှန်အောင် ထည့်ပေးပါ"); return; }
    if (!category.trim() || category.trim() === "အားလုံး") {
      setError("Menu အမျိုးအစား မှန်အောင် ထည့်ပေးပါ"); return;
    }
    const built = buildOptions(options);
    if (!built.ok) {
      setError(
        built.reason === "duplicate" ? "ရွေးစရာ နာမည် ထပ်နေပါတယ် — တစ်ခုချင်း မတူအောင် ရေးပေးပါ"
        : built.reason === "negative" ? "ရွေးစရာ ထပ်တိုးဈေးက ၀ သို့မဟုတ် အပေါင်းပဲ ဖြစ်ရပါမယ်"
        : "ရွေးစရာ အများဆုံး ၈ မျိုးပဲ ထည့်လို့ရပါတယ်",
      );
      return;
    }
    onSubmit({
      id: initial?.id ?? uid("item"), shopId: shop.id, name: name.trim(),
      price: priceNum, category: category.trim(),
      description: description.trim(), photoDataUrl: photo, isAvailable,
      isPopular: isPopular || undefined,
      options: built.options.length ? built.options : undefined,
      optionPrices: Object.keys(built.optionPrices).length ? built.optionPrices : undefined,
      isDemo: initial?.isDemo,
    });
  }

  return (
    <Sheet title={initial ? "Menu ပြင်ရန်" : "Menu အသစ် တင်ရန်"} onClose={onClose}>
      <div className="space-y-3">
        <Field label="အစားအစာ နာမည်">
          <input data-testid="item-name" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} placeholder="ဥပမာ — ကြက်သားဟင်း + ထမင်း" />
        </Field>
        <Field label="ဈေးနှုန်း (ကျပ်)">
          <input data-testid="item-price" value={price} onChange={(e) => setPrice(e.target.value)} className={inputCls} inputMode="numeric" type="number" min={1} placeholder="4500" />
        </Field>
        <Field label="Menu အမျိုးအစား">
          <input data-testid="item-category" value={category} onChange={(e) => setCategory(e.target.value)} className={inputCls} placeholder="ဥပမာ — ထမင်းဟင်း" />
        </Field>
        <p className="-mt-1 text-[13px] leading-relaxed text-ink/55">
          Admin စာရင်းထဲကပဲ ရွေးပါ။ နာမည်အသစ် ရေးရင် သိမ်းတဲ့အခါ Admin စာရင်းထဲ တန်းထည့်ပြီး customer စက်ဝိုင်းမှာလည်း ပေါ်ပါမယ်။
        </p>
        {categories.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {categories.map((c) => (
              <Chip key={c} active={category === c} onClick={() => setCategory(c)}>{c}</Chip>
            ))}
          </div>
        )}
        <Field label="အကြောင်းအရာ အကျဉ်း">
          <input value={description} onChange={(e) => setDescription(e.target.value)} className={inputCls} placeholder="ဘာတွေ ပါဝင်လဲ" />
        </Field>

        <div>
          <span className="mb-1.5 block text-sm font-semibold tracking-wide text-ink/75">
            ရွေးစရာများ (ဥပမာ အစပ် / အရွယ်အစား) — ထပ်တိုးဈေး ထည့်လို့ရပါတယ်
          </span>
          <div className="space-y-2">
            {options.map((opt, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input data-testid={`item-option-name-${idx}`} value={opt.name}
                  onChange={(e) => setOptions(options.map((o, i) => (i === idx ? { ...o, name: e.target.value } : o)))}
                  className={inputCls} placeholder="ဥပမာ — အကြီး" aria-label={`ရွေးစရာ ${idx + 1} နာမည်`} />
                <div className="flex shrink-0 items-center gap-1">
                  <span className="font-extrabold text-ink/50" aria-hidden>+</span>
                  <input data-testid={`item-option-delta-${idx}`} value={opt.delta === 0 ? "" : String(opt.delta)}
                    onChange={(e) => setOptions(options.map((o, i) => (i === idx ? { ...o, delta: Number(e.target.value) || 0 } : o)))}
                    className="min-h-[48px] w-[92px] rounded-xl bg-white/90 px-2.5 py-2.5 text-base text-ink shadow-sm ring-1 ring-primary/25 outline-none placeholder:text-ink/35 focus:ring-2 focus:ring-primary"
                    inputMode="numeric" type="number" min={0} placeholder="0" aria-label={`ရွေးစရာ ${idx + 1} ထပ်တိုးဈေး ကျပ်`} />
                </div>
                <button type="button" aria-label="ရွေးစရာ ဖယ်ရန်" data-testid={`item-option-remove-${idx}`}
                  onClick={() => setOptions(options.filter((_, i) => i !== idx))}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-danger-soft text-lg font-extrabold text-danger ring-1 ring-danger/20 active:scale-95">×</button>
              </div>
            ))}
            <button type="button" data-testid="item-option-add"
              onClick={() => setOptions([...options, { name: "", delta: 0 }])}
              className="min-h-[44px] rounded-full bg-teal-soft px-4 text-sm font-extrabold text-teal ring-1 ring-primary/30 active:scale-[0.98]">
              + ရွေးစရာ ထည့်ရန်
            </button>
          </div>
        </div>

        <div>
          <span className="mb-1.5 block text-sm font-semibold tracking-wide text-ink/75">ပုံ</span>
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" className="hidden" aria-label="ပုံရွေးရန်"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void onPhoto(f); }} />
          <div className="flex items-center gap-3">
            {photo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={photo} alt="ရွေးထားသော ပုံ" className="h-16 w-16 rounded-[14px] object-cover shadow ring-1 ring-primary/25" />
            ) : (
              <div className="art art-burmese flex h-16 w-16 items-center justify-center rounded-[14px] text-2xl text-white shadow" aria-hidden><span className="drop-shadow">◍</span></div>
            )}
            <div className="space-y-1">
              <button type="button" onClick={() => fileRef.current?.click()}
                className="min-h-[44px] rounded-full bg-teal-soft px-5 font-bold text-teal ring-1 ring-primary/30 active:scale-[0.98]">
                {photo ? "ပုံ ပြောင်းရန်" : "ပုံ တင်ရန်"}
              </button>
              {photo && (
                <button type="button" onClick={() => setPhoto(undefined)}
                  className="block min-h-[44px] rounded-full px-5 font-semibold text-danger">ပုံ ဖယ်ရန်</button>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-2 rounded-[14px] bg-white/70 p-3 ring-1 ring-primary/20">
          <div className="flex items-center justify-between gap-3">
            <span className="font-semibold">{isAvailable ? "ရောင်းနေသည်" : "ကုန်ပြီ"}</span>
            <Toggle label="ရောင်း/ကုန်" on={isAvailable} onChange={setIsAvailable} />
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-dashed border-primary/30 pt-2">
            <span className="font-semibold">★ လူကြိုက်များ <span className="text-[13px] font-medium text-ink/55">(အပေါ်ဆုံးမှာ ပြပါမယ်)</span></span>
            <Toggle label="လူကြိုက်များ" testId="item-popular-toggle" on={isPopular} onChange={setIsPopular} />
          </div>
        </div>

        {error && <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 font-medium text-danger">{error}</p>}
        <PrimaryBtn testId="item-save" onClick={submit}>{initial ? "ပြင်ထားတာ သိမ်းရန်" : "Menu တင်ရန်"}</PrimaryBtn>
      </div>
    </Sheet>
  );
}

/* -------------------------------- Sales -------------------------------- */

function OwnerSales({ state, shop, showToast }: {
  state: AppState; shop: Shop; showToast: (m: string) => void;
}) {
  const now = Date.now();
  const summary = ownerTodaySummary(state.orders, shop.id, now);
  const week = salesByDay(state.orders, shop.id, 7, now);
  const weekSales = week.reduce((a, d) => a + d.sales, 0);
  const weekDelivered = week.reduce((a, d) => a + d.delivered, 0);
  const maxDay = Math.max(1, ...week.map((d) => d.sales));
  const top = topItems(state.orders, shop.id, now - 7 * 24 * 60 * 60 * 1000);
  const settle = ownerSettlement(state.orders, shop.id, now, state.settings.commissionPercent);

  const row = (label: string, value: string, testId?: string, strong = false) => (
    <div className="flex items-baseline justify-between gap-3 text-sm" key={label}>
      <span className="text-ink/65">{label}</span>
      <span className={`shrink-0 ${strong ? "text-[15px] font-extrabold text-danger" : "font-bold"}`} data-testid={testId}>{value}</span>
    </div>
  );

  async function copySettlement() {
    const lines = [
      `${shop.name} · ဒီနေ့ ငွေရှင်းတမ်း`,
      `ပို့ပြီး order: ${settle.delivered} ခု`,
      `အစားအစာ တန်ဖိုး: ${formatMMK(settle.itemsSubtotal)}`,
      `ပို့ဆောင်ခ (သီးသန့်): ${formatMMK(settle.deliveryFees)}`,
      `COD ကောက်ထား: ${formatMMK(settle.codCollected)}`,
      `KBZPay: ${formatMMK(settle.kbzpayAmount)} · Wave: ${formatMMK(settle.waveAmount)}`,
      settle.commission === null
        ? "Commission: မသတ်မှတ်ရသေး"
        : `Commission (${settle.commissionPercent}%): ${formatMMK(settle.commission)} · ကျန်ငွေ: ${formatMMK(settle.netAfterCommission ?? 0)}`,
    ].join("\n");
    const ok = await copyToClipboard(lines);
    showToast(ok ? "ငွေရှင်းတမ်း ကူးပြီးပါပြီ" : "ကူးလို့မရပါ — ထပ်ကြိုးစားကြည့်ပါ");
  }

  return (
    <div className="space-y-3" data-testid="owner-sales">
      <section className="hero-dark rounded-[16px] p-4 text-white shadow-[0_10px_24px_-14px_rgba(7,46,44,0.6)] ring-1 ring-primary/30" aria-label="ဒီနေ့ အရောင်း">
        <h3 className="font-extrabold">ဒီနေ့ အရောင်း</h3>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          {([
            ["Order ဝင်ထား", `${summary.ordersToday} ခု`, "owner-sales-orders"],
            ["ပို့ပြီး", `${summary.deliveredToday} ခု`, "owner-sales-delivered"],
            ["အရောင်း", formatMMK(summary.salesToday), "owner-sales-today"],
          ] as [string, string, string][]).map(([label, value, testId]) => (
            <div key={label} className="rounded-[12px] bg-white/10 px-1 py-2.5">
              <p className="text-[14px] font-extrabold leading-normal text-primary-pale" data-testid={testId}>{value}</p>
              <p className="mt-0.5 text-[11px] font-semibold text-white/65">{label}</p>
            </div>
          ))}
        </div>
        <p className="mt-2.5 text-[13px] text-white/70">
          အရောင်းဆိုတာ ပို့ဆောင်ပြီးတဲ့ order တွေရဲ့ အစားအစာ တန်ဖိုးပါ (ပို့ဆောင်ခ မပါပါ)။
        </p>
      </section>

      <section className="card-premium rounded-[16px] p-3.5" aria-label="၇ ရက် အရောင်း">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="font-extrabold">နောက်ဆုံး ၇ ရက်</h3>
          <p className="text-[13px] font-semibold text-ink/60">
            ပို့ပြီး {weekDelivered} ခု · <b className="text-danger">{formatMMK(weekSales)}</b>
          </p>
        </div>
        <div className="mt-3 space-y-1.5">
          {week.map((d, i) => (
            <div key={d.dayStart} className="flex items-center gap-2 text-[13px]">
              <span className={`w-12 shrink-0 font-semibold ${i === week.length - 1 ? "text-teal" : "text-ink/55"}`}>
                {i === week.length - 1 ? "ဒီနေ့" : d.label}
              </span>
              <span className="h-4 flex-1 overflow-hidden rounded-full bg-black/[0.06]" aria-hidden>
                <span className="primary-grad block h-full rounded-full"
                  style={{ width: `${Math.max(d.sales > 0 ? 4 : 0, (d.sales / maxDay) * 100)}%` }} />
              </span>
              <span className="w-24 shrink-0 text-right font-bold">{formatMMK(d.sales)}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="card-premium rounded-[16px] p-3.5" aria-label="အရောင်းရဆုံး">
        <h3 className="font-extrabold">အရောင်းရဆုံး (၇ ရက်)</h3>
        {top.length === 0 ? (
          <p className="mt-2 text-sm leading-relaxed text-ink/60">
            ပို့ဆောင်ပြီး order ရှိလာရင် အရောင်းရဆုံး menu တွေ ဒီနေရာမှာ ပေါ်လာပါမယ်။
          </p>
        ) : (
          <ol className="mt-2 space-y-1.5">
            {top.map((t, i) => (
              <li key={t.name} className="flex items-baseline gap-2.5 text-sm">
                <span className="primary-grad flex h-6 w-6 shrink-0 translate-y-1 items-center justify-center rounded-full text-[12px] font-extrabold text-primary-ink">{i + 1}</span>
                <span className="min-w-0 flex-1 font-semibold">{t.name}</span>
                <span className="shrink-0 text-ink/60">{t.qty} ခု</span>
                <span className="w-24 shrink-0 text-right font-bold">{formatMMK(t.amount)}</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="card-premium space-y-1.5 rounded-[16px] p-3.5" aria-label="ဒီနေ့ ငွေရှင်းတမ်း" data-testid="owner-settlement">
        <h3 className="font-extrabold">ဒီနေ့ ငွေရှင်းတမ်း (ကြည့်ရန်သာ)</h3>
        {row("ပို့ပြီး order", `${settle.delivered} ခု`)}
        {row("အစားအစာ တန်ဖိုး", formatMMK(settle.itemsSubtotal), "owner-settle-subtotal")}
        {row("ပို့ဆောင်ခ (သီးသန့်)", formatMMK(settle.deliveryFees))}
        {row("Rider ကောက်ထားတဲ့ COD", formatMMK(settle.codCollected))}
        {row("KBZPay", formatMMK(settle.kbzpayAmount))}
        {row("Wave Money", formatMMK(settle.waveAmount))}
        {settle.commission === null
          ? row("Commission", "မသတ်မှတ်ရသေး", "owner-settle-commission")
          : <>
              {row(`Commission (${settle.commissionPercent}%)`, formatMMK(settle.commission), "owner-settle-commission")}
              {row("အစားအစာ − commission", formatMMK(settle.netAfterCommission ?? 0), "owner-settle-net", true)}
            </>}
        <p className="pt-1 text-[13px] leading-relaxed text-ink/55">
          ပို့ဆောင်ခ ဘယ်သူ့ဝေစုလဲ မသတ်မှတ်ရသေးလို့ သီးသန့် ပြထားပါတယ်။
        </p>
        <button type="button" data-testid="owner-settlement-copy" onClick={() => void copySettlement()}
          className="mt-1 min-h-[48px] w-full rounded-full bg-teal font-extrabold text-primary-pale shadow active:scale-[0.98]">
          ငွေရှင်းတမ်း ကူးရန်
        </button>
      </section>
    </div>
  );
}

/* ------------------------------ Shop settings ------------------------------ */

export function ShopForm({ state, initial, submitLabel, onSubmit }: {
  state: AppState; initial: Shop | null; submitLabel: string; onSubmit: (s: Shop) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [wardId, setWardId] = useState(initial?.wardId ?? state.wards[0]?.id ?? "");
  const shopCategories = ensureShopCategories(state.shopCategories, state.shops, state.items);
  const [category, setCategory] = useState(
    initial?.category ?? shopCategories[0]?.name ?? "အခြား",
  );
  const [description, setDescription] = useState(initial?.description ?? "");
  const [phone, setPhone] = useState(initial?.phone ?? "");
  const [address, setAddress] = useState(initial?.address ?? "");
  const [landmark, setLandmark] = useState(initial?.landmark ?? "");
  const [prep, setPrep] = useState(String(initial?.prepMinutes ?? 15));
  const [minOrder, setMinOrder] = useState(initial?.minOrder ? String(initial.minOrder) : "");
  const [openTime, setOpenTime] = useState(initial?.openTime ?? "");
  const [closeTime, setCloseTime] = useState(initial?.closeTime ?? "");
  const [closedDays, setClosedDays] = useState<number[]>(initial?.closedDays ?? []);
  const [cover, setCover] = useState<string | undefined>(initial?.coverPhotoDataUrl);
  const [isOpen, setIsOpen] = useState(initial?.isOpen ?? true);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  function touch() { setError(""); }

  async function onCover(file: File) {
    try {
      setCover(await photoToDataUrl(file, 1200));
      touch();
    } catch {
      setError("ပုံကို ဖတ်လို့မရပါ။ တခြားပုံ ရွေးကြည့်ပါ");
    }
  }

  function submit() {
    if (!name.trim()) { setError("ဆိုင်နာမည် ထည့်ပေးပါ"); return; }
    if (!isValidShopWard(wardId, state.wards)) { setError("လက်ရှိရှိနေတဲ့ ရပ်ကွက်ကို ရွေးပေးပါ"); return; }
    const prepNum = Number(prep);
    if (!Number.isSafeInteger(prepNum) || prepNum < 0 || prepNum > 240) {
      setError("ပြင်ဆင်ချိန်ကို ၀–၂၄၀ မိနစ်အတွင်း ကိန်းပြည့်ဖြင့် ထည့်ပေးပါ"); return;
    }
    if (phone.trim() && !isValidMyanmarPhone(phone)) {
      setError("ဆိုင်ဖုန်းနံပါတ် မှန်အောင် ထည့်ပေးပါ (ဥပမာ 09123456789)"); return;
    }
    const minNum = minOrder.trim() === "" ? 0 : Number(minOrder);
    if (!Number.isSafeInteger(minNum) || minNum < 0) {
      setError("အနည်းဆုံး မှာယူမှုကို ကျပ်ပြည့်ကိန်းဂဏန်းဖြင့် မှန်အောင် ထည့်ပေးပါ"); return;
    }
    const hasOpen = openTime.trim() !== "";
    const hasClose = closeTime.trim() !== "";
    if (hasOpen !== hasClose) {
      setError("ဖွင့်ချိန်နဲ့ ပိတ်ချိန် နှစ်ခုလုံး ထည့်ပေးပါ — ဒါမှမဟုတ် နှစ်ခုလုံး အလွတ်ထားပါ"); return;
    }
    if (hasOpen && (parseTimeToMinutes(openTime) === null || parseTimeToMinutes(closeTime) === null)) {
      setError("အချိန်ကို 09:00 ပုံစံနဲ့ ထည့်ပေးပါ"); return;
    }
    if (hasOpen && openTime === closeTime) {
      setError("ဖွင့်ချိန်နဲ့ ပိတ်ချိန် မတူရပါမယ်"); return;
    }
    setError("");
    onSubmit({
      ...(initial ?? { id: uid("shop") }),
      id: initial?.id ?? uid("shop"),
      name: name.trim(), wardId, category, description: description.trim(),
      prepMinutes: prepNum, isOpen, isDemo: initial?.isDemo,
      phone: phone.trim() ? normalizePhone(phone) : undefined,
      address: address.trim() || undefined,
      landmark: landmark.trim() || undefined,
      openTime: hasOpen ? openTime : undefined,
      closeTime: hasClose ? closeTime : undefined,
      closedDays: closedDays.length ? [...closedDays].sort((a, b) => a - b) : undefined,
      minOrder: minNum > 0 ? minNum : undefined,
      coverPhotoDataUrl: cover,
      menuCategories: initial?.menuCategories,
    });
  }

  const groupTitle = "text-[14px] font-extrabold tracking-tight";

  return (
    <div className="space-y-3" data-testid="owner-settings">
      <section className="card-premium space-y-3 rounded-[16px] p-3.5" aria-label="ဆိုင်အချက်အလက်">
        <h3 className={groupTitle}>ဆိုင်အချက်အလက်</h3>
        <div>
          <span className="mb-1.5 block text-sm font-semibold tracking-wide text-ink/75">ဆိုင်ပုံ</span>
          {cover ? (
            <div className="relative overflow-hidden rounded-[16px] ring-1 ring-primary/25">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={cover} alt="ဆိုင်ပုံ" data-testid="shop-cover-preview" className="h-[140px] w-full object-cover" />
              <span className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/65 to-transparent" aria-hidden />
              <span className="absolute inset-x-3 bottom-2 truncate text-[15px] font-extrabold text-white drop-shadow-[0_1px_5px_rgba(0,0,0,0.6)]">
                {name.trim() || "ဆိုင်နာမည်"}
              </span>
            </div>
          ) : (
            <div className={`art ${artClass(category)} flex h-[104px] w-full flex-col items-center justify-center gap-1 rounded-[16px] text-white shadow`} aria-hidden>
              <span className="text-2xl font-extrabold drop-shadow">{(name.trim() || "ဆိုင်").slice(0, 1)}</span>
              <span className="text-xs font-bold text-white/90 drop-shadow">ပုံမရှိသေးပါ — အရောင်ကတ်နဲ့ ပြပါမယ်</span>
            </div>
          )}
          <p className="mt-1.5 text-[13px] leading-relaxed text-ink/55">
            Customer ဆိုင်စာရင်းမှာ ကတ်အပြည့် ဒီပုံ ပေါ်ပါမယ်။ အလျားရှည်တဲ့ ဆိုင်/အစားအစာ ပုံ တင်ရင် အလှဆုံးပါ။
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" className="hidden" aria-label="ဆိုင်ပုံ ရွေးရန်"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void onCover(f); e.target.value = ""; }} />
            <button type="button" data-testid="shop-cover-upload" onClick={() => fileRef.current?.click()}
              className="min-h-[44px] rounded-full bg-teal-soft px-5 font-bold text-teal ring-1 ring-primary/30 active:scale-[0.98]">
              {cover ? "ဆိုင်ပုံ ပြောင်းရန်" : "ဆိုင်ပုံ တင်ရန်"}
            </button>
            {cover && (
              <button type="button" data-testid="shop-cover-remove" onClick={() => { setCover(undefined); touch(); }}
                className="min-h-[44px] rounded-full px-5 font-semibold text-danger">ပုံ ဖယ်ရန်</button>
            )}
          </div>
        </div>
        <Field label="ဆိုင်နာမည်">
          <input data-testid="shop-name" value={name} onChange={(e) => { setName(e.target.value); touch(); }}
            className={inputCls} placeholder="ဥပမာ — ရွှေတောင် စားသောက်ဆိုင်" />
        </Field>
        <div>
          <span className="mb-1.5 block text-sm font-semibold tracking-wide text-ink/75">ဆိုင်တည်ရှိရာ ရပ်ကွက်</span>
          <div className="flex flex-wrap gap-1.5">
            {state.wards.map((w) => (
              <Chip key={w.id} active={wardId === w.id} onClick={() => { setWardId(w.id); touch(); }}>{w.name}</Chip>
            ))}
          </div>
        </div>
        <div>
          <span className="mb-1.5 block text-sm font-semibold tracking-wide text-ink/75">ဆိုင်အမျိုးအစား</span>
          <div className="flex flex-wrap gap-1.5">
            {shopCategories.map((c) => (
              <Chip key={c.id} testId={`shop-category-${c.name}`} active={category === c.name}
                onClick={() => { setCategory(c.name); touch(); }}>
                <span className="mr-1.5 inline-flex h-6 w-6 items-center justify-center rounded-full align-middle"
                  style={{ background: categoryColor(c.color).bg }} aria-hidden>
                  <CategoryIcon category={c.name} icon={c.icon} photoDataUrl={c.photoDataUrl} size={c.photoDataUrl ? 24 : 18} />
                </span>
                {c.name}
              </Chip>
            ))}
          </div>
          <p className="mt-1.5 text-[13px] text-ink/55">အမျိုးအစားတွေကို Admin က စီမံပါတယ်။</p>
        </div>
        <Field label="ဆိုင်အကြောင်း အကျဉ်း">
          <input value={description} onChange={(e) => { setDescription(e.target.value); touch(); }}
            className={inputCls} placeholder="ဘာတွေ ရနိုင်လဲ" />
        </Field>
        <Field label="ဆိုင်ဖုန်းနံပါတ်">
          <input data-testid="shop-phone" value={phone} onChange={(e) => { setPhone(e.target.value); touch(); }}
            className={inputCls} placeholder="09123456789" inputMode="tel" autoComplete="tel" />
        </Field>
        <Field label="ဆိုင်လိပ်စာ">
          <input data-testid="shop-address" value={address} onChange={(e) => { setAddress(e.target.value); touch(); }}
            className={inputCls} placeholder="လမ်း၊ ဆိုင်နံပါတ်" />
        </Field>
        <Field label="အနီးအနား အမှတ်အသား (မထည့်လည်းရ)">
          <input value={landmark} onChange={(e) => { setLandmark(e.target.value); touch(); }}
            className={inputCls} placeholder="ဥပမာ — ဈေးအနီး" />
        </Field>
      </section>

      <section className="card-premium space-y-3 rounded-[16px] p-3.5" aria-label="ဖွင့်ချိန်နှင့် မှာယူမှု">
        <h3 className={groupTitle}>ဖွင့်ချိန်နှင့် မှာယူမှု</h3>
        <div className="flex items-center justify-between gap-3 rounded-[14px] bg-white/70 p-3 ring-1 ring-primary/20">
          <span className="font-semibold">{isOpen ? "ဆိုင် ဖွင့်ထားသည်" : "ဆိုင် ပိတ်ထားသည်"}</span>
          <Toggle label="ဆိုင် ဖွင့်/ပိတ်" on={isOpen} onChange={(v) => { setIsOpen(v); touch(); }} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="ဖွင့်ချိန်">
            <input data-testid="shop-open-time" type="time" value={openTime}
              onChange={(e) => { setOpenTime(e.target.value); touch(); }} className={inputCls} />
          </Field>
          <Field label="ပိတ်ချိန်">
            <input data-testid="shop-close-time" type="time" value={closeTime}
              onChange={(e) => { setCloseTime(e.target.value); touch(); }} className={inputCls} />
          </Field>
        </div>
        <p className="-mt-1 text-[13px] leading-relaxed text-ink/55">
          အလွတ်ထားရင် ဖွင့်/ပိတ် ခလုတ်နဲ့ပဲ ထိန်းပါတယ်။ ညသန်းခေါင်ကျော် ဆိုင်ဆိုရင်
          ပိတ်ချိန်ကို မနက်ပိုင်း (ဥပမာ 02:00) ထားလို့ရပါတယ်။
          {(openTime || closeTime) && (
            <button type="button" onClick={() => { setOpenTime(""); setCloseTime(""); touch(); }}
              className="ml-1 min-h-[44px] font-extrabold text-teal underline decoration-primary/60 underline-offset-2">
              အချိန် ရှင်းရန်
            </button>
          )}
        </p>
        <div>
          <span className="mb-1.5 block text-sm font-semibold tracking-wide text-ink/75">ပိတ်ရက်များ</span>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAY_LABELS.map((label, day) => (
              <Chip key={day} testId={`shop-closed-day-${day}`} active={closedDays.includes(day)}
                onClick={() => {
                  setClosedDays(closedDays.includes(day)
                    ? closedDays.filter((d) => d !== day)
                    : [...closedDays, day]);
                  touch();
                }}>
                {label}
              </Chip>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="ပြင်ဆင်ချိန် (မိနစ်)">
            <input data-testid="shop-prep" value={prep} onChange={(e) => { setPrep(e.target.value); touch(); }}
              className={inputCls} inputMode="numeric" type="number" min={0} max={240} />
          </Field>
          <Field label="အနည်းဆုံး မှာယူမှု (ကျပ်)">
            <input data-testid="shop-min-order" value={minOrder} onChange={(e) => { setMinOrder(e.target.value); touch(); }}
              className={inputCls} inputMode="numeric" type="number" min={0} placeholder="မသတ်မှတ်ထားပါ" />
          </Field>
        </div>
        <p className="-mt-1 text-[13px] leading-relaxed text-ink/55">
          အနည်းဆုံး မှာယူမှုက အစားအစာ တန်ဖိုးပါ (ပို့ဆောင်ခ မပါပါ)။ အလွတ်ထားရင် မသတ်မှတ်ထားပါ။
        </p>
      </section>

      {error && <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 font-medium text-danger">{error}</p>}
      <PrimaryBtn testId="shop-save" onClick={submit}>{submitLabel}</PrimaryBtn>
    </div>
  );
}
