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
  listNeonOwnerAdmins, listNeonOwnerAudit, appointNeonAdmin, revokeNeonAdmin, getNeonOwnerMigrationStatus,
  type NeonAdminCategory, type NeonAdminRider, type NeonAdminShop,
  type NeonAdminWard, type NeonSettlementReport, type NeonOwnerAdmin, type NeonOwnerAuditEvent, type NeonMigrationStatus,
} from "@/lib/neon-admin";
import { listNeonAdminOrders } from "@/lib/neon-orders";
import { CategoryIcon, EmptyState } from "./ui";
import { CATEGORY_ICON_OPTIONS, CATEGORY_COLOR_OPTIONS, type CategoryIconKey } from "@/lib/shop-categories";
import { clampCategoryPhotoOffset } from "@/lib/category-photo-crop";

async function makeCategoryCrop(dataUrl: string, zoom: number, offset: { x: number; y: number }): Promise<File> {
  const image = new Image();
  image.src = dataUrl;
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("ပုံဖတ်မရပါ"));
  });
  const size = 512;
  const scale = Math.min(size / image.naturalWidth, size / image.naturalHeight) * zoom;
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  const canvas = document.createElement("canvas");
  canvas.width = size; canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("ပုံပြင်ဆင်၍ မရပါ");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, size, size);
  const imageAspect = image.naturalWidth / image.naturalHeight;
  context.drawImage(image, (size - width) / 2 + clampCategoryPhotoOffset(offset.x, zoom, imageAspect, "x") * size,
    (size - height) / 2 + clampCategoryPhotoOffset(offset.y, zoom, imageAspect, "y") * size, width, height);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error("ပုံထုတ်မရပါ")), "image/jpeg", 0.88));
  return new File([blob], "category.jpg", { type: "image/jpeg" });
}

type SetState = React.Dispatch<React.SetStateAction<AppState | null>>;
type Tab = "dashboard" | "orders" | "shops" | "riders" | "wards" | "categories" | "settlement" | "owner" | "migrations";
const TABS: [Tab, string][] = [
  ["dashboard", "ပင်မ"], ["orders", "Order"], ["shops", "ဆိုင်"], ["riders", "Rider"],
  ["wards", "ရပ်ကွက်"], ["categories", "အမျိုးအစား"], ["settlement", "ငွေရှင်း"], ["owner", "Owner / Admin"], ["migrations", "DB Migration"],
];
const STATUS_FILTERS = ["all", "pending", "accepted", "preparing", "ready", "assigned", "picked_up", "delivery_failed", "delivered", "rejected", "cancelled"];
const SOURCE_MIGRATIONS = [
  [1, "core_schema"], [2, "role_registration_requests"], [3, "single_role_per_account"],
  [4, "restrict_customer_role_helper"], [5, "migration_checksums"], [6, "signed_customer_bootstrap"],
  [7, "catalogue_read_grants"], [8, "customer_account_grants"], [9, "order_core_grants"],
  [10, "rider_api_grants"], [11, "admin_settlement"], [12, "app_owner_authority"],
  [13, "primary_owner_self_registration"], [14, "shop_owner_management_read_grants"],
  [15, "migration_status_read_function"], [16, "owner_command_identity"],
] as const;

function todayYangon() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Yangon" });
}
function errorText(error: unknown) {
  return error instanceof Error ? error.message : "လုပ်ဆောင်ချက် မအောင်မြင်ပါ။ ပြန်စစ်ပြီး ထပ်ကြိုးစားပါ။";
}
function Card({ children }: { children: React.ReactNode }) {
  return <section data-card className="card-premium relative isolate space-y-3 overflow-hidden rounded-[20px] p-4">{children}</section>;
}
function ActionButton({ children, onClick, disabled = false, danger = false }: {
  children: React.ReactNode; onClick: () => void; disabled?: boolean; danger?: boolean;
}) {
  return <button type="button" disabled={disabled} onClick={(e)=>{e.stopPropagation();onClick();}}
    className={`min-h-[44px] rounded-full px-4 text-sm font-extrabold ring-1 transition active:scale-[0.98] disabled:opacity-45 ${danger ? "bg-danger-soft text-danger ring-danger/25" : "btn-sheen bg-teal text-primary-pale ring-teal/30"}`}>
    {children}
  </button>;
}
function TextField({ value, onChange, placeholder, type = "text" }: {
  value: string; onChange: (value: string) => void; placeholder: string; type?: string;
}) {
  return <input value={value} onChange={(event) => onChange(event.target.value)} type={type}
    placeholder={placeholder} className="min-h-[46px] w-full rounded-xl bg-white px-3 text-sm text-ink ring-1 ring-primary/20 outline-none focus:ring-2 focus:ring-primary/50" />;
}

