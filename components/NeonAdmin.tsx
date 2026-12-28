"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import type { AppState, Order } from "@/lib/types";
import { formatMMK } from "@/lib/logic";
import { STATUS_LABELS } from "@/lib/order-logic";
import {
  assignNeonAdminRider, createNeonAdminCategory, createNeonAdminWard,
  deleteNeonAdminCategory, deleteNeonAdminWard, getNeonAdminSettlement,
  listNeonAdminCategories, listNeonAdminRiders, listNeonAdminShops,
  listNeonAdminWards, markNeonAdminSettlement, reviewNeonAdminShop,
  updateNeonAdminCategory, updateNeonAdminWard, unassignNeonAdminRider, uploadNeonAdminCategoryImage,
  listNeonOwnerAdmins, listNeonOwnerAudit, appointNeonAdmin, revokeNeonAdmin,
  type NeonAdminCategory, type NeonAdminRider, type NeonAdminShop,
  type NeonAdminWard, type NeonSettlementReport, type NeonOwnerAdmin, type NeonOwnerAuditEvent,
} from "@/lib/neon-admin";
import { listNeonAdminOrders } from "@/lib/neon-orders";
import { EmptyState } from "./ui";
import { CATEGORY_COLOR_OPTIONS, CATEGORY_ICON_OPTIONS, categoryIconSymbol, categoryEditorInitialValues, categoryEditorPayload } from "@/lib/shop-categories";

type SetState = React.Dispatch<React.SetStateAction<AppState | null>>;
type Tab = "dashboard" | "orders" | "shops" | "riders" | "wards" | "categories" | "settlement" | "owner";
const TABS: [Tab, string][] = [
  ["dashboard", "ပင်မ"], ["orders", "Order"], ["shops", "ဆိုင်"], ["riders", "Rider"],
  ["wards", "ရပ်ကွက်"], ["categories", "အမျိုးအစား"], ["settlement", "ငွေရှင်း"], ["owner", "Owner / Admin"],
];
const STATUS_FILTERS = ["all", "pending", "accepted", "preparing", "ready", "assigned", "picked_up", "delivery_failed", "delivered", "rejected", "cancelled"];

function todayYangon() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Yangon" });
}
function errorText(error: unknown) {
  return error instanceof Error ? error.message : "လုပ်ဆောင်ချက် မအောင်မြင်ပါ။ ပြန်စစ်ပြီး ထပ်ကြိုးစားပါ။";
}
function Card({ children }: { children: React.ReactNode }) {
  return <section className="card-premium space-y-3 rounded-[16px] p-3.5">{children}</section>;
}
function ActionButton({ children, onClick, disabled = false, danger = false }: {
  children: React.ReactNode; onClick: () => void; disabled?: boolean; danger?: boolean;
}) {
  return <button type="button" disabled={disabled} onClick={onClick}
    className={`min-h-[44px] rounded-full px-4 text-sm font-extrabold ring-1 transition active:scale-[0.98] disabled:opacity-45 ${danger ? "bg-danger-soft text-danger ring-danger/25" : "bg-teal text-primary-pale ring-teal/30"}`}>
    {children}
  </button>;
}
function TextField({ value, onChange, placeholder, type = "text" }: {
  value: string; onChange: (value: string) => void; placeholder: string; type?: string;
}) {
  return <input value={value} onChange={(event) => onChange(event.target.value)} type={type}
    placeholder={placeholder} className="min-h-[46px] w-full rounded-xl bg-white px-3 text-sm text-ink ring-1 ring-primary/20 outline-none focus:ring-2 focus:ring-primary/50" />;
}

export function NeonAdmin({ state, setState, showToast, isAppOwner = false }: {
  state: AppState; setState: SetState; showToast: (message: string) => void; isAppOwner?: boolean;
}) {
  const [tab, setTab] = useState<Tab>("dashboard");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [ordersStatus, setOrdersStatus] = useState("all");
  const [hasMoreOrders, setHasMoreOrders] = useState(false);
  const [riders, setRiders] = useState<NeonAdminRider[]>([]);
  const [shops, setShops] = useState<NeonAdminShop[]>([]);
  const [pendingShopCount, setPendingShopCount] = useState(0);
  const [shopStatus, setShopStatus] = useState<"pending" | "approved" | "rejected" | "all">("pending");
  const [shopReasons, setShopReasons] = useState<Record<string, string>>({});
  const [shopView, setShopView] = useState<"list" | "detail">("list");
  const [selectedShopId, setSelectedShopId] = useState<string | null>(null);
  const [shopSearch, setShopSearch] = useState("");
  const [wards, setWards] = useState<NeonAdminWard[]>([]);
  const [categories, setCategories] = useState<NeonAdminCategory[]>([]);
  const [selectedRiders, setSelectedRiders] = useState<Record<string, string>>({});
  const [newWardName, setNewWardName] = useState("");
  const [newWardFee, setNewWardFee] = useState("1000");
  const [newWardMinutes, setNewWardMinutes] = useState("20");
  const [wardView, setWardView] = useState<"list" | "create" | "edit">("list");
  const [editingWardId, setEditingWardId] = useState<string | null>(null);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryIcon, setNewCategoryIcon] = useState("");
  const [newCategoryColor, setNewCategoryColor] = useState("sand");\n  const [categoryImageFile, setCategoryImageFile] = useState<File | null>(null);\n  const [categoryPhotoUrl, setCategoryPhotoUrl] = useState<string | null>(null);\n  const [categoryImagePreview, setCategoryImagePreview] = useState<string | null>(null);
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [categoryView, setCategoryView] = useState<"list" | "create" | "edit">("list");
  const [settlementDate, setSettlementDate] = useState(todayYangon);
  const [settlement, setSettlement] = useState<NeonSettlementReport | null>(null);
  const [deleteWardId, setDeleteWardId] = useState<string | null>(null);
  const [deleteCategoryId, setDeleteCategoryId] = useState<string | null>(null);
  const [ownerAdmins, setOwnerAdmins] = useState<NeonOwnerAdmin[]>([]);
  const [ownerAudit, setOwnerAudit] = useState<NeonOwnerAuditEvent[]>([]);
  const [newAdminEmail, setNewAdminEmail] = useState("");
  const [revokeAdminId, setRevokeAdminId] = useState<string | null>(null);

  const activeRiders = useMemo(() => riders.filter((rider) => rider.isActive && rider.isOnline), [riders]);
  useEffect(() => {
    if (state.orders.length > 0 && state.orders.length % 100 === 0 && state.orders.length < 10100) setHasMoreOrders(true);
  }, [state.orders.length]);
  const pendingOrders = state.orders.filter((order) => order.status === "pending").length;
  const unassignedReady = state.orders.filter((order) => order.status === "ready" && !order.riderId).length;
  const failedOrders = state.orders.filter((order) => order.status === "delivery_failed").length;
  const deliveredToday = state.orders.filter((order) => order.status === "delivered" && order.deliveredAt
    && new Date(order.deliveredAt).toLocaleDateString("en-CA", { timeZone: "Asia/Yangon" }) === todayYangon()).length;

  async function refreshOrders() {
    const targetCount = Math.max(100, state.orders.length);
    const orders: Order[] = [];
    for (let offset = 0; offset < targetCount; offset += 100) {
      const page = await listNeonAdminOrders("all", offset);
      orders.push(...page);
      if (page.length < 100) break;
    }
    setState((current) => current ? { ...current, orders } : current);
    setHasMoreOrders(orders.length >= targetCount && orders.length > 0 && orders.length % 100 === 0 && orders.length < 10100);
  }
  async function loadMoreOrders() {
    const offset = state.orders.length;
    if (offset > 10000) { setHasMoreOrders(false); return; }
    const page = await listNeonAdminOrders("all", offset);
    setState((current) => current ? { ...current, orders: [...current.orders, ...page] } : current);
    setHasMoreOrders(page.length === 100 && offset < 10000);
  }
  async function refreshRiders() { setRiders(await listNeonAdminRiders()); }
  async function refreshShops(status = shopStatus) { setShops(await listNeonAdminShops(status)); }
  async function refreshPendingShopCount() { setPendingShopCount((await listNeonAdminShops("pending")).length); }
  async function refreshWards() { setWards(await listNeonAdminWards()); }
  async function refreshCategories() { setCategories(await listNeonAdminCategories()); }
  async function refreshSettlement(date = settlementDate) { setSettlement(await getNeonAdminSettlement(date)); }
  async function refreshOwnerAdmins() { setOwnerAdmins(await listNeonOwnerAdmins()); }
  async function refreshOwnerAudit() { setOwnerAudit(await listNeonOwnerAudit()); }

  const loadedTabs = useRef(new Set<Tab>());
  const [loadingTab, setLoadingTab] = useState<Tab | null>(null);

  // Fetch only the data needed by the selected section. Dashboard keeps its
  // two summary dependencies; management data is deferred until its tab opens.
  useEffect(() => {
    if (loadedTabs.current.has(tab)) return;
    let alive = true;
    let succeeded = false;
    setLoadingTab(tab);
    void (async () => {
      try {
        switch (tab) {
          case "dashboard": {
            const [nextRiders, pendingShops] = await Promise.all([
              listNeonAdminRiders(),
              listNeonAdminShops("pending"),
            ]);
            if (!alive) return;
            setRiders(nextRiders);
            setShops(pendingShops);
            setPendingShopCount(pendingShops.length);
            break;
          }
          case "shops": {
            const rows = await listNeonAdminShops(shopStatus);
            if (!alive) return;
            setShops(rows);
            if (shopStatus === "pending") setPendingShopCount(rows.length);
            break;
          }
          case "riders": {
            const rows = await listNeonAdminRiders();
            if (!alive) return;
            setRiders(rows);
            break;
          }
          case "wards": {
            const rows = await listNeonAdminWards();
            if (!alive) return;
            setWards(rows);
            break;
          }
          case "categories": {
            const rows = await listNeonAdminCategories();
            if (!alive) return;
            setCategories(rows);
            break;
          }
          case "owner": {
            if (!isAppOwner) break;
            const [admins, audit] = await Promise.all([
              listNeonOwnerAdmins(),
              listNeonOwnerAudit(),
            ]);
            if (!alive) return;
            setOwnerAdmins(admins);
            setOwnerAudit(audit);
            break;
          }
          case "orders":
          case "settlement":
            // Orders are loaded by the authenticated Owner shell; settlement
            // remains explicit-submit so changing tabs never triggers a report.
            break;
        }
        succeeded = true;
      } catch (cause) {
        if (alive) setError(errorText(cause));
      } finally {
        if (alive) {
          if (succeeded) loadedTabs.current.add(tab);
          setLoadingTab(null);
        }
      }
    })();
    return () => { alive = false; };
  }, [tab, isAppOwner, shopStatus]);

  async function runAction(key: string, action: () => Promise<void>, successMessage: string) {
    setBusy(key);
    setError("");
    try {
      await action();
      showToast(successMessage);
    } catch (cause) {
      setError(errorText(cause));
      showToast("Server လုပ်ဆောင်ချက် မအောင်မြင်ပါ");
    } finally {
      setBusy("");
    }
  }

  async function assign(order: Order) {
    const riderId = selectedRiders[order.id];
    if (!riderId) { showToast("Online ဖြစ်နေသော Rider ကို ရွေးပေးပါ"); return; }
    await runAction(`assign-${order.id}`, async () => {
      await assignNeonAdminRider(order.id, riderId);
      await Promise.all([refreshOrders(), refreshRiders()]);
    }, `Order ${order.code} ကို Rider ထံ Server မှ ပေးပြီးပါပြီ`);
  }
  async function unassign(order: Order) {
    await runAction(`unassign-${order.id}`, async () => {
      await unassignNeonAdminRider(order.id);
      await refreshOrders();
    }, `Order ${order.code} ကို Rider မှ ပြန်ဖြုတ်ပြီးပါပြီ`);
  }
  async function moderateShop(shop: NeonAdminShop, action: "approve" | "reject" | "suspend" | "reactivate") {
    const reason = shopReasons[shop.id]?.trim();
    if ((action === "reject" || action === "suspend") && !reason) {
      showToast("အကြောင်းရင်း ထည့်ပေးပါ"); return;
    }
    await runAction(`shop-${shop.id}`, async () => {
      await reviewNeonAdminShop(shop.id, action, reason);
      await Promise.all([refreshShops(), refreshPendingShopCount()]);
    }, "ဆိုင်အခြေအနေကို Server မှ အတည်ပြုပြီးပါပြီ");
  }

  const orderList = ordersStatus === "all" ? state.orders : state.orders.filter((order) => order.status === ordersStatus);
  const visibleShops = shops.filter((shop) => `${shop.name} ${shop.phone} ${shop.address}`.toLocaleLowerCase().includes(shopSearch.trim().toLocaleLowerCase()));
  const selectedShop = shops.find((shop) => shop.id === selectedShopId) ?? null;
  const visibleTabs = isAppOwner ? TABS : TABS.filter(([value]) => value !== "owner");
  const tabLabel = visibleTabs.find(([value]) => value === tab)?.[1] ?? "စီမံခန့်ခွဲမှု";

  return (
    <div className="rise space-y-3" data-testid="neon-admin">
      <nav className="grid grid-cols-4 gap-2 rounded-2xl bg-teal p-2 shadow-lg xl:grid-cols-8" role="tablist" aria-label="Admin အပိုင်းများ">
        {visibleTabs.map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={tab === value}
            data-testid={`neon-admin-tab-${value}`} onClick={() => setTab(value)}
            className={`flex min-h-[66px] min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-1.5 py-2 text-center text-xs font-extrabold transition-colors ${tab === value ? "primary-grad text-primary-ink shadow-primary" : "text-white/80 hover:bg-white/10"}`}>
            <span aria-hidden="true" className="text-lg leading-none">{({ dashboard: "📊", orders: "🧾", shops: "🏪", riders: "🛵", wards: "📍", categories: "🍽️", settlement: "💰", owner: "🛡️" } as Record<Tab, string>)[value]}</span>
            <span className="leading-tight">{label}{value === "shops" && pendingShopCount ? ` · ${pendingShopCount}` : ""}</span>
          </button>
        ))}
      </nav>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[17px] font-extrabold">{tabLabel} · Server Admin</h2>
        <span className="rounded-full bg-success-soft px-3 py-1 text-xs font-bold text-success">Neon</span>
      </div>
      {error && <p role="alert" className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm font-semibold text-danger">{error}</p>}
      {loadingTab === tab && <p role="status" className="rounded-xl bg-white/75 px-3 py-2 text-sm text-ink/60">အချက်အလက်များ ဖတ်နေပါသည်…</p>}

      {tab === "dashboard" && (
        <div className="space-y-3">
          <Card>
            <h3 className="font-extrabold">လက်ရှိလုပ်ငန်းအခြေအနေ</h3>
            <p className="text-xs text-ink/50">Dashboard Order အရေအတွက်သည် လက်ရှိဖတ်ထားသော Order များအပေါ် အခြေခံသည်။ ငွေရှင်းစာရင်းသည် Server aggregate ဖြစ်သည်။</p>
            <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
              {[["ဖတ်ထားသော Order", state.orders.length], ["စောင့်နေ", pendingOrders], ["Rider မပေးရသေး", unassignedReady], ["ပို့မရခဲ့", failedOrders], ["ဒီနေ့ ပို့ပြီး", deliveredToday], ["Online Rider", activeRiders.length], ["ဆိုင်လျှောက်ထား", pendingShopCount]].map(([label, value]) => (
                <div key={String(label)} className="rounded-xl bg-white/70 px-2 py-3 ring-1 ring-primary/15">
                  <p className="text-xl font-extrabold">{value}</p><p className="text-xs font-semibold text-ink/55">{label}</p>
                </div>
              ))}
            </div>
            <p className="text-xs text-ink/55">အချက်အလက်များကို Neon Backend မှဖတ်ထားသည်။</p>
          </Card>
          <div className="grid grid-cols-2 gap-2">
            <ActionButton onClick={() => setTab("orders")}>Order စီမံရန်</ActionButton>
            <ActionButton onClick={() => setTab("shops")}>ဆိုင်လျှောက်ထားမှု</ActionButton>
            <ActionButton onClick={() => setTab("riders")}>Rider များ</ActionButton>
            <ActionButton onClick={() => setTab("settlement")}>ငွေရှင်းစာရင်း</ActionButton>
          </div>
        </div>
      )}

      {tab === "orders" && (
        <div className="space-y-3">
          <div className="flex gap-2">
            <select value={ordersStatus} onChange={(event) => setOrdersStatus(event.target.value)} className="min-h-[46px] flex-1 rounded-xl bg-white px-3 text-sm ring-1 ring-primary/20">
              {STATUS_FILTERS.map((value) => <option key={value} value={value}>{value === "all" ? "Order အားလုံး" : STATUS_LABELS[value as keyof typeof STATUS_LABELS] ?? value}</option>)}
            </select>
            <ActionButton disabled={Boolean(busy)} onClick={() => void runAction("orders-refresh", refreshOrders, "Order စာရင်း ပြန်ဖတ်ပြီးပါပြီ")}>ပြန်ဖတ်</ActionButton>
          </div>
          {orderList.length === 0 && <EmptyState title="Order မတွေ့ပါ" body="ရွေးထားသော အခြေအနေတွင် Order မရှိသေးပါ။" />}
          <p className="text-xs text-ink/50">နောက်ဆုံးဖတ်ထားသော Order များကို အရင်ပြထားသည်။ စာရင်းအပြည့်အတွက် အောက်တွင် ထပ်ဖတ်နိုင်သည်။</p>
          {orderList.map((order) => {
            const assignable = ["ready", "assigned", "delivery_failed"].includes(order.status);
            const selected = selectedRiders[order.id] ?? "";
            return (
              <Card key={order.id}>
                <div className="flex items-start justify-between gap-2">
                  <div><p className="font-extrabold">{order.code} · {order.shopName}</p><p className="text-xs text-ink/55">{order.customerName} · {order.phone}</p></div>
                  <span className="rounded-full bg-primary-soft px-2.5 py-1 text-xs font-bold text-teal">{STATUS_LABELS[order.status]}</span>
                </div>
                <p className="text-sm">{order.wardName} · {order.address}{order.landmark ? ` (${order.landmark})` : ""}</p>
                <div className="space-y-1 rounded-xl bg-white/65 p-2 text-sm">
                  {order.items.map((item, index) => <p key={`${order.id}-${index}`}>{item.name}{item.option ? ` (${item.option})` : ""} × {item.qty} · {formatMMK(item.unitPrice * item.qty)}</p>)}
                </div>
                <div className="flex items-center justify-between text-sm"><span>စုစုပေါင်း</span><b>{formatMMK(order.total)}</b></div>
                <p className="text-xs text-ink/55">Rider: {order.riderName || "မပေးရသေး"}{order.riderPhone ? ` · ${order.riderPhone}` : ""}</p>
                {assignable && (
                  <div className="flex flex-wrap gap-2">
                    <select value={selected} onChange={(event) => setSelectedRiders((current) => ({ ...current, [order.id]: event.target.value }))}
                      className="min-h-[44px] min-w-0 flex-1 rounded-xl bg-white px-3 text-sm ring-1 ring-primary/20">
                      <option value="">Online Rider ရွေးရန်</option>
                      {activeRiders.map((rider) => <option key={rider.id} value={rider.id}>{rider.name} · {rider.phone}</option>)}
                    </select>
                    <ActionButton disabled={!selected || Boolean(busy)} onClick={() => void assign(order)}>ပေးမည်</ActionButton>
                    {order.status === "assigned" && <ActionButton danger disabled={Boolean(busy)} onClick={() => void unassign(order)}>ပြန်ဖြုတ်</ActionButton>}
                  </div>
                )}
              </Card>
            );
          })}
          {hasMoreOrders && <ActionButton disabled={Boolean(busy)} onClick={() => void runAction("orders-more", loadMoreOrders, "Order နောက်ထပ် 100 ခု ဖတ်ပြီးပါပြီ")}>နောက်ထပ် Order 100 ခု ဖတ်ရန်</ActionButton>}
        </div>
      )}

      {tab === "shops" && (
        <div className="space-y-3">
          {shopView === "list" ? (
            <>
              <div className="space-y-2">
                <select value={shopStatus} onChange={(event) => {
                  const value = event.target.value as typeof shopStatus;
                  setShopStatus(value);
                  setShopView("list");
                  setSelectedShopId(null);
                  void runAction("shops-refresh", () => refreshShops(value), "ဆိုင်စာရင်း ပြန်ဖတ်ပြီးပါပြီ");
                }} className="min-h-[46px] w-full rounded-xl bg-white px-3 text-sm ring-1 ring-primary/20">
                  <option value="pending">အတည်ပြုရန် စောင့်နေ</option><option value="approved">အတည်ပြုပြီး</option><option value="rejected">ငြင်းထား</option><option value="all">အားလုံး</option>
                </select>
                <TextField value={shopSearch} onChange={setShopSearch} placeholder="ဆိုင်အမည်၊ ဖုန်း၊ လိပ်စာဖြင့် ရှာရန်" />
                <p className="text-xs text-ink/55">ပြသနေသော ဆိုင် {visibleShops.length} ခု · စုစုပေါင်းဖတ်ထားသည် {shops.length} ခု</p>
              </div>
              {visibleShops.length === 0 && <EmptyState title="ဆိုင်မတွေ့ပါ" body={shopSearch.trim() ? "ရှာဖွေမှုနှင့် ကိုက်ညီသော ဆိုင်မရှိပါ။" : "ရွေးထားသော အခြေအနေတွင် ဆိုင်မရှိသေးပါ။"} />}
              <div className="grid gap-3 md:grid-cols-2">
                {visibleShops.map((shop) => (
                  <Card key={shop.id}>
                    <div className="flex items-start justify-between gap-2"><b>{shop.name}</b><span className="text-xs font-bold text-teal">{shop.approvalStatus}{shop.isSuspended ? " · suspended" : ""}</span></div>
                    <p className="text-sm">{shop.phone}</p>
                    <p className="text-xs text-ink/55">{shop.address}</p>
                    <ActionButton onClick={() => { setSelectedShopId(shop.id); setShopView("detail"); }}>အသေးစိတ် ကြည့်ရန်</ActionButton>
                  </Card>
                ))}
              </div>
            </>
          ) : selectedShop ? (
            <Card>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-extrabold">ဆိုင်အသေးစိတ်</h3>
                <ActionButton onClick={() => { setShopView("list"); setSelectedShopId(null); }}>← စာရင်းသို့</ActionButton>
              </div>
              <div className="space-y-2 rounded-xl bg-white/70 p-3">
                <div className="flex items-start justify-between gap-2"><b>{selectedShop.name}</b><span className="text-xs font-bold text-teal">{selectedShop.approvalStatus}{selectedShop.isSuspended ? " · suspended" : ""}</span></div>
                <p className="text-sm">{selectedShop.description || "ဆိုင်အကြောင်း မထည့်ရသေးပါ။"}</p>
                <p className="text-sm">ဖုန်း: {selectedShop.phone}</p>
                <p className="text-sm">လိပ်စာ: {selectedShop.address}</p>
                <p className="text-sm">အနီးဆုံးအမှတ်အသား: {selectedShop.landmark || "မရှိ"}</p>
                <p className="text-sm">ရပ်ကွက်: {selectedShop.wardId} · Category: {selectedShop.categoryId ?? "မသတ်မှတ်ရသေး"}</p>
                <p className="text-sm">ပြင်ဆင်ချိန်: {selectedShop.prepMinutes} မိနစ် · အနည်းဆုံးမှာယူမှု: {formatMMK(selectedShop.minOrderMmk)}</p>
                <p className="text-sm">ဆိုင်ဖွင့်: {selectedShop.isOpen ? "ဖွင့်" : "ပိတ်"} · ဆိုင်းငံ့: {selectedShop.isSuspended ? "ဟုတ်" : "မဟုတ်"}</p>
                {selectedShop.rejectionReason && <p className="text-sm text-danger">ငြင်းပယ်ရသည့်အကြောင်း: {selectedShop.rejectionReason}</p>}
                {selectedShop.suspendReason && <p className="text-sm text-danger">ရပ်ဆိုင်းရသည့်အကြောင်း: {selectedShop.suspendReason}</p>}
                {selectedShop.appliedAt && <p className="text-xs text-ink/55">လျှောက်ထားချိန်: {new Date(selectedShop.appliedAt).toLocaleString("my-MM", { timeZone: "Asia/Yangon" })}</p>}
              </div>
              {(selectedShop.approvalStatus === "pending" || selectedShop.approvalStatus === "approved") && (
                <TextField value={shopReasons[selectedShop.id] ?? ""} onChange={(value) => setShopReasons((current) => ({ ...current, [selectedShop.id]: value }))}
                  placeholder="ငြင်းပယ်/ရပ်ဆိုင်းရသည့် အကြောင်းရင်း" />
              )}
              <div className="flex flex-wrap gap-2">
                {selectedShop.approvalStatus === "pending" && <>
                  <ActionButton disabled={Boolean(busy)} onClick={() => void moderateShop(selectedShop, "approve")}>အတည်ပြုမည်</ActionButton>
                  <ActionButton danger disabled={Boolean(busy)} onClick={() => void moderateShop(selectedShop, "reject")}>ငြင်းမည်</ActionButton>
                </>}
                {selectedShop.approvalStatus === "approved" && !selectedShop.isSuspended && <ActionButton danger disabled={Boolean(busy)} onClick={() => void moderateShop(selectedShop, "suspend")}>ယာယီရပ်မည်</ActionButton>}
                {selectedShop.isSuspended && <ActionButton disabled={Boolean(busy)} onClick={() => void moderateShop(selectedShop, "reactivate")}>ပြန်ဖွင့်မည်</ActionButton>}
              </div>
            </Card>
          ) : (
            <EmptyState title="ဆိုင်အချက်အလက် မတွေ့ပါ" body="စာရင်းသို့ ပြန်သွားပြီး ထပ်ရွေးပါ။" />
          )}
        </div>
      )}

      {tab === "riders" && (
        <div className="space-y-3 md:grid md:grid-cols-2 md:items-start md:gap-4 md:space-y-0">
          <p className="rounded-xl bg-primary-soft p-3 text-sm text-teal">Rider account/resource များကို သီးခြား Admin provisioning ဖြင့်သာ ဖန်တီး/ပြင်ဆင်သည်။ App မှ self-register သို့မဟုတ် role ပြောင်းခြင်း မပြုနိုင်ပါ။</p>
          <ActionButton disabled={Boolean(busy)} onClick={() => void runAction("riders-refresh", refreshRiders, "Rider စာရင်း ပြန်ဖတ်ပြီးပါပြီ")}>Rider စာရင်း ပြန်ဖတ်</ActionButton>
          {riders.length === 0 && <EmptyState title="Rider မရှိသေးပါ" body="Admin က provision လုပ်ထားသော Rider resource မရှိသေးပါ။" />}
          {riders.map((rider) => (
            <Card key={rider.id}>
              <div className="flex items-center justify-between gap-2"><b>{rider.name}</b><span className={`text-xs font-bold ${rider.isActive && rider.isOnline ? "text-success" : "text-ink/55"}`}>{!rider.isActive ? "Inactive" : rider.isOnline ? "Online" : "Offline"}</span></div>
              <p className="text-sm">{rider.phone} · {rider.vehicleNote || "ယာဉ် မသတ်မှတ်ရသေး"}</p>
            </Card>
          ))}
        </div>
      )}

      {tab === "wards" && (
        <div className="space-y-3">
          {wardView === "list" ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm text-ink/55">{wards.length} ခု · ရပ်ကွက်စာရင်း</p>
                <ActionButton onClick={() => {
                  setEditingWardId(null); setNewWardName(""); setNewWardFee("1000"); setNewWardMinutes("20"); setWardView("create");
                }}>＋ ရပ်ကွက်အသစ်</ActionButton>
              </div>
              {wards.length === 0 && <EmptyState title="ရပ်ကွက် မရှိသေးပါ" body="ရပ်ကွက်အသစ် ထည့်နိုင်ပါသည်။" />}
              {wards.map((ward) => (
                <Card key={ward.id}>
                  <div className="flex items-center justify-between gap-2"><b>{ward.name}</b><span className="text-xs text-ink/55">{ward.isActive ? "Active" : "Inactive"}</span></div>
                  <p className="text-sm">ပို့ခ {formatMMK(ward.deliveryFeeMmk)} · {ward.deliveryMinutes} မိနစ်</p>
                  <div className="flex flex-wrap gap-2">
                    <ActionButton disabled={Boolean(busy)} onClick={() => {
                      setEditingWardId(ward.id); setNewWardName(ward.name);
                      setNewWardFee(String(ward.deliveryFeeMmk)); setNewWardMinutes(String(ward.deliveryMinutes)); setWardView("edit");
                    }}>ပြင်ဆင်ရန်</ActionButton>
                    <ActionButton disabled={Boolean(busy)} onClick={() => void runAction(`ward-${ward.id}`, async () => {
                      await updateNeonAdminWard(ward.id, { isActive: !ward.isActive }); await refreshWards();
                    }, "ရပ်ကွက်အခြေအနေ ပြောင်းပြီးပါပြီ")}>{ward.isActive ? "ပိတ်မည်" : "ဖွင့်မည်"}</ActionButton>
                    {deleteWardId === ward.id ? <>
                      <ActionButton danger disabled={Boolean(busy)} onClick={() => void runAction(`ward-delete-${ward.id}`, async () => {
                        await deleteNeonAdminWard(ward.id); setDeleteWardId(null); await refreshWards();
                      }, "ရပ်ကွက် ဖျက်ပြီးပါပြီ")}>ဖျက်ရန် အတည်ပြု</ActionButton>
                      <ActionButton onClick={() => setDeleteWardId(null)}>မဖျက်တော့</ActionButton>
                    </> : <ActionButton danger onClick={() => setDeleteWardId(ward.id)}>ဖျက်ရန်</ActionButton>}
                  </div>
                </Card>
              ))}
            </>
          ) : (
            <Card>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-extrabold">{wardView === "edit" ? "ရပ်ကွက် ပြင်ဆင်ရန်" : "ရပ်ကွက် အသစ်ထည့်ရန်"}</h3>
                <ActionButton onClick={() => { setWardView("list"); setEditingWardId(null); }}>← စာရင်းသို့</ActionButton>
              </div>
              <TextField value={newWardName} onChange={setNewWardName} placeholder="ရပ်ကွက်အမည်" />
              <div className="grid grid-cols-2 gap-2">
                <TextField type="number" value={newWardFee} onChange={setNewWardFee} placeholder="ပို့ခ (ကျပ်)" />
                <TextField type="number" value={newWardMinutes} onChange={setNewWardMinutes} placeholder="မိနစ်" />
              </div>
              <ActionButton disabled={!newWardName.trim() || !newWardFee.trim() || !Number.isFinite(Number(newWardFee)) || Number(newWardFee) < 0 || !Number.isInteger(Number(newWardMinutes)) || Number(newWardMinutes) < 1 || Boolean(busy)}
                onClick={() => void runAction(wardView === "edit" ? `ward-update-${editingWardId}` : "ward-create", async () => {
                  const payload = { name: newWardName.trim(), deliveryFeeMmk: Number(newWardFee), deliveryMinutes: Number(newWardMinutes) };
                  if (wardView === "edit" && editingWardId) await updateNeonAdminWard(editingWardId, payload);
                  else await createNeonAdminWard(payload);
                  setNewWardName(""); setNewWardFee("1000"); setNewWardMinutes("20"); setEditingWardId(null); setWardView("list");
                  await refreshWards();
                }, wardView === "edit" ? "ရပ်ကွက် ပြင်ဆင်ပြီးပါပြီ" : "ရပ်ကွက် အသစ်ကို သိမ်းပြီးပါပြီ")}>{wardView === "edit" ? "ပြင်ဆင်မှု သိမ်းမည်" : "သိမ်းမည်"}</ActionButton>
            </Card>
          )}
        </div>
      )}
 
      {tab === "categories" && (
        <div className="space-y-3">
          {categoryView === "list" ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm text-ink/55">{categories.length} ခု · အမျိုးအစားစာရင်း</p>
                <ActionButton onClick={() => {
                  setEditingCategoryId(null); setNewCategoryName(""); setNewCategoryIcon(""); setNewCategoryColor("sand"); setCategoryImageFile(null); setCategoryPhotoUrl(null); setCategoryImagePreview(null); setCategoryView("create");
                }}>＋ အသစ်ထည့်ရန်</ActionButton>
              </div>
              {categories.length === 0 && <EmptyState title="အမျိုးအစား မရှိသေးပါ" body="အမျိုးအစားအသစ် ထည့်နိုင်ပါသည်။" />}
            </> 
          ) : (
          <Card>
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-extrabold">{categoryView === "edit" ? "အမျိုးအစား ပြင်ဆင်ရန်" : "အမျိုးအစား အသစ်ထည့်ရန်"}</h3>
              <ActionButton onClick={() => { setCategoryView("list"); setEditingCategoryId(null); }}>← စာရင်းသို့</ActionButton>
            </div>
            <label className="block space-y-1 text-sm font-semibold">
              <span>အမျိုးအစားအမည်</span>
              <TextField value={newCategoryName} onChange={setNewCategoryName} placeholder="ဥပမာ - မြန်မာစာ၊ အကင်၊ ကော်ဖီ" />
            </label>
            <div className="space-y-2">
              <label className="block space-y-1 text-sm font-bold" htmlFor="category-image-upload">
                <span>ကိုယ်ပိုင်ပုံ Upload (JPG / PNG / WebP · 5 MB အောက်)</span>
                <input id="category-image-upload" type="file" accept="image/jpeg,image/png,image/webp"
                  className="block min-h-[44px] w-full rounded-xl bg-white p-2 text-sm ring-1 ring-primary/20"
                  onChange={(event) => {
                    const file = event.target.files?.[0] ?? null;
                    if (!file) return;
                    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size < 1 || file.size > 5 * 1024 * 1024) {
                      event.currentTarget.value = "";
                      setError("JPG, PNG သို့မဟုတ် WebP ပုံ 5 MB အောက်သာ ရွေးပါ");
                      return;
                    }
                    setError("");
                    setCategoryImageFile(file);
                    const reader = new FileReader();
                    reader.onload = () => setCategoryImagePreview(typeof reader.result === "string" ? reader.result : null);
                    reader.onerror = () => setError("ပုံ Preview ဖတ်မရပါ။ ထပ်ရွေးပါ။");
                    reader.readAsDataURL(file);
                  }} />
              </label>
              {(categoryImagePreview || categoryPhotoUrl) && (
                <div className="flex items-center gap-3">
                  <img src={categoryImagePreview || categoryPhotoUrl || ""} alt="အမျိုးအစားပုံ Preview"
                    className="h-20 w-20 shrink-0 rounded-full border-2 border-primary/20 object-cover" />
                  <div className="min-w-0 flex-1 text-xs text-ink/60">
                    <p className="font-semibold">{categoryImageFile ? categoryImageFile.name : "လက်ရှိသိမ်းထားသောပုံ"}</p>
                    {categoryImageFile && <p>{(categoryImageFile.size / 1024).toFixed(0)} KB · သိမ်းချိန်တွင် Upload လုပ်မည်</p>}
                  </div>
                  <ActionButton onClick={() => {
                    setCategoryImageFile(null); setCategoryPhotoUrl(null); setCategoryImagePreview(null);
                    const input = document.getElementById("category-image-upload") as HTMLInputElement | null;
                    if (input) input.value = "";
                  }}>ပုံဖယ်ရှား</ActionButton>
                </div>
              )}
              <p className="text-xs text-ink/55">ကိုယ်ပိုင်ပုံမရွေးထားပါက အောက်ပါ System Icon ကို အသုံးပြုပါမည်။</p>
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-bold">ပုံသင်္ကေတ ရွေးပါ</legend>
              <p className="text-xs text-ink/55">ပုံလေးကို နှိပ်ရွေးရုံပါပဲ။ မရွေးထားပါက အမျိုးအစားအမည်အလိုက် စနစ်က အလိုအလျောက် ရွေးပေးပါမယ်။</p>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {CATEGORY_ICON_OPTIONS.map((option) => (
                  <button key={option.key} type="button" aria-pressed={newCategoryIcon === option.key}
                    onClick={() => setNewCategoryIcon(option.key)}
                    className={`flex min-h-[68px] flex-col items-center justify-center gap-1 rounded-xl px-2 py-2 text-xs font-semibold ring-2 transition ${newCategoryIcon === option.key ? "bg-primary-soft ring-teal text-teal" : "bg-white ring-primary/10 text-ink"}`}>
                    <span aria-hidden="true" className="text-2xl">{categoryIconSymbol(option.key)}</span>
                    <span>{option.label}</span>
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset className="space-y-2">
              <legend className="text-sm font-bold">အရောင် ရွေးပါ</legend>
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
                {CATEGORY_COLOR_OPTIONS.map((option) => (
                  <button key={option.key} type="button" aria-pressed={newCategoryColor === option.key}
                    onClick={() => setNewCategoryColor(option.key)}
                    className={`flex min-h-[66px] flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-xs font-semibold ring-2 transition ${newCategoryColor === option.key ? "ring-teal" : "ring-transparent"}`}>
                    <span aria-hidden="true" className="h-7 w-7 rounded-full border border-black/10" style={{ backgroundColor: option.bg }} />
                    <span>{option.label}</span>
                  </button>
                ))}
              </div>
            </fieldset>
            <div className="flex flex-wrap gap-2">
              <ActionButton disabled={!newCategoryName.trim() || Boolean(busy)} onClick={() => void runAction(editingCategoryId ? `category-update-${editingCategoryId}` : "category-create", async () => {
                const uploaded = categoryImageFile ? await uploadNeonAdminCategoryImage(categoryImageFile) : null;
                const payload = { ...categoryEditorPayload(newCategoryName, newCategoryIcon, newCategoryColor), photoUrl: uploaded?.photoUrl ?? categoryPhotoUrl };
                if (editingCategoryId) {
                  await updateNeonAdminCategory(editingCategoryId, payload);
                } else {
                  await createNeonAdminCategory(payload);
                }
                setNewCategoryName(""); setNewCategoryIcon(""); setNewCategoryColor("sand");
                setCategoryImageFile(null); setCategoryPhotoUrl(null); setCategoryImagePreview(null);
                setEditingCategoryId(null); setCategoryView("list");
                await refreshCategories();
              }, editingCategoryId ? "အမျိုးအစား ပြင်ဆင်ပြီးပါပြီ" : "အမျိုးအစား အသစ်ကို သိမ်းပြီးပါပြီ")}>{editingCategoryId ? "ပြင်ဆင်မှု သိမ်းမည်" : "ထည့်မည်"}</ActionButton>
              {editingCategoryId && <ActionButton onClick={() => {
                setEditingCategoryId(null); setNewCategoryName(""); setNewCategoryIcon(""); setNewCategoryColor("sand"); setCategoryImageFile(null); setCategoryPhotoUrl(null); setCategoryImagePreview(null); setCategoryView("list");
              }}>မလုပ်တော့</ActionButton>}
            </div>
          </Card>
          )}
          {categoryView === "list" && categories.map((category) => (
            <Card key={category.id}>
              <div className="flex items-center justify-between gap-2"><b>{category.name}</b><span className="text-xs text-ink/55">{category.isVisible ? "Visible" : "Hidden"}</span></div>
              <div className="flex items-center gap-2 text-xs text-ink/65">
                {category.photoUrl ? (
                  <img src={category.photoUrl} alt={`${category.name} ပုံ`} loading="lazy"
                    className="h-10 w-10 shrink-0 rounded-full border border-primary/15 object-cover" />
                ) : (
                  <span aria-hidden="true" className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-lg" style={{ backgroundColor: CATEGORY_COLOR_OPTIONS.find((option) => option.key === category.color)?.bg ?? "#fbe3a1" }}>
                    {categoryIconSymbol(category.icon)}
                  </span>
                )}
                <span>{CATEGORY_ICON_OPTIONS.find((option) => option.key === category.icon)?.label ?? "ပုံသင်္ကေတ"} · {CATEGORY_COLOR_OPTIONS.find((option) => option.key === category.color)?.label ?? "မူလအရောင်"} · {category.isActive ? "Active" : "Inactive"}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <ActionButton disabled={Boolean(busy)} onClick={() => {
                  const initial = categoryEditorInitialValues(category);
                  setEditingCategoryId(category.id); setNewCategoryName(initial.name);
                  setNewCategoryIcon(initial.icon); setNewCategoryColor(initial.color); setCategoryImageFile(null); setCategoryPhotoUrl(category.photoUrl); setCategoryImagePreview(null); setCategoryView("edit");
                }}>ပြင်ဆင်ရန်</ActionButton>
                <ActionButton disabled={Boolean(busy)} onClick={() => void runAction(`category-${category.id}`, async () => {
                  await updateNeonAdminCategory(category.id, { isVisible: !category.isVisible }); await refreshCategories();
                }, "အမျိုးအစား မြင်နိုင်မှု ပြောင်းပြီးပါပြီ")}>{category.isVisible ? "ဖျောက်မည်" : "ပြမည်"}</ActionButton>
                <ActionButton disabled={Boolean(busy)} onClick={() => void runAction(`category-active-${category.id}`, async () => {
                  await updateNeonAdminCategory(category.id, { isActive: !category.isActive }); await refreshCategories();
                }, "အမျိုးအစား Active အခြေအနေ ပြောင်းပြီးပါပြီ")}>{category.isActive ? "ပိတ်မည်" : "ဖွင့်မည်"}</ActionButton>
                {deleteCategoryId === category.id ? <>
                  <ActionButton danger disabled={Boolean(busy)} onClick={() => void runAction(`category-delete-${category.id}`, async () => {
                    await deleteNeonAdminCategory(category.id); setDeleteCategoryId(null); await refreshCategories();
                  }, "အမျိုးအစား ဖျက်ပြီးပါပြီ")}>ဖျက်ရန် အတည်ပြု</ActionButton>
                  <ActionButton onClick={() => setDeleteCategoryId(null)}>မဖျက်တော့</ActionButton>
                </> : <ActionButton danger onClick={() => setDeleteCategoryId(category.id)}>ဖျက်ရန်</ActionButton>}
              </div>
            </Card>
          ))}
        </div>
      )}


      {tab === "owner" && isAppOwner && (
        <div className="space-y-3 md:grid md:grid-cols-2 md:items-start md:gap-4 md:space-y-0">
          <Card>
            <h3 className="font-extrabold">App Owner Authority</h3>
            <p className="text-sm text-ink/60">Admin Role တစ်ခုတည်းကိုသာ အသုံးပြုထားပြီး Owner Authority ကို သီးခြား Server မှ စစ်ဆေးထားသည်။ Admin အသစ်ခန့်ရန် Neon Auth Identity ရှိပြီးသား Email ကိုသာ အသုံးပြုပါ။</p>
            <TextField value={newAdminEmail} onChange={setNewAdminEmail} placeholder="admin@example.com" type="email" />
            <ActionButton disabled={!newAdminEmail.trim() || Boolean(busy)} onClick={() => void runAction("owner-admin-appoint", async () => {
              await appointNeonAdmin(newAdminEmail.trim());
              setNewAdminEmail("");
              await Promise.all([refreshOwnerAdmins(), refreshOwnerAudit()]);
            }, "Admin အသစ် ခန့်အပ်ပြီးပါပြီ")}>Admin ခန့်အပ်မည်</ActionButton>
          </Card>
          <Card>
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-extrabold">Admin စာရင်း</h3>
              <ActionButton disabled={Boolean(busy)} onClick={() => void runAction("owner-admin-refresh", refreshOwnerAdmins, "Admin စာရင်း ပြန်ဖတ်ပြီးပါပြီ")}>ပြန်ဖတ်ရန်</ActionButton>
            </div>
            {ownerAdmins.map((admin) => (
              <div key={admin.id} className="space-y-2 border-t border-primary/10 py-3">
                <div className="flex items-center justify-between gap-2">
                  <b>{admin.name || admin.email}</b>
                  <span className="text-xs font-bold text-ink/55">{admin.isOwner ? "App Owner" : "Admin"}</span>
                </div>
                <p className="text-sm text-ink/60">{admin.email}</p>
                {admin.isOwner ? <p className="text-xs font-semibold text-success">အမြင့်ဆုံး Owner Authority — ရုပ်သိမ်း၍မရပါ</p>
                  : revokeAdminId === admin.id ? <div className="flex flex-wrap gap-2">
                    <ActionButton danger disabled={Boolean(busy)} onClick={() => void runAction(`owner-admin-revoke-${admin.id}`, async () => {
                      await revokeNeonAdmin(admin.id); setRevokeAdminId(null);
                      await Promise.all([refreshOwnerAdmins(), refreshOwnerAudit()]);
                    }, "Admin ခွင့်ပြုချက် ရုပ်သိမ်းပြီးပါပြီ")}>ရုပ်သိမ်းရန် အတည်ပြု</ActionButton>
                    <ActionButton onClick={() => setRevokeAdminId(null)}>မလုပ်တော့</ActionButton>
                  </div> : <ActionButton danger disabled={Boolean(busy)} onClick={() => setRevokeAdminId(admin.id)}>Admin ခွင့် ရုပ်သိမ်းရန်</ActionButton>}
              </div>
            ))}
            {ownerAdmins.length === 0 && <p className="text-sm text-ink/55">Admin စာရင်း မရှိသေးပါ။</p>}
          </Card>

          <Card>
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-extrabold">Admin အာဏာပြောင်းလဲမှု မှတ်တမ်း</h3>
              <ActionButton disabled={Boolean(busy)} onClick={() => void runAction("owner-audit-refresh", refreshOwnerAudit, "Audit မှတ်တမ်း ပြန်ဖတ်ပြီးပါပြီ")}>ပြန်ဖတ်ရန်</ActionButton>
            </div>
            {ownerAudit.map((event) => (
              <div key={event.id} className="space-y-1 border-t border-primary/10 py-3">
                <b className="text-sm">{event.action === "admin_appointed" ? "Admin ခန့်အပ်" : "Admin ခွင့်ရုပ်သိမ်း"}</b>
                <p className="text-sm">{event.targetName || event.targetEmail} · {event.targetEmail}</p>
                <p className="text-xs text-ink/55">လုပ်ဆောင်သူ: {event.actorName || event.actorEmail} · {event.actorEmail}</p>
                <p className="text-xs text-ink/55">{new Date(event.occurredAt).toLocaleString("my-MM", { timeZone: "Asia/Yangon" })}</p>
              </div>
            ))}
            {ownerAudit.length === 0 && <p className="text-sm text-ink/55">မှတ်တမ်း မရှိသေးပါ။</p>}
          </Card>
        </div>
      )}

      {tab === "settlement" && (
        <div className="space-y-3">
          <Card>
            <h3 className="font-extrabold">နေ့စဉ် ငွေရှင်းစာရင်း</h3>
            <TextField type="date" value={settlementDate} onChange={setSettlementDate} placeholder="ရက်စွဲ" />
            <ActionButton disabled={!settlementDate || Boolean(busy)} onClick={() => void runAction("settlement-load", () => refreshSettlement(), "ငွေရှင်းစာရင်း ဖတ်ပြီးပါပြီ")}>စာရင်းဖတ်ရန်</ActionButton>
          </Card>
          {settlement && <>
            <p className="text-sm font-bold">ရက်စွဲ {settlement.date} · Commission {settlement.commissionPercent === null ? "မသတ်မှတ်ရသေး" : `${settlement.commissionPercent}%`}</p>
            <h3 className="font-extrabold">ဆိုင်များ</h3>
            {settlement.shops.map((entity) => (
              <SettlementRow key={entity.entityId} entity={entity} date={settlement.date} kind="shop" busy={Boolean(busy)}
                onMark={(paid) => void runAction(`settle-shop-${entity.entityId}`, async () => {
                  await markNeonAdminSettlement({ date: settlement.date, entityKind: "shop", entityId: entity.entityId, paid });
                  await refreshSettlement(settlement.date);
                }, "ငွေရှင်းအခြေအနေ သိမ်းပြီးပါပြီ")} />
            ))}
            <h3 className="font-extrabold">Rider များ</h3>
            {settlement.riders.map((entity) => (
              <SettlementRow key={entity.entityId} entity={entity} date={settlement.date} kind="rider" busy={Boolean(busy)}
                onMark={(paid) => void runAction(`settle-rider-${entity.entityId}`, async () => {
                  await markNeonAdminSettlement({ date: settlement.date, entityKind: "rider", entityId: entity.entityId, paid });
                  await refreshSettlement(settlement.date);
                }, "ငွေရှင်းအခြေအနေ သိမ်းပြီးပါပြီ")} />
            ))}
          </>}
        </div>
      )}
    </div>
  );
}