function AddToggle({title,open,onToggle}:{title:string;open:boolean;onToggle:()=>void}){
  return <button type="button" aria-expanded={open} onClick={(e)=>{e.stopPropagation();onToggle();}}
    className="flex min-h-[52px] w-full items-center justify-between btn-sheen rounded-2xl bg-teal px-4 text-left text-sm font-extrabold text-primary-pale shadow-primary transition active:scale-[0.99]">
    <span>{title}</span><span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-lg">{open?"×":"+"}</span></button>;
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
  const [wards, setWards] = useState<NeonAdminWard[]>([]);
  const [categories, setCategories] = useState<NeonAdminCategory[]>([]);
  const [selectedRiders, setSelectedRiders] = useState<Record<string, string>>({});
  const [newWardName, setNewWardName] = useState("");
  const [newWardFee, setNewWardFee] = useState("1000");
  const [newWardMinutes, setNewWardMinutes] = useState("20");
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryIcon, setNewCategoryIcon] = useState<CategoryIconKey>("bowl");
  const [newCategoryColor, setNewCategoryColor] = useState("turmeric");
  const [categoryImageFile, setCategoryImageFile] = useState<File | null>(null);
  const [categoryImagePreview, setCategoryImagePreview] = useState<string | null>(null);
  const [categoryImageReading, setCategoryImageReading] = useState(false);
  const categoryImageReader = useRef<FileReader | null>(null);
  const [categoryPhotoZoom, setCategoryPhotoZoom] = useState(1);
  const [categoryPhotoOffset, setCategoryPhotoOffset] = useState({ x: 0, y: 0 });
  const categoryPointers = useRef(new Map<number, { x: number; y: number }>());
  const categoryGesture = useRef<{ mode: "pan" | "pinch"; x: number; y: number; offsetX: number; offsetY: number; distance: number; zoom: number } | null>(null);
  const [settlementDate, setSettlementDate] = useState(todayYangon);
  const [settlement, setSettlement] = useState<NeonSettlementReport | null>(null);
  const [deleteWardId, setDeleteWardId] = useState<string | null>(null);
  const [deleteCategoryId, setDeleteCategoryId] = useState<string | null>(null);
  const [ownerAdmins, setOwnerAdmins] = useState<NeonOwnerAdmin[]>([]);
  const [ownerAudit, setOwnerAudit] = useState<NeonOwnerAuditEvent[]>([]);
  const [migrationStatus, setMigrationStatus] = useState<NeonMigrationStatus | null>(null);
  const [newAdminEmail, setNewAdminEmail] = useState("");
  const [revokeAdminId, setRevokeAdminId] = useState<string | null>(null);
  const [openPanel, setOpenPanel] = useState<"ward"|"category"|"admin"|null>(null);
  const [editingCategoryId, setEditingCategoryId] = useState<string|null>(null);
  const [editCategoryName, setEditCategoryName] = useState("");
  const [editCategoryFile, setEditCategoryFile] = useState<File|null>(null);
  const [editCategoryPreview, setEditCategoryPreview] = useState<string|null>(null);
  const [editCategoryPhotoZoom, setEditCategoryPhotoZoom] = useState(1);
  const [editCategoryPhotoOffset, setEditCategoryPhotoOffset] = useState({ x: 0, y: 0 });
  const editCategoryImageReader = useRef<FileReader | null>(null);
  const editCategoryPointers = useRef(new Map<number, { x: number; y: number }>());
  const editCategoryGesture = useRef<{ mode: "pan" | "pinch"; x: number; y: number; offsetX: number; offsetY: number; distance: number; zoom: number } | null>(null);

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
  async function refreshMigrationStatus() { setMigrationStatus(await getNeonOwnerMigrationStatus()); }

  useEffect(() => {
    let alive = true;
    const tasks: Promise<unknown>[] = [
      listNeonAdminRiders(), listNeonAdminShops("pending"),
      listNeonAdminWards(), listNeonAdminCategories(),
    ];
    if (isAppOwner) tasks.push(listNeonOwnerAdmins(), listNeonOwnerAudit());
    void Promise.allSettled(tasks).then((results) => {
      if (!alive) return;
      const [riderResult, shopResult, wardResult, categoryResult] = results;
      if (riderResult.status === "fulfilled") setRiders(riderResult.value as NeonAdminRider[]);
      if (shopResult.status === "fulfilled") { const rows = shopResult.value as NeonAdminShop[]; setShops(rows); setPendingShopCount(rows.length); }
      if (wardResult.status === "fulfilled") setWards(wardResult.value as NeonAdminWard[]);
      if (categoryResult.status === "fulfilled") setCategories(categoryResult.value as NeonAdminCategory[]);
      const ownerResult = results[4];
      if (isAppOwner && ownerResult?.status === "fulfilled") setOwnerAdmins(ownerResult.value as NeonOwnerAdmin[]);
      const auditResult = results[5];
      if (isAppOwner && auditResult?.status === "fulfilled") setOwnerAudit(auditResult.value as NeonOwnerAuditEvent[]);
      const failed = results.find((result) => result.status === "rejected");
      if (failed?.status === "rejected") setError(errorText(failed.reason));
    });
    return () => { alive = false; };
  }, [isAppOwner]);

  async function runAction(key: string, action: () => Promise<void>, successMessage: string) {
    // Keep actions serialized, but only mark the originating control as busy.
    if (busy) return;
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
  const visibleTabs = isAppOwner ? TABS : TABS.filter(([value]) => value !== "owner" && value !== "migrations");
  const tabLabel = visibleTabs.find(([value]) => value === tab)?.[1] ?? "စီမံခန့်ခွဲမှု";
  const pendingSourceMigrations = SOURCE_MIGRATIONS.filter(([version]) =>
    !migrationStatus?.migrations.some((row) => row.version === version));
  const nullChecksumCount = migrationStatus?.migrations.filter((row) => !row.checksumPresent).length ?? 0;
  const migrationNameDrift = migrationStatus?.migrations.filter((row) => {
    const source = SOURCE_MIGRATIONS.find(([version]) => version === row.version);
    return !source || source[1] !== row.name;
  }) ?? [];
  const migrationHistoryGaps = migrationStatus
    ? SOURCE_MIGRATIONS.filter(([version]) => version <= migrationStatus.latestVersion
      && !migrationStatus.migrations.some((row) => row.version === version))
    : [];

  return (
    <div className="rise space-y-3" data-testid="neon-admin">
      <div className="no-scrollbar flex gap-1 overflow-x-auto glass-owner-nav rounded-full p-1" role="tablist" aria-label="Admin အပိုင်းများ">
        {visibleTabs.map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={tab === value}
            data-testid={`neon-admin-tab-${value}`} onClick={(e) => { e.stopPropagation(); setOpenPanel(null); setEditingCategoryId(null); setTab(value); if (value === "migrations" && isAppOwner && !migrationStatus && !busy) void runAction("migration-status-refresh", refreshMigrationStatus, "Migration အခြေအနေ ဖတ်ပြီးပါပြီ"); }}
            className={`min-h-[44px] shrink-0 rounded-full px-3 text-sm font-extrabold ${tab === value ? "primary-grad text-primary-ink" : "text-white/65"}`}>
            {label}{value === "shops" && pendingShopCount ? ` (${pendingShopCount})` : ""}
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[17px] font-extrabold">{tabLabel} · Server Admin</h2>
        <span className="rounded-full bg-success-soft px-3 py-1 text-xs font-bold text-success">Neon</span>
      </div>
      {error && <p role="alert" className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm font-semibold text-danger">{error}</p>}

      {tab === "dashboard" && (
        <div className="owner-section space-y-3">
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
        <div className="owner-section space-y-3">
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
        <div className="owner-section space-y-3">
          <select value={shopStatus} onChange={(event) => {
            const value = event.target.value as typeof shopStatus; setShopStatus(value);
            void runAction("shops-refresh", () => refreshShops(value), "ဆိုင်စာရင်း ပြန်ဖတ်ပြီးပါပြီ");
          }} className="min-h-[46px] w-full rounded-xl bg-white px-3 text-sm ring-1 ring-primary/20">
            <option value="pending">အတည်ပြုရန် စောင့်နေ</option><option value="approved">အတည်ပြုပြီး</option><option value="rejected">ငြင်းထား</option><option value="all">အားလုံး</option>
          </select>
          {shops.length === 0 && <EmptyState title="ဆိုင်မတွေ့ပါ" body="ရွေးထားသော အခြေအနေတွင် ဆိုင်မရှိသေးပါ။" />}
          {shops.map((shop) => (
            <Card key={shop.id}>
              <div className="flex items-start justify-between gap-2"><b>{shop.name}</b><span className="text-xs font-bold text-teal">{shop.approvalStatus}{shop.isSuspended ? " · suspended" : ""}</span></div>
              <p className="text-sm">{shop.phone} · {shop.address}</p>
              <p className="text-xs text-ink/55">Ward {shop.wardId} · Category {shop.categoryId ?? "မသတ်မှတ်ရသေး"}</p>
              {(shop.approvalStatus === "pending" || shop.approvalStatus === "approved") && (
                <TextField value={shopReasons[shop.id] ?? ""} onChange={(value) => setShopReasons((current) => ({ ...current, [shop.id]: value }))}
                  placeholder="ငြင်းပယ်/ရပ်ဆိုင်းရသည့် အကြောင်းရင်း" />
              )}
              <div className="flex flex-wrap gap-2">
                {shop.approvalStatus === "pending" && <>
                  <ActionButton disabled={Boolean(busy)} onClick={() => void moderateShop(shop, "approve")}>အတည်ပြုမည်</ActionButton>
                  <ActionButton danger disabled={Boolean(busy)} onClick={() => void moderateShop(shop, "reject")}>ငြင်းမည်</ActionButton>
                </>}
                {shop.approvalStatus === "approved" && !shop.isSuspended && <ActionButton danger disabled={Boolean(busy)} onClick={() => void moderateShop(shop, "suspend")}>ယာယီရပ်မည်</ActionButton>}
                {shop.isSuspended && <ActionButton disabled={Boolean(busy)} onClick={() => void moderateShop(shop, "reactivate")}>ပြန်ဖွင့်မည်</ActionButton>}
              </div>
            </Card>
          ))}
        </div>
      )}

      {tab === "riders" && (
        <div className="owner-section space-y-3">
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
        <div className="owner-section space-y-3">
          <AddToggle title="ရပ်ကွက် အသစ်ထည့်ရန်" open={openPanel==="ward"} onToggle={()=>setOpenPanel(openPanel==="ward"?null:"ward")} />
          {openPanel==="ward" && <Card>
            <TextField value={newWardName} onChange={setNewWardName} placeholder="ရပ်ကွက်အမည်" />
            <div className="grid grid-cols-2 gap-2">
              <TextField type="number" value={newWardFee} onChange={setNewWardFee} placeholder="ပို့ခ (ကျပ်)" />
              <TextField type="number" value={newWardMinutes} onChange={setNewWardMinutes} placeholder="မိနစ်" />
            </div>
            <ActionButton disabled={!newWardName.trim() || Boolean(busy)} onClick={() => void runAction("ward-create", async () => {
              await createNeonAdminWard({ name: newWardName.trim(), deliveryFeeMmk: Number(newWardFee), deliveryMinutes: Number(newWardMinutes) });
              setNewWardName(""); await refreshWards();
            }, "ရပ်ကွက် အသစ်ကို သိမ်းပြီးပါပြီ")}>ထည့်မည်</ActionButton>
          </Card>}
          {wards.map((ward) => (
            <Card key={ward.id}>
              <div className="flex items-center justify-between gap-2"><b>{ward.name}</b><span className="text-xs text-ink/55">{ward.isActive ? "Active" : "Inactive"}</span></div>
              <p className="text-sm">ပို့ခ {formatMMK(ward.deliveryFeeMmk)} · {ward.deliveryMinutes} မိနစ်</p>
              <div className="flex flex-wrap gap-2">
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
        </div>
      )}

      {tab === "categories" && (
        <div className="owner-section space-y-3">
          <AddToggle title="အမျိုးအစား အသစ်ထည့်ရန်" open={openPanel==="category"} onToggle={()=>setOpenPanel(openPanel==="category"?null:"category")} />
          {openPanel==="category" && <Card>
            <TextField value={newCategoryName} onChange={setNewCategoryName} placeholder="အမျိုးအစားအမည်" />
            <div className="space-y-2">
              <label className="block text-sm font-bold" htmlFor="owner-category-image">အမျိုးအစားပုံ Upload (JPG / PNG / WebP · 5 MB အောက်)</label>
              <input id="owner-category-image" type="file" accept="image/jpeg,image/png,image/webp"
                disabled={Boolean(busy) || categoryImageReading} className="block min-h-[44px] w-full rounded-xl bg-white p-2 text-sm ring-1 ring-primary/20"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  if (!file) return;
                  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size < 1 || file.size > 5 * 1024 * 1024) {
                    event.currentTarget.value = ""; setError("JPG, PNG သို့မဟုတ် WebP ပုံ 5 MB အောက်သာ ရွေးပါ"); return;
                  }
                  categoryImageReader.current?.abort();
                  setCategoryImageFile(file); setCategoryImagePreview(null); setCategoryImageReading(true);
                  setCategoryPhotoZoom(1); setCategoryPhotoOffset({ x: 0, y: 0 }); setError("");
                  const reader = new FileReader();
                  categoryImageReader.current = reader;
                  reader.onload = () => {
                    if (categoryImageReader.current !== reader) return;
                    setCategoryImagePreview(typeof reader.result === "string" ? reader.result : null);
                    setCategoryImageReading(false); categoryImageReader.current = null;
                  };
                  reader.onerror = () => {
                    if (categoryImageReader.current !== reader) return;
                    setCategoryImageFile(null); setCategoryImagePreview(null);
                    setCategoryImageReading(false); categoryImageReader.current = null;
                    setError("ပုံ Preview ဖတ်မရပါ။ ထပ်ရွေးပါ။");
                  };
                  reader.readAsDataURL(file);
                }} />
              {categoryImagePreview && (
                <div className="space-y-2">
                  <div className="mx-auto h-52 w-52 touch-none overflow-hidden rounded-full border-2 border-primary/20 bg-white"
                    aria-label="ပုံကို လက်ချောင်းဖြင့် ချုံ့ချဲ့ပြီး နေရာရွှေ့ရန်"
                    onPointerDown={(event) => {
                      event.currentTarget.setPointerCapture(event.pointerId);
                      const pointers = categoryPointers.current;
                      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
                      if (pointers.size === 1) {
                        categoryGesture.current = { mode: "pan", x: event.clientX, y: event.clientY, offsetX: categoryPhotoOffset.x, offsetY: categoryPhotoOffset.y, distance: 0, zoom: categoryPhotoZoom };
                      } else if (pointers.size === 2) {
                        const pair = [...pointers.values()];
                        categoryGesture.current = { mode: "pinch", x: 0, y: 0, offsetX: categoryPhotoOffset.x, offsetY: categoryPhotoOffset.y,
                          distance: Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y), zoom: categoryPhotoZoom };
                      }
                    }}
                    onPointerMove={(event) => {
                      const pointers = categoryPointers.current;
                      if (!pointers.has(event.pointerId)) return;
                      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
                      const gesture = categoryGesture.current;
                      if (!gesture) return;
                      const rect = event.currentTarget.getBoundingClientRect();
                      const previewImage = event.currentTarget.querySelector("img");
                      const imageAspect = previewImage?.naturalHeight ? previewImage.naturalWidth / previewImage.naturalHeight : 1;
                      if (pointers.size >= 2 && gesture.mode === "pinch") {
                        const pair = [...pointers.values()];
                        const distance = Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y);
                        const next = Math.min(3, Math.max(0.5, gesture.zoom * distance / Math.max(1, gesture.distance)));
                        setCategoryPhotoZoom(next);
                        setCategoryPhotoOffset({ x: clampCategoryPhotoOffset(gesture.offsetX, next, imageAspect, "x"), y: clampCategoryPhotoOffset(gesture.offsetY, next, imageAspect, "y") });
                      } else if (pointers.size === 1 && gesture.mode === "pan") {
                        const dx = (event.clientX - gesture.x) / rect.width;
                        const dy = (event.clientY - gesture.y) / rect.height;
                        setCategoryPhotoOffset({ x: clampCategoryPhotoOffset(gesture.offsetX + dx, categoryPhotoZoom, imageAspect, "x"), y: clampCategoryPhotoOffset(gesture.offsetY + dy, categoryPhotoZoom, imageAspect, "y") });
                      }
                    }}
                    onPointerUp={(event) => {
                      const pointers = categoryPointers.current;
                      pointers.delete(event.pointerId);
                      if (pointers.size === 1) {
                        const remaining = [...pointers.values()][0];
                        categoryGesture.current = { mode: "pan", x: remaining.x, y: remaining.y, offsetX: categoryPhotoOffset.x, offsetY: categoryPhotoOffset.y, distance: 0, zoom: categoryPhotoZoom };
                      } else categoryGesture.current = null;
                    }}
                    onPointerCancel={(event) => { categoryPointers.current.delete(event.pointerId); categoryGesture.current = null; }}>
                    <img src={categoryImagePreview} alt="အမျိုးအစားပုံ Crop Preview" draggable={false}
                      className="h-full w-full select-none object-contain"
                      style={{ transform: `translate(${categoryPhotoOffset.x * 100}%, ${categoryPhotoOffset.y * 100}%) scale(${categoryPhotoZoom})` }} />
                  </div>
                  <p className="text-center text-xs font-semibold text-ink/65">ပုံပေါ်တွင် လက်ချောင်းနှစ်ချောင်းဖြင့် ချုံ့/ချဲ့၊ တစ်ချောင်းဖြင့် ဆွဲရွှေ့ပါ။</p>
                </div>
              )}
              {categoryImageFile && <div className="flex items-center gap-3 text-xs text-ink/60">
                <span>{categoryImageFile.name} · {(categoryImageFile.size / 1024).toFixed(0)} KB</span>
                <button type="button" className="underline" disabled={Boolean(busy)} onClick={() => {
                  categoryImageReader.current?.abort(); categoryImageReader.current = null;
                  setCategoryImageReading(false); setCategoryImageFile(null); setCategoryImagePreview(null);
                  const el = document.getElementById("owner-category-image") as HTMLInputElement | null; if (el) el.value = "";
                }}>ပုံဖယ်ရှား</button>
              </div>}
              <p className="text-xs text-ink/55">ပုံကို Preview ကြည့်ပြီး သိမ်းချိန်တွင် Storage သို့ Upload လုပ်ပါမည်။</p>
            </div>
            <div className="flex items-center gap-3 rounded-2xl bg-primary/5 p-3">
              <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full"
                style={{ background: CATEGORY_COLOR_OPTIONS.find((item) => item.key === newCategoryColor)?.bg ?? "#fbe3a1" }}>
                {categoryImagePreview ? <img src={categoryImagePreview} alt="အမျိုးအစားပုံ Preview" className="h-full w-full object-cover" /> : <CategoryIcon icon={newCategoryIcon} size={38} />}
              </span>
              <div className="min-w-0"><p className="font-extrabold">{newCategoryName.trim() || "အမျိုးအစား နမူနာ"}</p><p className="text-xs text-ink/55">Customer ဘက်တွင် ပေါ်မည့်ပုံစံ</p></div>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-bold">ပုံသင်္ကေတ ရွေးရန်</p>
              <div className="grid grid-cols-6 gap-2" role="radiogroup" aria-label="ပုံသင်္ကေတ ရွေးရန်">
                {CATEGORY_ICON_OPTIONS.map((option) => (
                  <button key={option.key} type="button" role="radio" aria-checked={newCategoryIcon === option.key}
                    aria-label={option.label} title={option.label} disabled={Boolean(busy)}
                    onClick={() => setNewCategoryIcon(option.key)}
                    className="flex min-h-12 items-center justify-center rounded-xl bg-white ring-1 ring-primary/20"
                    style={{ boxShadow: newCategoryIcon === option.key ? "0 0 0 2px #0f5e5c" : undefined }}>
                    <CategoryIcon icon={option.key} size={30} />
                  </button>
                ))}
              </div>
              <p className="text-xs text-ink/55">{CATEGORY_ICON_OPTIONS.find((option) => option.key === newCategoryIcon)?.label}</p>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-bold">အရောင် ရွေးရန်</p>
              <div className="flex flex-wrap gap-3" role="radiogroup" aria-label="အရောင် ရွေးရန်">
                {CATEGORY_COLOR_OPTIONS.map((option) => (
                  <button key={option.key} type="button" role="radio" aria-checked={newCategoryColor === option.key}
                    aria-label={option.label} title={option.label} disabled={Boolean(busy)}
                    onClick={() => setNewCategoryColor(option.key)}
                    className="h-11 w-11 rounded-full ring-1 ring-black/10"
                    style={{ background: option.bg, boxShadow: newCategoryColor === option.key ? `0 0 0 2.5px ${option.ink}` : undefined }} />
                ))}
              </div>
              <p className="text-xs text-ink/55">{CATEGORY_COLOR_OPTIONS.find((option) => option.key === newCategoryColor)?.label}</p>
            </div>
            <ActionButton disabled={!newCategoryName.trim() || Boolean(busy) || categoryImageReading || Boolean(categoryImageFile && !categoryImagePreview)} onClick={() => void runAction("category-create", async () => {
              const croppedFile = categoryImageFile && categoryImagePreview ? await makeCategoryCrop(categoryImagePreview, categoryPhotoZoom, categoryPhotoOffset) : null;
              const uploaded = croppedFile ? await uploadNeonAdminCategoryImage(croppedFile) : null;
              await createNeonAdminCategory({ name: newCategoryName.trim(), icon: newCategoryIcon, color: newCategoryColor, photoUrl: uploaded?.photoUrl ?? null });
              setNewCategoryName(""); setNewCategoryIcon("bowl"); setNewCategoryColor("turmeric"); setCategoryImageFile(null); setCategoryImagePreview(null); setCategoryPhotoZoom(1); setCategoryPhotoOffset({ x: 0, y: 0 }); await refreshCategories();
            }, "အမျိုးအစား အသစ်ကို သိမ်းပြီးပါပြီ")}>ထည့်မည်</ActionButton>
          </Card>}
          {categories.map((category) => (
            <Card key={category.id}>
              <button type="button" aria-label={`${category.name} ပြင်ရန်`} title="ပြင်ရန်"
                onClick={(e)=>{e.stopPropagation();setEditingCategoryId(editingCategoryId===category.id?null:category.id);setEditCategoryName(category.name);setEditCategoryFile(null);setEditCategoryPreview(null);setEditCategoryPhotoZoom(1);setEditCategoryPhotoOffset({x:0,y:0});editCategoryImageReader.current?.abort();editCategoryImageReader.current=null;}}
                className="absolute right-3 top-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-primary-soft text-base shadow ring-1 ring-primary/25 transition active:scale-95">✏️</button>
              <div className="flex items-center justify-between gap-2 pr-12"><b>{category.name}</b><span className="text-xs text-ink/55">{category.isVisible ? "Visible" : "Hidden"}</span></div>
              {editingCategoryId===category.id && <div className="space-y-3 rounded-2xl bg-white/80 p-3 ring-1 ring-primary/20" onClick={(e)=>e.stopPropagation()}>
                <div className="flex items-center justify-between"><b className="text-sm">အမျိုးအစား ပြင်ရန်</b>
                <button type="button" aria-label="ပိတ်ရန်" onClick={()=>{editCategoryImageReader.current?.abort();editCategoryImageReader.current=null;editCategoryPointers.current.clear();editCategoryGesture.current=null;setEditingCategoryId(null);}} className="flex h-9 w-9 items-center justify-center rounded-full bg-ink/5 font-bold">×</button></div>
                <TextField value={editCategoryName} onChange={setEditCategoryName} placeholder="အမျိုးအစားအမည်" />
                <label className="block text-sm font-bold">ပုံ အသစ်လဲရန် (JPG/PNG/WebP · 5MB အောက်)
                <input id={`owner-category-edit-image-${category.id}`} type="file" accept="image/jpeg,image/png,image/webp" disabled={Boolean(busy)} className="mt-2 block min-h-[44px] w-full rounded-xl bg-white p-2 text-sm ring-1 ring-primary/20"
                  onChange={(e)=>{const file=e.currentTarget.files?.[0];if(!file)return;if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size<1||file.size>5*1024*1024){e.currentTarget.value="";setError("JPG, PNG သို့မဟုတ် WebP ပုံ 5 MB အောက်သာ ရွေးပါ");return;}editCategoryImageReader.current?.abort();setEditCategoryFile(file);setEditCategoryPreview(null);setEditCategoryPhotoZoom(1);setEditCategoryPhotoOffset({x:0,y:0});setError("");const reader=new FileReader();editCategoryImageReader.current=reader;reader.onload=()=>{if(editCategoryImageReader.current!==reader)return;setEditCategoryPreview(typeof reader.result==="string"?reader.result:null);editCategoryImageReader.current=null;};reader.onerror=()=>{if(editCategoryImageReader.current!==reader)return;setEditCategoryFile(null);setEditCategoryPreview(null);editCategoryImageReader.current=null;setError("ပုံ Preview ဖတ်မရပါ။ ထပ်ရွေးပါ။");};reader.readAsDataURL(file);}} /></label>
                {editCategoryPreview ? <div className="space-y-2"><div className="mx-auto h-48 w-48 touch-none overflow-hidden rounded-full border-2 border-primary/20 bg-white"
                  aria-label="ပုံကို လက်ချောင်းဖြင့် ချုံ့ချဲ့ပြီး နေရာရွှေ့ရန်"
                  onPointerDown={(event)=>{event.currentTarget.setPointerCapture(event.pointerId);const pointers=editCategoryPointers.current;pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});if(pointers.size===1){editCategoryGesture.current={mode:"pan",x:event.clientX,y:event.clientY,offsetX:editCategoryPhotoOffset.x,offsetY:editCategoryPhotoOffset.y,distance:0,zoom:editCategoryPhotoZoom};}else if(pointers.size===2){const pair=[...pointers.values()];editCategoryGesture.current={mode:"pinch",x:0,y:0,offsetX:editCategoryPhotoOffset.x,offsetY:editCategoryPhotoOffset.y,distance:Math.hypot(pair[0].x-pair[1].x,pair[0].y-pair[1].y),zoom:editCategoryPhotoZoom};}}}
                  onPointerMove={(event)=>{const pointers=editCategoryPointers.current;if(!pointers.has(event.pointerId))return;pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});const gesture=editCategoryGesture.current;if(!gesture)return;const rect=event.currentTarget.getBoundingClientRect();const image=event.currentTarget.querySelector("img");const aspect=image?.naturalHeight?image.naturalWidth/image.naturalHeight:1;if(pointers.size>=2&&gesture.mode==="pinch"){const pair=[...pointers.values()];const distance=Math.hypot(pair[0].x-pair[1].x,pair[0].y-pair[1].y);const zoom=Math.min(3,Math.max(0.5,gesture.zoom*distance/Math.max(1,gesture.distance)));setEditCategoryPhotoZoom(zoom);setEditCategoryPhotoOffset({x:clampCategoryPhotoOffset(gesture.offsetX,zoom,aspect,"x"),y:clampCategoryPhotoOffset(gesture.offsetY,zoom,aspect,"y")});}else if(pointers.size===1&&gesture.mode==="pan"){setEditCategoryPhotoOffset({x:clampCategoryPhotoOffset(gesture.offsetX+(event.clientX-gesture.x)/rect.width,editCategoryPhotoZoom,aspect,"x"),y:clampCategoryPhotoOffset(gesture.offsetY+(event.clientY-gesture.y)/rect.height,editCategoryPhotoZoom,aspect,"y")});}}}
                  onPointerUp={(event)=>{const pointers=editCategoryPointers.current;pointers.delete(event.pointerId);if(pointers.size===1){const point=[...pointers.values()][0];editCategoryGesture.current={mode:"pan",x:point.x,y:point.y,offsetX:editCategoryPhotoOffset.x,offsetY:editCategoryPhotoOffset.y,distance:0,zoom:editCategoryPhotoZoom};}else editCategoryGesture.current=null;}}
                  onPointerCancel={(event)=>{editCategoryPointers.current.delete(event.pointerId);editCategoryGesture.current=null;}}>
                  <img src={editCategoryPreview} alt="အမျိုးအစားပုံ Crop Preview" draggable={false} className="h-full w-full select-none object-contain" style={{transform:`translate(${editCategoryPhotoOffset.x*100}%,${editCategoryPhotoOffset.y*100}%) scale(${editCategoryPhotoZoom})`}} /></div><p className="text-center text-xs text-ink/60">လက်ချောင်းနှစ်ချောင်းဖြင့် ချုံ့/ချဲ့၊ တစ်ချောင်းဖြင့် ဆွဲရွှေ့ပါ။</p><button type="button" className="text-xs underline" disabled={Boolean(busy)} onClick={()=>{editCategoryImageReader.current?.abort();editCategoryImageReader.current=null;setEditCategoryFile(null);setEditCategoryPreview(null);setEditCategoryPhotoZoom(1);setEditCategoryPhotoOffset({x:0,y:0});const input=document.getElementById(`owner-category-edit-image-${category.id}`) as HTMLInputElement|null;if(input)input.value="";}}>ရွေးထားသောပုံ ဖယ်ရှားရန်</button></div> : category.photoUrl ? <img src={category.photoUrl} alt={category.name} className="mx-auto h-24 w-24 rounded-full object-cover ring-2 ring-primary/25" /> : null}
                <ActionButton disabled={!editCategoryName.trim()||busy===`category-edit-${category.id}`} onClick={()=>void runAction(`category-edit-${category.id}`,async()=>{
                  const cropped=editCategoryFile&&editCategoryPreview?await makeCategoryCrop(editCategoryPreview,editCategoryPhotoZoom,editCategoryPhotoOffset):null;
                  const up=cropped?await uploadNeonAdminCategoryImage(cropped):null;
                  await updateNeonAdminCategory(category.id,{name:editCategoryName.trim(),...(up?{photoUrl:up.photoUrl}:{})});
                  editCategoryImageReader.current?.abort();editCategoryImageReader.current=null;setEditingCategoryId(null);setEditCategoryFile(null);setEditCategoryPreview(null);setEditCategoryPhotoZoom(1);setEditCategoryPhotoOffset({x:0,y:0});await refreshCategories();
                },"အမျိုးအစား ပြင်ပြီးပါပြီ")}>သိမ်းမည်</ActionButton>
              </div>}
              <div className="flex items-center gap-2 text-xs text-ink/55">
                {category.photoUrl ? <img src={category.photoUrl} alt={category.name} loading="lazy" className="h-10 w-10 rounded-full object-cover" /> : <span className="flex h-10 w-10 items-center justify-center rounded-full" style={{ background: CATEGORY_COLOR_OPTIONS.find((item) => item.key === category.color)?.bg ?? "#fbe3a1" }}><CategoryIcon icon={category.icon} size={24} /></span>}
                <span>{CATEGORY_ICON_OPTIONS.find((item) => item.key === category.icon)?.label ?? category.icon} · {category.color} · {category.isActive ? "Active" : "Inactive"}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <ActionButton disabled={busy===`category-${category.id}`} onClick={() => void runAction(`category-${category.id}`, async () => {
                  await updateNeonAdminCategory(category.id, { isVisible: !category.isVisible }); await refreshCategories();
                }, "အမျိုးအစား မြင်နိုင်မှု ပြောင်းပြီးပါပြီ")}>{category.isVisible ? "ဖျောက်မည်" : "ပြမည်"}</ActionButton>
                <ActionButton disabled={busy===`category-active-${category.id}`} onClick={() => void runAction(`category-active-${category.id}`, async () => {
                  await updateNeonAdminCategory(category.id, { isActive: !category.isActive }); await refreshCategories();
                }, "အမျိုးအစား Active အခြေအနေ ပြောင်းပြီးပါပြီ")}>{category.isActive ? "ပိတ်မည်" : "ဖွင့်မည်"}</ActionButton>
                {deleteCategoryId === category.id ? <>
                  <ActionButton danger disabled={busy===`category-delete-${category.id}`} onClick={() => void runAction(`category-delete-${category.id}`, async () => {
                    await deleteNeonAdminCategory(category.id); setDeleteCategoryId(null); await refreshCategories();
                  }, "အမျိုးအစား ဖျက်ပြီးပါပြီ")}>ဖျက်ရန် အတည်ပြု</ActionButton>
                  <ActionButton onClick={() => setDeleteCategoryId(null)}>မဖျက်တော့</ActionButton>
                </> : <ActionButton danger onClick={() => setDeleteCategoryId(category.id)}>ဖျက်ရန်</ActionButton>}
              </div>
            </Card>
          ))}
        </div>
      )}


      {tab === "migrations" && isAppOwner && (
        <div className="space-y-3" data-testid="owner-migration-status">
          <Card>
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-extrabold">Database Migration Readiness</h3>
              <ActionButton disabled={Boolean(busy)} onClick={() => void runAction("migration-status-refresh", refreshMigrationStatus, "Migration အခြေအနေ ပြန်ဖတ်ပြီးပါပြီ")}>ပြန်ဖတ်ရန်</ActionButton>
            </div>
            {migrationStatus ? <>
              <div className="grid grid-cols-2 gap-2 text-sm">
                <div className="rounded-xl bg-primary/5 p-3"><p className="text-xs text-ink/55">Environment</p><b>{migrationStatus.environment.toUpperCase()}</b></div>
                <div className="rounded-xl bg-primary/5 p-3"><p className="text-xs text-ink/55">Database Latest</p><b>v{migrationStatus.latestVersion}</b></div>
                <div className="rounded-xl bg-primary/5 p-3"><p className="text-xs text-ink/55">Applied</p><b>{migrationStatus.migrations.length}</b></div>
                <div className="rounded-xl bg-primary/5 p-3"><p className="text-xs text-ink/55">Source Latest</p><b>v{SOURCE_MIGRATIONS[SOURCE_MIGRATIONS.length - 1][0]}</b></div>
                <div className="rounded-xl bg-primary/5 p-3"><p className="text-xs text-ink/55">DB Query</p><b className="text-success">Connected</b></div>
                <div className="rounded-xl bg-primary/5 p-3"><p className="text-xs text-ink/55">NULL Checksums</p><b className={nullChecksumCount ? "text-danger" : "text-success"}>{nullChecksumCount}</b></div>
              </div>
              <p className="text-xs text-ink/60">ဤစာမျက်နှာသည် Read-only ဖြစ်သည်။ Migration Apply၊ checksum ပြင်ဆင်ခြင်းနှင့် Production deployment မလုပ်နိုင်ပါ။</p>
              <div className="rounded-xl border border-primary/10 bg-white/70 p-3">
                <p className="text-xs font-bold text-ink/65">Migration Workflow Status</p>
                <p className="mt-1 text-xs text-ink/55">Development/Production preflight နှင့် manual apply workflow source များကို PR #38 တွင် ပြင်ဆင်ထားသည်။ GitHub workflow_dispatch သည် default branch (main) ပေါ်တွင် workflow file ရှိမှ run လုပ်နိုင်သဖြင့် PR #38 ကို main သို့ မပေါင်းမီ ဤ workflow များကို မစတင်နိုင်သေးပါ။</p>
                <a href="https://github.com/sangfa727-sketch/Shwe-moung-HSat/pull/38" target="_blank" rel="noreferrer" className="mt-2 inline-flex rounded-full bg-primary/5 px-3 py-2 text-xs font-bold text-primary underline">PR #38 · Migration workflow source</a>
              </div>
              {migrationNameDrift.length > 0 && <p role="alert" className="rounded-xl bg-danger-soft p-3 text-sm font-semibold text-danger">Database migration name/version နှင့် Source မကိုက်ညီပါ။ Source drift စစ်ဆေးရန်လိုသည်။</p>}
              {migrationHistoryGaps.length > 0 && <p role="alert" className="rounded-xl bg-danger-soft p-3 text-sm font-semibold text-danger">Applied migration history တွင် gap ရှိနေသည်။ Migration Runner သည် Apply ကို ပိတ်ထားသင့်သည်။</p>}
              {migrationStatus.migrations.map((migration) => (
                <div key={migration.version} className="flex items-start justify-between gap-3 border-t border-primary/10 py-2 text-sm">
                  <div className="min-w-0"><b>v{migration.version.toString().padStart(4, "0")} · {migration.name}</b><p className="text-xs text-ink/55">{migration.appliedAt ? new Date(migration.appliedAt).toLocaleString("my-MM", { timeZone: "Asia/Yangon" }) : "Applied time unavailable"}</p></div>
                  <span className={migration.checksumPresent ? "shrink-0 text-xs font-bold text-success" : "shrink-0 text-xs font-bold text-danger"}>{migration.checksumPresent ? "Checksum ရှိ" : "Checksum NULL"}</span>
                </div>
              ))}
              {pendingSourceMigrations.length > 0 && <div className="rounded-xl bg-warning-soft p-3 text-sm"><b>Pending Source Migrations ({pendingSourceMigrations.length})</b>{pendingSourceMigrations.map(([version, name]) => <p key={version}>v{version.toString().padStart(4, "0")} · {name}</p>)}</div>}
              <p className="text-xs text-ink/55">Checksum ရှိ/မရှိကိုသာ ဖော်ပြထားသည်။ Source SQL SHA-256 တူညီမှုကို ဤ UI က မအတည်ပြုပါ။ Pending စာရင်းသည် Source manifest အပေါ် အခြေခံသည်။</p>
            </> : <p className="text-sm text-ink/60">Migration status ကို မဖတ်နိုင်သေးပါ။ ပြန်ဖတ်ရန် နှိပ်ပါ။</p>}
          </Card>
        </div>
      )}

      {tab === "owner" && isAppOwner && (
        <div className="owner-section space-y-3">
          <AddToggle title="Admin အသစ် ခန့်အပ်ရန်" open={openPanel==="admin"} onToggle={()=>setOpenPanel(openPanel==="admin"?null:"admin")} />
          {openPanel==="admin" && <Card>
            <h3 className="font-extrabold">App Owner Authority</h3>
            <p className="text-sm text-ink/60">Admin Role တစ်ခုတည်းကိုသာ အသုံးပြုထားပြီး Owner Authority ကို သီးခြား Server မှ စစ်ဆေးထားသည်။ Admin အသစ်ခန့်ရန် Neon Auth Identity ရှိပြီးသား Email ကိုသာ အသုံးပြုပါ။</p>
            <TextField value={newAdminEmail} onChange={setNewAdminEmail} placeholder="admin@example.com" type="email" />
            <ActionButton disabled={!newAdminEmail.trim() || Boolean(busy)} onClick={() => void runAction("owner-admin-appoint", async () => {
              await appointNeonAdmin(newAdminEmail.trim());
              setNewAdminEmail("");
              await Promise.all([refreshOwnerAdmins(), refreshOwnerAudit()]);
            }, "Admin အသစ် ခန့်အပ်ပြီးပါပြီ")}>Admin ခန့်အပ်မည်</ActionButton>
          </Card>}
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
        <div className="owner-section space-y-3">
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