function SettlementRow({ entity, date, kind, busy, onMark }: {
  entity: NeonSettlementReport["shops"][number]; date: string; kind: "shop" | "rider";
  busy: boolean; onMark: (paid: boolean) => void;
}) {
  return (
    <Card>
      <div className="flex items-center justify-between gap-2"><b>{entity.name}</b><span className={entity.paid ? "text-xs font-bold text-success" : "text-xs font-bold text-danger"}>{entity.paid ? "အပ်ပြီး" : "အပ်ရန်ကျန်"}</span></div>
      <div className="grid grid-cols-2 gap-2 text-sm">
        <p>ပို့ပြီး {entity.delivered} ခု</p><p>Subtotal {formatMMK(entity.subtotalMmk)}</p>
        <p>ပို့ခ {formatMMK(entity.deliveryFeesMmk)}</p>
        <p>COD {formatMMK(entity.codMmk ?? entity.codCollectedMmk ?? 0)}</p>
      </div>
      {kind === "shop" && <p className="text-xs text-ink/55">KBZPay {formatMMK(entity.kbzpayMmk ?? 0)} · Wave {formatMMK(entity.waveMmk ?? 0)} · Commission {entity.commissionMmk === null || entity.commissionMmk === undefined ? "မသတ်မှတ်ရသေး" : formatMMK(entity.commissionMmk)}</p>}
      <ActionButton disabled={busy} onClick={() => onMark(!entity.paid)}>{entity.paid ? "အပ်ပြီး အမှတ်ဖြုတ်" : "အပ်ပြီး မှတ်မည်"}</ActionButton>
    </Card>
  );
}
