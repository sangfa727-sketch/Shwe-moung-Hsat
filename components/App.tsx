"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { AppState, MenuItem, Order, Shop, Ward } from "@/lib/types";
import {
  addToCart, cartTotals, clearCart, etaMinutes, formatMMK,
  isShopOpenNow, lineKey, optionDelta, setLineQty, unitPriceWithOption, updateCartLine,
} from "@/lib/logic";
import {
  SHOP_SORT_LABELS, ensureCustomer, isFavourite, minOrderProgress,
  recentlyOrderedShops, searchMenuItems, shopClosedLabel, shopMatchesQuery,
  sortShops, type ShopSort,
} from "@/lib/customer-logic";
import { CustomerProfileView, FavouriteButton, toggleFavouriteInState } from "./Customer";
import { acceptWithPrep } from "@/lib/owner-logic";
import { loadState, saveState } from "@/lib/store";
import {
  applyAutoCancel, isActiveOrder, isUnassignedReady, reorderToCart, replaceOrder, transitionOrder,
  type OrderAction,
} from "@/lib/order-logic";
import { riderActiveDeliveries } from "@/lib/rider-logic";
import { customerVisibleShops, isShopApproved } from "@/lib/shop-registration";
import { isNeonAuthConfigured, neonAuth } from "@/lib/neon-auth";
import { fetchNeonProfile } from "@/lib/api-client";
import {
  cancelNeonOrder, listNeonOrders, listNeonShopOrders, listNeonRiderOrders, listNeonAdminOrders,
  setNeonRiderOnline, updateNeonRiderDelivery, updateNeonShopOrder,
} from "@/lib/neon-orders";
import { isSupabaseConfigured } from "@/lib/supabase-config";
import { NEON_API_URL, chooseCatalogue, fetchApiCatalogue } from "@/lib/catalogue-api";
import {
  fetchRemoteSlice, getSupabase, mergeRemoteSlice,
  syncStateDiff, visibleTabs, type Profile,
} from "@/lib/supabase";
import { CategoryIcon, Chip, ConfirmDialog, EmptyState, LogoMark, PinIcon, PrimaryBtn, Sheet, SplashScreen, Stepper, artClass, inputCls } from "./ui";
import {
  ALL_CATEGORY_NAME, categoryColor, categoryNamesForShop,
  ensureShopCategories, shopMatchesCategory,
} from "@/lib/shop-categories";

const viewFallback = () => (
  <div className="space-y-2 px-3.5 pt-4" aria-label="ဖွင့်နေပါသည်">
    {[0,1,2].map(i=>(<div key={i} className="skeleton h-24 rounded-[22px]" />))}
  </div>
);
const Checkout = dynamic(() => import("./Orders").then(m => m.Checkout), { ssr: false, loading: viewFallback });
const CustomerOrders = dynamic(() => import("./Orders").then(m => m.CustomerOrders), { ssr: false, loading: viewFallback });
const Owner = dynamic(() => import("./Owner").then(m => m.Owner), { ssr: false, loading: viewFallback });
const Admin = dynamic(() => import("./Admin").then(m => m.Admin), { ssr: false, loading: viewFallback });
const RiderView = dynamic(() => import("./Rider").then(m => m.RiderView), { ssr: false, loading: viewFallback });
const AuthScreen = dynamic(() => import("./Auth").then(m => m.AuthScreen), { ssr: false, loading: viewFallback });
const NeonAuthScreen = dynamic(() => import("./Auth").then(m => m.NeonAuthScreen), { ssr: false, loading: viewFallback });
const OwnerOrders = dynamic(() => import("./Orders").then(m => m.OwnerOrders), { ssr: false, loading: viewFallback });
const NeonAdmin = dynamic(() => import("./NeonAdmin").then(m => m.NeonAdmin), { ssr: false, loading: viewFallback });

type View = "home" | "cart" | "checkout" | "orders" | "owner" | "admin" | "rider" | "profile";

export default function App() {
  const neonMode = isNeonAuthConfigured;
  const neonAuthClient = neonAuth;
  const sb = neonMode ? null : getSupabase();
  // Neon Auth is deliberately isolated from the legacy Supabase data client.
  const connected = !neonMode && isSupabaseConfigured() && sb !== null;
  const authRequired = neonMode || connected;
  const [state, setRawState] = useState<AppState | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [authChecked, setAuthChecked] = useState(!authRequired);
  const [guest, setGuest] = useState(false);
  const [remoteError, setRemoteError] = useState("");
  const [catalogueSource, setCatalogueSource] = useState<"api" | "demo">("demo");
  const demoCatalogueRef = useRef<{ wards: Ward[]; shops: Shop[]; items: MenuItem[] } | null>(null);
  const profileRef = useRef<Profile | null>(null);
  profileRef.current = profile;
  const syncChain = useRef<Promise<void>>(Promise.resolve());

  // Connected mode: state အပြောင်းအလဲတိုင်းကို Supabase ဆီ diff sync ပို့တယ်။
  // Demo mode မှာတော့ အရင်အတိုင်း စက်ထဲမှာပဲ သိမ်းတယ်။
  const setState: React.Dispatch<React.SetStateAction<AppState | null>> = (action) => {
    setRawState((prev) => {
      const next = typeof action === "function"
        ? (action as (p: AppState | null) => AppState | null)(prev)
        : action;
      if (connected && sb && profileRef.current && prev && next && next !== prev) {
        const from = prev; const to = next; const prof = profileRef.current;
        syncChain.current = syncChain.current
          .then(() => syncStateDiff(sb, from, to, { profile: prof }))
          .catch(async () => {
            showToast("သိမ်းတာ မအောင်မြင်ပါ — နောက်ဆုံးအခြေအနေကို ပြန်ဖတ်နေပါတယ်");
            try {
              const slice = await fetchRemoteSlice(sb);
              setRawState((cur) => (cur ? mergeRemoteSlice(cur, slice) : cur));
            } catch { /* offline — နောက် realtime/fetch မှာ ပြန်ကိုက်မယ် */ }
          });
      }
      return next;
    });
  };
  const [view, setView] = useState<View>("home");
  const [shopDetailId, setShopDetailId] = useState<string | null>(null);
  const [focusOrderId, setFocusOrderId] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const initial = loadState();
    demoCatalogueRef.current = { wards: initial.wards, shops: initial.shops, items: initial.items };
    // Connected mode: remote data မရောက်ခင် demo data ကို အစစ်လို မပြပါ။
    setRawState(connected
      ? { ...initial, shops: [], items: [], orders: [], riders: [], cart: clearCart() }
      : initial);
    // Slice 2: catalogue API ရှိရင် အစစ်ဖတ်တယ်၊ မရရင် နမူနာ demo အတိုင်းပဲ။
    if (!connected) {
      let alive = true;
      void fetchApiCatalogue(NEON_API_URL).then((api) => {
        if (!alive || !api) return;
        const chosen = chooseCatalogue(api, demoCatalogueRef.current!);
        if (chosen.source !== "api") return;
        setCatalogueSource("api");
        setRawState((cur) => (cur ? {
          ...cur, wards: chosen.wards, shops: chosen.shops, items: chosen.items,
          selectedWardId: chosen.wards.some((w) => w.id === cur.selectedWardId)
            ? cur.selectedWardId : chosen.wards[0].id,
          cart: chosen.shops.some((s) => s.id === cur.cart.shopId) ? cur.cart : clearCart(),
        } : cur));
      });
      return () => { alive = false; };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!state || connected) return;
    // Neon server orders are never cached in browser local storage.
    const localState = neonMode ? { ...state, orders: [], riders: [], currentRiderId: null } : state;
    // API catalogue ကို on-device demo data အဖြစ် မသိမ်းပါ။
    if (catalogueSource === "api" && demoCatalogueRef.current) {
      saveState({ ...localState, ...demoCatalogueRef.current, cart: clearCart(), orders: [] });
    } else {
      saveState(localState);
    }
  }, [state, connected, catalogueSource, neonMode]);

  useEffect(() => {
    if (!neonMode || !state) return;
    let alive = true;
    // Never retain another session's locally cached orders in Neon mode.
    setRawState((current) => current ? { ...current, orders: [] } : current);
    if (profile?.role !== "customer" && profile?.role !== "shop_owner" && profile?.role !== "rider" && profile?.role !== "admin") return () => { alive = false; };
    const loadOrders = profile.role === "customer" ? listNeonOrders
      : profile.role === "shop_owner" ? listNeonShopOrders
      : profile.role === "rider" ? listNeonRiderOrders : listNeonAdminOrders;
    void loadOrders().then((orders) => {
      if (!alive) return;
      setRawState((current) => current ? { ...current, orders } : current);
      setRemoteError("");
    }).catch(() => {
      if (alive) setRemoteError(profile?.role === "shop_owner"
        ? "ဆိုင်၏ Order များကို Neon မှ ပြန်ဖတ်မရပါ — အင်တာနက်ကို စစ်ပေးပါ"
        : "မှာထားသော Order များကို Neon မှ ပြန်ဖတ်မရပါ — အင်တာနက်ကို စစ်ပေးပါ");
    });
    return () => { alive = false; };
  }, [neonMode, profile?.id, profile?.role, state?.schemaVersion]);

  // Auth/session lifecycle. Neon identity is resolved only by the Neon Function API;
  // the legacy Supabase data layer remains disabled while Neon Auth is configured.
  useEffect(() => {
    if (neonMode) {
      const auth = neonAuth;
      if (!auth) {
        setRemoteError("Neon Auth configuration မပြည့်စုံပါ");
        setAuthChecked(true);
        return;
      }
      const authClient = auth;
      let alive = true;
      let revision = 0;
      async function loadNeonSession() {
        const current = ++revision;
        try {
          const { data, error } = await authClient.adapter.getSession();
          if (error) throw error;
          if (!data.session) {
            if (!alive || current !== revision) return;
            setRawState((cur) => cur ? { ...cur, orders: [], riders: [], currentRiderId: null } : cur);
            setProfile(null);
            setRemoteError("");
            setAuthChecked(true);
            return;
          }
          const verifiedProfile = await fetchNeonProfile();
          if (!alive || current !== revision) return;
          // Clear any prior account's local order snapshot before exposing the new role.
          setRawState((cur) => cur ? { ...cur, orders: [] } : cur);
          setProfile(verifiedProfile);
          setView(verifiedProfile.role === "rider" ? "rider" : verifiedProfile.role === "admin" ? "admin" : "home");
          setRawState((cur) => cur ? {
            ...cur,
            riders: verifiedProfile.rider ? [verifiedProfile.rider] : [],
            currentRiderId: verifiedProfile.riderId,
          } : cur);
          setRemoteError("");
          setGuest(false);
          setAuthChecked(true);
          if (verifiedProfile.role === "rider" && verifiedProfile.riderId) {
            setRawState((cur) => (cur ? { ...cur, currentRiderId: verifiedProfile.riderId } : cur));
          } else {
            setRawState((cur) => (cur ? { ...cur, currentRiderId: null } : cur));
          }
        } catch (cause) {
          if (!alive || current !== revision) return;
          setRawState((cur) => cur ? { ...cur, orders: [], riders: [], currentRiderId: null } : cur);
          setProfile(null);
          setRemoteError(cause instanceof Error ? cause.message : "Neon account verification မအောင်မြင်ပါ");
          setAuthChecked(true);
        }
      }
      void loadNeonSession();
      const { data: authSub } = authClient.adapter.onAuthStateChange(() => {
        void loadNeonSession();
      });
      return () => {
        alive = false;
        revision += 1;
        authSub.subscription.unsubscribe();
      };
    }

    if (!connected || !sb) return;
    let alive = true;
    async function resuccess() {
      try {
        const slice = await fetchRemoteSlice(sb!);
        if (!alive) return;
        setRemoteError("");
        setRawState((cur) => (cur ? mergeRemoteSlice(cur, slice) : cur));
      } catch {
        if (alive) setRemoteError("Supabase နဲ့ ချိတ်လို့မရပါ — config နဲ့ အင်တာနက် စစ်ပေးပါ");
      }
    }
    async function loadSession() {
      const { data } = await sb!.auth.getSession();
      const user = data.session?.user;
      if (!alive) return;
      if (user) {
        try {
          const prof = await (await import("@/lib/supabase")).fetchProfile(sb!, user.id);
          if (!alive) return;
          setProfile(prof);
          if (prof?.role === "rider" && prof.riderId) {
            setRawState((cur) => (cur ? { ...cur, currentRiderId: prof.riderId } : cur));
          }
        } catch {
          if (alive) setRemoteError("Profile ဖတ်လို့မရပါ — schema.sql run ပြီးပြီလား စစ်ပေးပါ");
        }
      } else {
        setProfile(null);
      }
      setAuthChecked(true);
      await resuccess();
    }
    void loadSession();
    const { data: authSub } = sb.auth.onAuthStateChange(() => { void loadSession(); });
    const channel = sb.channel("shwe-live")
      .on("postgres_changes", { event: "*", schema: "public" }, () => { void resuccess(); })
      .subscribe();
    return () => {
      alive = false;
      authSub.subscription.unsubscribe();
      void sb.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, neonMode]);

  // Auto-cancel pending orders the shop did not accept in time.
  useEffect(() => {
    const tick = () => {
      setState((st) => {
        if (!st) return st;
        const { orders, timedOut } = applyAutoCancel(st.orders);
        if (timedOut.length === 0) return st;
        showToast(`Order ${timedOut[0].code} ကို ဆိုင်လက်မခံလို့ ပယ်လိုက်ပါပြီ`);
        return { ...st, orders };
      });
    };
    tick();
    const t = setInterval(tick, 15000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function showToast(msg: string) {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 2600);
  }

  async function handleNeonSignOut() {
    const authClient = neonAuth;
    if (!authClient) return;
    try {
      const { error } = await authClient.adapter.signOut();
      if (error) throw error;
      setProfile(null);
      setGuest(false);
      setRemoteError("");
      setRawState((cur) => cur ? { ...cur, currentRiderId: null } : cur);
      setView("home");
    } catch {
      showToast("အကောင့်ထွက်မအောင်မြင်ပါ — ထပ်ကြိုးစားပါ");
    }
  }

  if (authRequired && authChecked && !profile && !guest) {
    return (
      <div>
        {neonMode
          ? <NeonAuthScreen showToast={showToast} onDone={() => setGuest(false)}
              onOwnerDone={() => window.location.reload()} onGuest={() => setGuest(true)} />
          : sb ? <AuthScreen sb={sb} showToast={showToast} onDone={() => setGuest(false)} onGuest={() => setGuest(true)} /> : null}
        {remoteError && <p role="alert" className="mx-4 mt-3 rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm font-bold text-danger">{remoteError}</p>}
      </div>
    );
  }

  if (!state || (authRequired && !authChecked)) {
    return <SplashScreen />;
  }

  const selectedWard = state.wards.find((w) => w.id === state.selectedWardId) ?? state.wards[0];
  const cartShop = state.shops.find((s) => s.id === state.cart.shopId);
  const totals = cartTotals(state.cart, state.items, cartShop, selectedWard);
  const pendingCount = state.orders.filter((o) => o.status === "pending").length;
  const activeOrderCount = state.orders.filter(isActiveOrder).length;
  const unassignedReadyCount = state.orders.filter(isUnassignedReady).length;
  const failedCount = state.orders.filter((o) => o.status === "delivery_failed").length;
  const adminAttentionCount = pendingCount + unassignedReadyCount + failedCount;
  const tabs = neonMode
    ? { home: profile?.role === "customer", cart: profile?.role === "customer", orders: profile?.role === "customer", owner: profile?.role === "shop_owner", admin: profile?.role === "admin", rider: profile?.role === "rider" }
    : visibleTabs(authRequired, profile);
  const riderBadgeCount = state.currentRiderId
    ? riderActiveDeliveries(state.orders, state.currentRiderId).length
    : state.orders.filter((o) => o.riderId && (o.status === "assigned" || o.status === "picked_up")).length;

  async function handleOrderAction(order: Order, action: OrderAction, reason?: string, prepExtraMinutes?: number) {
    if (neonMode) {
      try {
        if (profile?.role === "customer" && action === "cancel") {
          const updated = await cancelNeonOrder(order.id, reason ?? "Customer cancelled");
          setState((st) => (st ? { ...st, orders: replaceOrder(st.orders, updated) } : st));
          showToast(`Order ${order.code} ကို ပယ်ပြီးပါပြီ`);
          return;
        }
        if (profile?.role === "shop_owner" && ["accept", "reject", "preparing", "ready"].includes(action)) {
          await updateNeonShopOrder(order.id, action as "accept" | "reject" | "preparing" | "ready", {
            reason, prepExtraMinutes,
          });
          const orders = await listNeonShopOrders();
          setState((st) => (st ? { ...st, orders } : st));
          showToast(action === "accept" ? `Order ${order.code} လက်ခံပြီးပါပြီ`
            : action === "reject" ? `Order ${order.code} ငြင်းပြီးပါပြီ`
            : action === "preparing" ? "ပြင်ဆင်နေပြီလို့ မှတ်ပြီးပါပြီ" : "Order အသင့်ဖြစ်ပြီလို့ မှတ်ပြီးပါပြီ");
          return;
        }
        showToast("ဤ Order လုပ်ဆောင်ချက်ကို ခွင့်မပြုပါ");
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        showToast(message.includes("Invalid order transition")
          ? "Order အခြေအနေ ပြောင်းလဲသွားပါပြီ — ပြန်လည်စစ်ဆေးပါ"
          : message.includes("Reject reason required") ? "ငြင်းပယ်ရသည့် အကြောင်းရင်း ထည့်ပေးပါ"
          : "Order လုပ်ဆောင်ချက် မအောင်မြင်ပါ — ပြန်စစ်ပြီး ထပ်ကြိုးစားပါ");
      }
      return;
    }
    const result = action === "accept"
      ? acceptWithPrep(order, prepExtraMinutes ?? 0)
      : transitionOrder(order, action, Date.now(), reason);
    if (!result.ok) { showToast("ဒီအခြေအနေမှာ ဒီလုပ်ဆောင်ချက် လုပ်လို့မရပါ"); return; }
    setState((st) => (st ? { ...st, orders: replaceOrder(st.orders, result.order) } : st));
    showToast(
      action === "accept" ? `Order ${order.code} ကို လက်ခံပြီးပါပြီ${prepExtraMinutes ? ` (ပြင်ဆင် +${prepExtraMinutes} မိနစ်)` : ""}`
      : action === "reject" ? `Order ${order.code} ကို ငြင်းပြီးပါပြီ`
      : action === "preparing" ? "ပြင်ဆင်နေပြီလို့ မှတ်ပြီးပါပြီ"
      : action === "ready" ? "အသင့်ဖြစ်ပြီလို့ မှတ်ပြီးပါပြီ"
      : `Order ${order.code} ကို ပယ်ပြီးပါပြီ`,
    );
  }

  async function handleNeonRiderOnline(isOnline: boolean) {
    const result = await setNeonRiderOnline(isOnline);
    setState((st) => st ? {
      ...st,
      riders: st.riders.map((r) => r.id === profile?.riderId ? { ...r, isOnline: result.isOnline } : r),
    } : st);
  }

  async function handleNeonRiderDelivery(
    orderId: string,
    action: "pickup" | "delivered" | "failed",
    options: { codCollectedMmk?: number; codNote?: string; reason?: string } = {},
  ) {
    const updated = await updateNeonRiderDelivery(orderId, action, options);
    // Preserve the server-confirmed transition even if the follow-up list refresh fails.
    setState((st) => st ? { ...st, orders: replaceOrder(st.orders, updated) } : st);
    try {
      const orders = await listNeonRiderOrders();
      setState((st) => st ? { ...st, orders } : st);
      setRemoteError("");
    } catch {
      setRemoteError("လုပ်ဆောင်ချက်ကို Server မှ အတည်ပြုပြီးပါပြီ၊ သို့သော် Rider Order စာရင်းကို ပြန်လည်ဖတ်မရပါ။ Refresh လုပ်ပြီး စစ်ဆေးပါ။");
    }
  }

  function handleReorder(order: Order) {
    const result = reorderToCart(order, state!.cart, state!.shops, state!.items);
    if (!result.ok) {
      showToast(
        result.reason === "other-shop" ? "ခြင်းထဲမှာ တခြားဆိုင်က ပစ္စည်း ရှိနေပါတယ် — အရင် ရှင်းပေးပါ"
        : result.reason === "shop-closed" ? "ဆိုင် ပိတ်ထားလို့ ပြန်မှာလို့မရပါ"
        : "ပြန်မှာစရာ ပစ္စည်း မရှိတော့ပါ",
      );
      return;
    }
    setState((st) => (st ? { ...st, cart: result.cart } : st));
    setView("cart");
    showToast(
      result.skipped.length
        ? `ခြင်းထဲ ထည့်ပြီးပါပြီ · ကုန်နေလို့ ကျန်ခဲ့တာ: ${result.skipped.join(", ")}`
        : "ခြင်းထဲ ထည့်ပြီးပါပြီ",
    );
  }

  const cartBarVisible = totals.itemCount > 0 && view === "home";
  return (
    <div className={`app-column mx-auto min-h-dvh w-full max-w-[440px] md:max-w-[720px] ${cartBarVisible ? "pb-52" : "pb-28"}`}>
      <header className="glass-header sticky top-0 z-30 text-ink">
        <div className="px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <LogoMark size={34} />
              <div className="min-w-0">
                <h1 className="flex items-center gap-1.5 whitespace-nowrap leading-tight">
                  <span className="whitespace-nowrap text-[17px] font-black tracking-[0.1em]"><span className="text-ink">BIG</span> <span className="text-primary">BIG</span></span>
                  {!connected && (
                    <span data-testid="demo-badge" className="rounded-full bg-white/70 px-1.5 py-px text-[9px] font-extrabold text-primary ring-1 ring-primary/40">
                      {catalogueSource === "api" ? "ဆိုင် အစစ် · order နမူနာ" : "နမူနာ demo"}
                    </span>
                  )}
                </h1>
                <p className="mt-0.5 whitespace-nowrap text-[11px] font-semibold leading-snug text-ink/70">{state.cityName} · အစားအစာ ပို့ဆောင်မှု</p>
              </div>
            </div>
            {authRequired && !profile && (
              <button type="button" data-testid="nav-signin" onClick={() => setGuest(false)}
                className="glass-chip flex min-h-[44px] shrink-0 items-center rounded-full px-4 text-sm font-extrabold text-teal transition active:scale-[0.97]">
                ဝင်ရန်
              </button>
            )}
            {neonMode && profile && (
              <button type="button" data-testid="neon-signout" onClick={() => void handleNeonSignOut()}
                className="glass-chip min-h-[42px] shrink-0 rounded-full px-3 text-xs font-extrabold text-teal">
                ထွက်ရန်
              </button>
            )}
            {tabs.home && (
              <button type="button" data-testid="nav-profile" aria-label="ကိုယ်ရေး"
                aria-current={view === "profile" ? "page" : undefined}
                onClick={() => { setView("profile"); setShopDetailId(null); }}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition active:scale-[0.97] ${view === "profile" ? "primary-grad text-primary-ink shadow-primary ring-1 ring-primary/60" : "glass-chip text-teal"}`}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                  <circle cx="12" cy="8" r="3.6" /><path d="M5 20c1.2-3.4 3.8-5 7-5s5.8 1.6 7 5" />
                </svg>
              </button>
            )}
            {tabs.rider && (<button type="button" data-testid="nav-rider" onClick={() => { setView("rider"); setShopDetailId(null); }}
              aria-current={view === "rider" ? "page" : undefined}
              className={`relative flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-extrabold transition active:scale-[0.97] ${view === "rider" ? "primary-grad text-primary-ink shadow-primary ring-1 ring-primary/60" : "glass-chip text-teal"}`}>
              Rider
              {riderBadgeCount > 0 && (
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1 text-[11px] font-extrabold text-white shadow" data-testid="nav-badge-rider">
                  {riderBadgeCount}
                </span>
              )}
            </button>)}
          </div>
        </div>
        
      </header>

      <main className="px-3.5 pt-3">
        {remoteError && (
          <p role="alert" data-testid="remote-error" className="mb-3 rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm font-bold text-danger ring-1 ring-danger/20">
            {remoteError}
          </p>
        )}
        {view === "home" && !shopDetailId && (
          <Home state={state} setState={setState} selectedWard={selectedWard}
            onOpenShop={(id) => setShopDetailId(id)} showToast={showToast} />
        )}
        {view === "home" && shopDetailId && (
          <ShopDetail state={state} setState={setState} shopId={shopDetailId} selectedWard={selectedWard}
            onBack={() => setShopDetailId(null)} showToast={showToast} />
        )}
        {view === "cart" && (
          <CartView state={state} setState={setState} selectedWard={selectedWard} showToast={showToast}
            onBrowse={() => { setView("home"); setShopDetailId(null); }}
            onCheckout={() => {
              if (authRequired && !profile) { setGuest(false); showToast("Order တင်ဖို့ အကောင့်ဝင်ပေးပါ"); return; }
              if (neonMode && profile?.role !== "customer") { showToast("Customer အကောင့်ဖြင့်သာ Order တင်နိုင်ပါသည်"); return; }
              setView("checkout");
            }} />
        )}
        {view === "checkout" && (
          <Checkout state={state} setState={setState} selectedWard={selectedWard} showToast={showToast} neonMode={neonMode}
            onBack={() => setView(state.cart.lines.length ? "cart" : "home")}
            onDone={(order) => {
              setState((st) => (st ? { ...st, orders: [order, ...st.orders], cart: clearCart() } : st));
              setFocusOrderId(order.id);
              setView("orders");
              showToast(`Order ${order.code} တင်ပြီးပါပြီ`);
            }} />
        )}
        {view === "orders" && (
          <CustomerOrders state={state} focusOrderId={focusOrderId} showToast={showToast}
            onCancel={(order) => handleOrderAction(order, "cancel", "Customer က ပယ်လိုက်ပါတယ်")}
            onReorder={handleReorder}
            onBrowse={() => { setView("home"); setShopDetailId(null); }} />
        )}
        {view === "profile" && (
          <CustomerProfileView state={state} setState={setState} showToast={showToast}
            connected={connected}
            onOpenShop={(id) => { setView("home"); setShopDetailId(id); }}
            onBrowseOrders={() => setView("orders")} />
        )}
        {view === "owner" && (
          neonMode ? (
            profile?.role === "shop_owner" && state.shops.some((shop) => shop.id === profile.shopId)
              ? <OwnerOrders state={state} shop={state.shops.find((shop) => shop.id === profile.shopId)!}
                  onAction={handleOrderAction} showToast={showToast} />
              : <EmptyState title="ဆိုင်အချက်အလက် မရရှိသေးပါ" body="Admin က သတ်မှတ်ပေးထားသော ဆိုင်အချက်အလက်ကို ပြန်စစ်ပေးပါ။" />
          ) : (
            <Owner state={state} setState={setState} showToast={showToast} onOrderAction={handleOrderAction}
              ownShopId={authRequired && profile?.role === "shop_owner" ? profile.shopId : undefined}
              ownerId={authRequired && profile?.role === "shop_owner" ? profile.id : undefined}
              ownerName={authRequired && profile?.role === "shop_owner" ? profile.name : undefined} />
          )
        )}
        {view === "admin" && (
          neonMode ? profile?.role === "admin"
            ? <NeonAdmin state={state} setState={setState} showToast={showToast} isAppOwner={profile.appOwner === true} />
            : <EmptyState title="Admin ခွင့်ပြုချက် မရှိပါ" body="Server မှ အတည်ပြုထားသော Admin role လိုအပ်ပါသည်။" />
          : <Admin state={state} setState={setState} showToast={showToast}
              connected={connected} profile={profile}
              onSignOut={connected && sb ? () => { void sb.auth.signOut(); setProfile(null); setView("home"); } : undefined} />
        )}
        {view === "rider" && (
          <RiderView state={state} setState={setState} showToast={showToast} neonMode={neonMode}
            onNeonOnline={handleNeonRiderOnline} onNeonDelivery={handleNeonRiderDelivery}
            lockedRiderId={authRequired && profile?.role === "rider" ? profile.riderId : null} />
        )}
      </main>

      {cartBarVisible && (
        <button
          type="button" data-testid="cart-bar"
          onClick={() => setView("cart")}
          className="primary-grad glass-cart fixed inset-x-0 bottom-[92px] z-40 mx-auto flex min-h-[50px] w-[calc(100%-72px)] max-w-[340px] items-center justify-between gap-3 rounded-full px-4 text-sm font-extrabold text-primary-ink shadow-primary transition active:scale-[0.98]"
        >
          <span className="min-w-0 text-left">
            <span className="block">ခြင်း · {totals.itemCount} မျိုး</span>
            {cartShop?.minOrder && totals.subtotal < cartShop.minOrder && (
              <span className="block truncate text-xs font-bold opacity-80" data-testid="cart-bar-min">
                အနည်းဆုံး {formatMMK(cartShop.minOrder)} — နောက်ထပ် {formatMMK(cartShop.minOrder - totals.subtotal)} လို
              </span>
            )}
          </span>
          <span className="shrink-0">{formatMMK(totals.total)} · ကြည့်ရန် ›</span>
        </button>
      )}

      <nav className="fixed inset-x-0 bottom-0 z-40 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" aria-label="အဓိက မီနူး">
        <div className="glass-nav mx-auto grid w-full max-w-[416px] md:max-w-[560px] rounded-[30px] px-1.5 py-1.5"
          style={{ gridTemplateColumns: `repeat(${[tabs.home, tabs.cart, tabs.orders, tabs.owner, tabs.admin].filter(Boolean).length}, minmax(0, 1fr))` }}>
          {(([
            ["home", "ဆိုင်များ", "⌂", 0, tabs.home],
            ["cart", "ခြင်း", "▦", totals.itemCount, tabs.cart],
            ["orders", "Order", "☰", activeOrderCount, tabs.orders],
            ["owner", "ဆိုင်ရှင်", "✎", pendingCount, tabs.owner],
            ["admin", "စီမံခန့်ခွဲ", "⚙", adminAttentionCount, tabs.admin],
          ] as [View, string, string, number, boolean][]).filter(([, , , , show]) => show)).map(([v, label, icon, badge]) => (
            <button
              key={v} type="button" data-testid={`nav-${v}`}
              onClick={() => { setView(v); if (v !== "home") setShopDetailId(null); }}
              aria-current={view === v ? "page" : undefined}
              className={`relative flex min-h-[56px] flex-col items-center justify-center gap-0.5 rounded-full text-xs font-bold transition ${view === v || (v === "cart" && view === "checkout") ? "text-teal" : "text-ink/55"}`}
            >
              <span className={`relative flex items-center justify-center rounded-full leading-none transition ${v === "orders" ? "primary-grad -mt-7 h-14 w-14 text-xl text-primary-ink shadow-primary ring-4 ring-white/70" : `h-8 w-12 text-base ${view === v || (v === "cart" && view === "checkout") ? "primary-grad text-primary-ink shadow-primary" : ""}`}`} aria-hidden>
                {icon}
                {badge > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1 text-[11px] font-extrabold text-white shadow" data-testid={`nav-badge-${v}`}>
                    {badge}
                  </span>
                )}
              </span>
              {label}
            </button>
          ))}
        </div>
      </nav>

      {toast && (
        <div role="status" data-testid="toast"
          className="toast-in glass-toast pointer-events-none fixed inset-x-0 z-[90] top-[calc(env(safe-area-inset-top)+8px)] mx-auto w-fit max-w-[min(300px,calc(100%-48px))] rounded-full px-4 py-2 text-center text-[13px] font-semibold leading-snug text-primary-pale shadow-lg sm:max-w-[340px]">
          {toast}
        </div>
      )}
    </div>
  );
}

/* ------------------------------ Home ------------------------------ */

function Home({ state, setState, selectedWard, onOpenShop, showToast }: {
  state: AppState; setState: React.Dispatch<React.SetStateAction<AppState | null>>;
  selectedWard: Ward; onOpenShop: (id: string) => void; showToast: (m: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("အားလုံး");
  const [wardOnly, setWardOnly] = useState(false);
  const [favOnly, setFavOnly] = useState(false);
  const [sort, setSort] = useState<ShopSort>("open");
  const visibleShops = useMemo(() => customerVisibleShops(state.shops), [state.shops]);
  const categories = useMemo(
    () => [
      { id: "cat-all", name: ALL_CATEGORY_NAME, icon: "plate", color: "turmeric" },
      ...ensureShopCategories(state.shopCategories, visibleShops, state.items),
    ],
    [state.shopCategories, visibleShops],
  );
  const customer = ensureCustomer(state.customer);
  const recentShops = useMemo(
    () => recentlyOrderedShops(state.orders, visibleShops),
    [state.orders, visibleShops],
  );
  const itemMatches = useMemo(
    () => searchMenuItems(visibleShops, state.items, search),
    [visibleShops, state.items, search],
  );

  const filtered = visibleShops.filter((s) => {
    if (!shopMatchesCategory(s, state.items, category)) return false;
    if (wardOnly && s.wardId !== selectedWard.id) return false;
    if (favOnly && !isFavourite(customer, s.id)) return false;
    return shopMatchesQuery(s, state.items, search);
  });
  const shops = sortShops(filtered, sort, selectedWard);

  return (
    <div className="rise space-y-3.5">
      <section aria-label="ပို့ဆောင်မည့် ရပ်ကွက်">
        <h2 className="mb-2 flex items-center gap-2 text-[15px] font-extrabold tracking-tight"><span className="glass-chip flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-teal" aria-hidden><PinIcon size={16} /></span>ပို့ဆောင်မည့် ရပ်ကွက် ရွေးပါ</h2>
        <div className="no-scrollbar -mx-3.5 flex gap-1.5 overflow-x-auto px-3.5 pb-1">
          {state.wards.map((w) => (
            <Chip key={w.id} testId={`ward-${w.id}`} active={w.id === selectedWard.id}
              onClick={() => { setState((s) => (s ? { ...s, selectedWardId: w.id } : s)); showToast(`${w.name} · ပို့ဆောင်ခ ${formatMMK(w.deliveryFee)}`); }}>
              {w.name}
            </Chip>
          ))}
        </div>
        <p className="mt-2 rounded-xl bg-teal px-3.5 py-2.5 text-[13px] text-white/80 shadow" data-testid="ward-fee-info">
          {selectedWard.name} သို့ ပို့ဆောင်ခ <b className="text-primary-pale">{formatMMK(selectedWard.deliveryFee)}</b> · ပို့ဆောင်ချိန် ခန့်မှန်း <b className="text-primary-pale">{selectedWard.deliveryMinutes} မိနစ်</b>
        </p>
      </section>

      <div>
        <input data-testid="search" value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder="ဆိုင် သို့မဟုတ် အစားအစာ ရှာရန်" className="glass-input min-h-[52px] w-full rounded-full px-5 py-2.5 text-base text-ink outline-none transition placeholder:text-ink/45 focus:ring-2 focus:ring-primary-bright" type="search" aria-label="ရှာရန်" />
      </div>

      <div className="no-scrollbar -mx-3.5 flex items-start gap-1 overflow-x-auto px-3.5 pb-1" aria-label="အမျိုးအစား">
        {categories.map((c) => {
          const col = categoryColor(c.color);
          const active = category === c.name;
          return (
          <button key={c.id} type="button" data-testid={`home-category-${c.name}`} aria-pressed={active} onClick={() => setCategory(c.name)}
            className="flex min-h-[44px] w-[72px] shrink-0 flex-col items-center gap-1.5 rounded-3xl px-1 py-1.5 transition active:scale-[0.96]">
            <span className="cat-circle flex h-[56px] w-[56px] items-center justify-center overflow-hidden rounded-full transition"
              style={{
                background: `linear-gradient(150deg, #ffffff 0%, ${col.bg} 55%, ${col.bg} 100%)`,
                boxShadow: active
                  ? `0 0 0 2.5px ${col.ink}, 0 12px 22px -12px ${col.ink}`
                  : undefined,
                transform: active ? "scale(1.06)" : undefined,
              }} aria-hidden>
              <CategoryIcon category={c.name} icon={c.icon} photoDataUrl={c.photoDataUrl} size={c.photoDataUrl ? 56 : 38} />
            </span>
            <span className={`w-full text-center text-xs leading-snug ${active ? "font-extrabold" : "font-semibold text-ink/65"}`}
              style={active ? { color: col.ink } : undefined}>{c.name}</span>
          </button>
          );
        })}
        <span className="mt-2 shrink-0">
          <Chip testId="ward-only" active={wardOnly} onClick={() => setWardOnly(!wardOnly)}>ဒီရပ်ကွက်က ဆိုင်များသာ</Chip>
        </span>
      </div>

      {!search.trim() && recentShops.length > 0 && (
        <section aria-label="မကြာသေးခင်က မှာခဲ့သော ဆိုင်များ">
          <h3 className="mb-1.5 text-[13px] font-extrabold text-ink/60">မကြာသေးခင်က မှာခဲ့သော ဆိုင်များ</h3>
          <div className="no-scrollbar -mx-3.5 flex gap-1.5 overflow-x-auto px-3.5 pb-1">
            {recentShops.map((shop) => (
              <Chip key={shop.id} testId={`home-recent-${shop.id}`} onClick={() => onOpenShop(shop.id)}>
                {shop.name}
              </Chip>
            ))}
          </div>
        </section>
      )}

      {search.trim() && itemMatches.length > 0 && (
        <section aria-label="အစားအစာ ရှာဖွေမှု ရလဒ်" className="space-y-2">
          <h3 className="text-[13px] font-extrabold text-ink/60">အစားအစာများ</h3>
          {itemMatches.map(({ item, shop }) => (
            <button key={item.id} type="button" data-testid={`search-item-${item.id}`}
              onClick={() => onOpenShop(shop.id)}
              className="card-premium flex w-full min-h-[56px] items-center justify-between gap-3 rounded-[16px] p-3 text-left transition active:scale-[0.99]">
              <span className="min-w-0">
                <span className="block truncate font-extrabold leading-normal">{item.name}</span>
                <span className="block truncate text-[13px] font-semibold text-ink/55">
                  {shop.name}{item.isAvailable ? "" : " · ကုန်ပြီ"}{isShopOpenNow(shop) ? "" : ` · ${shopClosedLabel(shop) ?? "ပိတ်ထားသည်"}`}
                </span>
              </span>
              <span className="shrink-0 font-extrabold text-danger">{formatMMK(item.price)}</span>
            </button>
          ))}
        </section>
      )}

      <div className="no-scrollbar -mx-3.5 flex items-center gap-1.5 overflow-x-auto px-3.5 pb-1" aria-label="စီရန်">
        <span className="shrink-0 text-[13px] font-extrabold text-ink/55">စီရန်</span>
        {(Object.keys(SHOP_SORT_LABELS) as ShopSort[]).map((mode) => (
          <Chip key={mode} testId={`sort-${mode}`} active={sort === mode} onClick={() => setSort(mode)}>
            {SHOP_SORT_LABELS[mode]}
          </Chip>
        ))}
        <Chip testId="fav-only" active={favOnly} onClick={() => setFavOnly(!favOnly)}>♥ အကြိုက်ဆုံးသာ</Chip>
      </div>

      <section aria-label="ဆိုင်စာရင်း" className="grid gap-2 md:grid-cols-2">
        {shops.length === 0 && (
          <EmptyState title={favOnly ? "အကြိုက်ဆုံး ဆိုင် မရှိသေးပါ" : "ဆိုင် မတွေ့ပါ"}
            body={favOnly ? "ဆိုင်ကတ်မှာ ♥ ကို နှိပ်ပြီး အကြိုက်ဆုံး ဆိုင် သိမ်းထားလို့ရပါတယ်။" : "ရှာထားတာ သို့မဟုတ် ရွေးထားတဲ့ အမျိုးအစားနဲ့ ကိုက်ညီတဲ့ ဆိုင် မရှိသေးပါ။"} />
        )}
        {shops.map((shop, shopIdx) => {
          const ward = state.wards.find((w) => w.id === shop.wardId);
          const openNow = isShopOpenNow(shop);
          const openBadge = (
            <span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-extrabold ${openNow ? "bg-success-soft text-success ring-1 ring-success/25" : "bg-black/10 text-ink/55"}`}>
              {openNow ? "● ဖွင့်ထားသည်" : shopClosedLabel(shop) ?? "ပိတ်ထားသည်"}
            </span>
          );
          const metaChips = (
            <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-teal">
              <span className="rounded-full bg-primary-soft px-2 py-0.5 ring-1 ring-primary/30">ခန့်မှန်း {etaMinutes(shop, selectedWard)} မိနစ်</span>
              <span className="text-ink/55">ပို့ခ {formatMMK(selectedWard.deliveryFee)}</span>
              {shop.minOrder ? <span className="text-ink/55">အနည်းဆုံး {formatMMK(shop.minOrder)}</span> : null}
            </span>
          );
          const demoBadge = shop.isDemo ? (
            <span className="ml-1.5 rounded-full bg-primary-soft px-1.5 py-px text-[11px] font-bold text-primary ring-1 ring-primary/30">နမူနာ</span>
          ) : null;

          /* Shop photo = full-card cover (owner/Admin upload). Without a
             photo the card keeps the compact gradient-initial row. */
          if (shop.coverPhotoDataUrl) {
            return (
              <article key={shop.id} className="card-premium relative overflow-hidden !rounded-[20px]">
                <button type="button" data-testid={`shop-${shop.id}`} onClick={() => onOpenShop(shop.id)}
                  className="block w-full text-left transition active:scale-[0.995]" aria-label={`${shop.name} ဆိုင်ဖွင့်ရန်`}>
                  <span className="relative block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={shop.coverPhotoDataUrl} alt="" data-testid={`shop-cover-${shop.id}`}
                      className={`h-[150px] w-full object-cover ${openNow ? "" : "art-dim"}`} />
                    <span className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/70 via-black/30 to-transparent" aria-hidden />
                    <span className="absolute left-3 top-3">{openBadge}</span>
                    <span className="absolute inset-x-3 bottom-2.5 text-white">
                      <span className="block text-[17px] font-extrabold leading-normal tracking-tight drop-shadow-[0_1px_6px_rgba(0,0,0,0.6)]">{shop.name}</span>
                      <span className="block text-xs font-bold text-white/90 drop-shadow-[0_1px_4px_rgba(0,0,0,0.6)]">
                        {shop.category} · {ward?.name ?? ""}{demoBadge}
                      </span>
                    </span>
                  </span>
                  <span className="block px-3.5 pb-3 pt-2">
                    {shop.description && <span className="block truncate text-[13px] text-ink/65">{shop.description}</span>}
                    {metaChips}
                  </span>
                </button>
                <span className="absolute right-2.5 top-2.5">
                  <FavouriteButton shopName={shop.name} testId={`fav-${shop.id}`}
                    active={isFavourite(customer, shop.id)}
                    onToggle={() => toggleFavouriteInState(setState, shop, showToast)} />
                </span>
              </article>
            );
          }

          return (
            <div key={shop.id} className={`card-premium ${shopIdx % 2 === 1 ? "card-tint-teal" : ""} flex w-full items-center gap-1 p-3 pr-2`}>
            <button type="button" data-testid={`shop-${shop.id}`} onClick={() => onOpenShop(shop.id)}
              className="flex min-w-0 flex-1 items-center gap-3 text-left transition active:scale-[0.99]">
              <span className={`art ${artClass(shop.category)} ${openNow ? "" : "art-dim"} flex h-14 w-14 shrink-0 items-center justify-center rounded-[14px] shadow-sm`} aria-hidden>
                <span className="text-lg font-extrabold text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.5)]">{shop.name.slice(0, 1)}</span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0">
                    <span className="block text-[15px] font-extrabold leading-normal tracking-tight">{shop.name}</span>
                    <span className="block text-xs font-semibold text-ink/55">
                      {shop.category} · {ward?.name ?? ""}{demoBadge}
                    </span>
                  </span>
                  {openBadge}
                </span>
                {shop.description && <span className="mt-0.5 block truncate text-[13px] text-ink/65">{shop.description}</span>}
                {metaChips}
              </span>
            </button>
            <FavouriteButton shopName={shop.name} testId={`fav-${shop.id}`}
              active={isFavourite(customer, shop.id)}
              onToggle={() => toggleFavouriteInState(setState, shop, showToast)} />
            </div>
          );
        })}
      </section>
    </div>
  );
}

/* --------------------------- Shop detail --------------------------- */

function ShopDetail({ state, setState, shopId, selectedWard, onBack, showToast }: {
  state: AppState; setState: React.Dispatch<React.SetStateAction<AppState | null>>;
  shopId: string; selectedWard: Ward; onBack: () => void; showToast: (m: string) => void;
}) {
  const foundShop = state.shops.find((s) => s.id === shopId);
  const shop = foundShop && isShopApproved(foundShop) ? foundShop : undefined;
  const [optionItem, setOptionItem] = useState<MenuItem | null>(null);
  const [menuSearch, setMenuSearch] = useState("");
  const [activeCat, setActiveCat] = useState<string | null>(null);
  const [pendingOtherShop, setPendingOtherShop] = useState<{ item: MenuItem; qty: number; option?: string; note?: string } | null>(null);

  if (!shop) {
    return (
      <div className="rise space-y-3">
        <BackBtn onBack={onBack} />
        <EmptyState title="ဆိုင် မတွေ့တော့ပါ" body="ဒီဆိုင်ကို ဖယ်ရှားလိုက်ပြီ ဖြစ်နိုင်ပါတယ်။" />
      </div>
    );
  }

  const allItems = state.items.filter((i) => i.shopId === shop.id);
  const mq = menuSearch.trim().toLowerCase();
  const items = mq
    ? allItems.filter((i) => `${i.name} ${i.description} ${i.category}`.toLowerCase().includes(mq))
    : allItems;
  const cats = categoryNamesForShop(
    ensureShopCategories(state.shopCategories, state.shops, state.items),
    state.items, shop.id,
  ).filter((c) => items.some((i) => (i.category || "အခြား") === c));
  const openNow = isShopOpenNow(shop);
  const customer = ensureCustomer(state.customer);

  function doAdd(item: MenuItem, qty: number, option?: string, note?: string) {
    const result = addToCart(state.cart, shop!, item, qty, option, note);
    if (result.ok) {
      setState((s) => (s ? { ...s, cart: result.cart } : s));
      showToast(`${item.name} ကို ခြင်းထဲ ထည့်ပြီးပါပြီ`);
    } else if (result.reason === "other-shop") {
      setPendingOtherShop({ item, qty, option, note });
    } else if (result.reason === "sold-out") {
      showToast("ဒီအစားအစာ ကုန်နေပါတယ်");
    } else {
      showToast("ဆိုင် ပိတ်ထားပါတယ်");
    }
  }

  function requestAdd(item: MenuItem) {
    if (!isShopOpenNow(shop!)) { showToast(shop!.isSuspended ? "ဆိုင် ယာယီရပ်ထားပါတယ်" : "ဆိုင် ပိတ်ထားပါတယ်"); return; }
    if (!item.isAvailable) { showToast("ဒီအစားအစာ ကုန်နေပါတယ်"); return; }
    if (item.options && item.options.length > 0) setOptionItem(item);
    else doAdd(item, 1);
  }

  return (
    <div className="rise space-y-3.5">
      <BackBtn onBack={onBack} />
      {shop.coverPhotoDataUrl && (
        <div className="card-premium relative overflow-hidden !rounded-[20px]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={shop.coverPhotoDataUrl} alt="" data-testid="shop-detail-cover"
            className={`h-[176px] w-full object-cover ${openNow ? "" : "art-dim"}`} />
          <span className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/70 via-black/30 to-transparent" aria-hidden />
          <span className="absolute inset-x-3.5 bottom-3 text-white">
            <span className="block text-[19px] font-extrabold leading-normal tracking-tight drop-shadow-[0_1px_6px_rgba(0,0,0,0.6)]">{shop.name}</span>
            <span className="block text-xs font-bold text-white/90 drop-shadow-[0_1px_4px_rgba(0,0,0,0.6)]">
              {shop.category} · {state.wards.find((w) => w.id === shop.wardId)?.name ?? ""}
            </span>
          </span>
        </div>
      )}
      <section className="card-premium flex items-center gap-3 rounded-[16px] p-3">
        {!shop.coverPhotoDataUrl && (
          <span className={`art ${artClass(shop.category)} ${openNow ? "" : "art-dim"} flex h-14 w-14 shrink-0 items-center justify-center rounded-[14px] shadow-sm`} aria-hidden>
            <span className="text-lg font-extrabold text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.5)]">{shop.name.slice(0, 1)}</span>
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-[16px] font-extrabold leading-normal tracking-tight">{shop.name}</h2>
              <p className="text-xs font-semibold text-ink/55">{shop.category} · {state.wards.find((w) => w.id === shop.wardId)?.name ?? ""}</p>
            </div>
            <span className="flex shrink-0 items-center gap-1.5">
              <span className={`rounded-full px-2 py-1 text-[11px] font-extrabold ${openNow ? "bg-success-soft text-success ring-1 ring-success/25" : "bg-black/10 text-ink/55"}`}>
                {openNow ? "● ဖွင့်ထားသည်" : shopClosedLabel(shop) ?? "ပိတ်ထားသည်"}
              </span>
              <FavouriteButton shopName={shop.name} testId={`fav-${shop.id}`}
                active={isFavourite(customer, shop.id)}
                onToggle={() => toggleFavouriteInState(setState, shop, showToast)} />
            </span>
          </div>
          {shop.description && <p className="mt-0.5 truncate text-[13px] text-ink/65">{shop.description}</p>}
          {(shop.address || shop.phone || shop.openTime) && (
            <p className="mt-0.5 truncate text-[12px] font-medium text-ink/55">
              {[shop.address, shop.landmark ? `(${shop.landmark})` : "", shop.openTime && shop.closeTime ? `${shop.openTime}–${shop.closeTime}` : ""].filter(Boolean).join(" ")}
              {shop.phone && <> · <a href={`tel:${shop.phone}`} className="font-bold text-teal underline decoration-primary/60 underline-offset-2">{shop.phone}</a></>}
            </p>
          )}
          <p className="mt-1 text-xs font-semibold text-teal">
            {selectedWard.name} သို့ ခန့်မှန်း <b>{etaMinutes(shop, selectedWard)} မိနစ်</b>
            <span className="text-ink/55"> (ပြင်ဆင် {shop.prepMinutes} + ပို့ဆောင် {selectedWard.deliveryMinutes}) · ပို့ခ {formatMMK(selectedWard.deliveryFee)}</span>
            {shop.minOrder ? <span className="text-ink/55"> · အနည်းဆုံး {formatMMK(shop.minOrder)}</span> : null}
          </p>
          {shop.phone && (
            <a href={`tel:${shop.phone}`} data-testid="shop-call"
              className="mt-2 flex min-h-[44px] items-center justify-center rounded-full bg-teal px-4 text-sm font-extrabold text-primary-pale shadow active:scale-[0.98]">
              ဆိုင်ကို ဖုန်းခေါ်ရန် · {shop.phone}
            </a>
          )}
        </div>
      </section>

      {allItems.length > 0 && (
        <>
          <input data-testid="menu-search" value={menuSearch} onChange={(e) => setMenuSearch(e.target.value)}
            placeholder="ဒီဆိုင်ရဲ့ menu ထဲမှာ ရှာရန်" type="search" aria-label="Menu ထဲမှာ ရှာရန်"
            className="glass-input min-h-[50px] w-full rounded-full px-5 py-2.5 text-base text-ink outline-none transition placeholder:text-ink/45 focus:ring-2 focus:ring-primary-bright" />
          {cats.length > 1 && (
            <div className="glass-nav sticky top-[104px] z-20 -mx-1 flex gap-1.5 overflow-x-auto rounded-full px-2 py-1.5 no-scrollbar" aria-label="Menu အမျိုးအစား">
              {cats.map((cat) => (
                <Chip key={cat} testId={`menu-cat-${cat}`} active={activeCat === cat}
                  onClick={() => {
                    setActiveCat(cat);
                    document.getElementById(`menu-section-${cat}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }}>
                  {cat}
                </Chip>
              ))}
            </div>
          )}
        </>
      )}
      {allItems.length === 0 && <EmptyState title="Menu မရှိသေးပါ" body="ဆိုင်ရှင်က menu မတင်ရသေးပါ။ ဆိုင်ရှင် အပိုင်းကနေ တင်လို့ရပါတယ်။" />}
      {allItems.length > 0 && items.length === 0 && <EmptyState title="မတွေ့ပါ" body="ရှာထားတဲ့ အစားအစာ ဒီဆိုင်မှာ မရှိပါ။" />}

      {cats.map((cat) => (
        <section key={cat} id={`menu-section-${cat}`} aria-label={cat} className="scroll-mt-44">
          <h3 className="mb-2 flex items-center gap-2 text-[15px] font-extrabold tracking-tight"><span className="primary-grad h-5 w-1 rounded-full" aria-hidden />{cat}</h3>
          <div className="space-y-2">
            {items.filter((i) => (i.category || "အခြား") === cat)
              .sort((a, b) => Number(b.isPopular ?? false) - Number(a.isPopular ?? false))
              .map((item) => {
              const inCartQty = state.cart.lines.filter((l) => l.itemId === item.id).reduce((a, l) => a + l.qty, 0);
              const blocked = !openNow || !item.isAvailable;
              return (
                <article key={item.id} className="card-premium flex gap-3 rounded-[16px] p-3">
                  {item.photoDataUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.photoDataUrl} alt={item.name} className="h-14 w-14 shrink-0 rounded-[12px] object-cover shadow-sm ring-1 ring-primary/25" />
                  ) : (
                    <div className={`art ${artClass(item.category)} ${blocked ? "art-dim" : ""} flex h-14 w-14 shrink-0 items-center justify-center rounded-[12px] shadow-sm`} aria-hidden>
                      <span className="text-lg font-extrabold text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.5)]">{item.name.slice(0, 1)}</span>
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <button type="button" data-testid={`item-open-${item.id}`} onClick={() => setOptionItem(item)}
                      className="block min-h-[44px] w-full text-left" aria-label={`${item.name} အသေးစိတ်`}>
                    <h4 className="text-[15px] font-extrabold leading-normal tracking-tight">
                      {item.name}
                      {item.isPopular && <span className="ml-2 rounded-full bg-primary-soft px-2 py-0.5 align-middle text-[11px] font-extrabold text-primary ring-1 ring-primary/30">★ လူကြိုက်များ</span>}
                    </h4>
                    {item.description && <p className="mt-0.5 truncate text-[13px] text-ink/60">{item.description}</p>}
                    </button>
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[15px] font-extrabold text-danger">{formatMMK(item.price)}</span>
                      {blocked ? (
                        <span className="rounded-full bg-danger-soft px-3 py-1.5 text-[13px] font-bold text-danger ring-1 ring-danger/20">
                          {!openNow ? "ဆိုင်ပိတ်ထား" : "ကုန်ပြီ"}
                        </span>
                      ) : inCartQty > 0 && !(item.options && item.options.length) ? (
                        <Stepper small qty={inCartQty} onChange={(q) => {
                          setState((s) => (s ? { ...s, cart: setLineQty(s.cart, lineKey({ itemId: item.id }), q) } : s));
                        }} />
                      ) : (
                        <button type="button" data-testid={`add-${item.id}`} onClick={() => requestAdd(item)}
                          className="primary-grad min-h-[44px] rounded-full px-4 text-sm font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 transition active:scale-[0.97]">
                          ထည့်ရန်{inCartQty > 0 ? ` (${inCartQty})` : ""}
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ))}

      {optionItem && (
        <OptionSheet item={optionItem} shopOpen={openNow} onClose={() => setOptionItem(null)}
          onAdd={(qty, option, note) => { setOptionItem(null); doAdd(optionItem, qty, option, note); }} />
      )}

      {pendingOtherShop && (
        <ConfirmDialog
          title="ခြင်းထဲမှာ တခြားဆိုင်က ပစ္စည်း ရှိနေပါတယ်"
          body="တစ်ခါမှာရင် ဆိုင်တစ်ဆိုင်ကပဲ မှာလို့ရပါတယ်။ ခြင်းအဟောင်းကို ရှင်းပြီး ဒီဆိုင်က စထည့်မလား?"
          confirmLabel="ရှင်းပြီး ထည့်မယ်"
          onCancel={() => setPendingOtherShop(null)}
          onConfirm={() => {
            const { item, qty, option, note } = pendingOtherShop;
            setPendingOtherShop(null);
            const result = addToCart(clearCart(), shop, item, qty, option, note);
            if (result.ok) {
              setState((s) => (s ? { ...s, cart: result.cart } : s));
              showToast(`${item.name} ကို ခြင်းထဲ ထည့်ပြီးပါပြီ`);
            }
          }}
        />
      )}
    </div>
  );
}

function BackBtn({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" onClick={onBack} className="min-h-[44px] rounded-full bg-teal px-4 font-semibold text-primary-pale shadow active:scale-[0.98]">
      ‹ ဆိုင်စာရင်းသို့ ပြန်ရန်
    </button>
  );
}

function OptionSheet({ item, shopOpen, onClose, onAdd }: {
  item: MenuItem; shopOpen: boolean; onClose: () => void;
  onAdd: (qty: number, option?: string, note?: string) => void;
}) {
  const [option, setOption] = useState(item.options?.[0]);
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState("");
  const blocked = !shopOpen || !item.isAvailable;
  return (
    <Sheet title={item.name} onClose={onClose}>
      <div className="space-y-3.5">
        {item.photoDataUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.photoDataUrl} alt={item.name} className="h-36 w-full rounded-[18px] object-cover shadow-sm ring-1 ring-primary/25" />
        )}
        <div className="flex items-start justify-between gap-3">
          <p className="text-sm leading-relaxed text-ink/65">{item.description || item.category}</p>
          <span className="shrink-0 text-[17px] font-extrabold text-danger">{formatMMK(item.price)}</span>
        </div>
        {item.isPopular && (
          <span className="inline-block rounded-full bg-primary-soft px-2.5 py-1 text-xs font-extrabold text-primary ring-1 ring-primary/30">★ လူကြိုက်များ</span>
        )}
        {(item.options?.length ?? 0) > 0 && (
          <div>
            <p className="mb-2 font-semibold">ရွေးချယ်စရာ</p>
            <div className="flex flex-wrap gap-2">
              {(item.options ?? []).map((o) => (
                <Chip key={o} active={option === o} onClick={() => setOption(o)}>
                  {o}{optionDelta(item, o) > 0 ? ` (+${formatMMK(optionDelta(item, o))})` : ""}
                </Chip>
              ))}
            </div>
          </div>
        )}
        <div>
          <label className="mb-1.5 block text-sm font-semibold tracking-wide text-ink/75" htmlFor="item-note-input">
            ဒီအစားအစာအတွက် မှတ်ချက် (မထည့်လည်းရ)
          </label>
          <input id="item-note-input" data-testid="item-note" value={note} onChange={(e) => setNote(e.target.value)}
            placeholder="ဥပမာ — အစပ် လျှော့ပေးပါ" className={inputCls} />
        </div>
        <div className="flex items-center justify-between">
          <span className="font-semibold">အရေအတွက်</span>
          <Stepper qty={qty} onChange={(q) => setQty(Math.max(1, q))} />
        </div>
        {blocked ? (
          <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 text-center font-bold text-danger ring-1 ring-danger/20">
            {!shopOpen ? "ဆိုင် ပိတ်ထားလို့ မှာလို့မရပါ" : "ဒီအစားအစာ ကုန်နေပါတယ်"}
          </p>
        ) : (
          <PrimaryBtn testId="option-add" onClick={() => onAdd(qty, option, note.trim() || undefined)}>
            ခြင်းထဲ ထည့်ရန် · {formatMMK(unitPriceWithOption(item, option) * qty)}
          </PrimaryBtn>
        )}
      </div>
    </Sheet>
  );
}

/* ------------------------------- Cart ------------------------------- */

function CartView({ state, setState, selectedWard, showToast, onBrowse, onCheckout }: {
  state: AppState; setState: React.Dispatch<React.SetStateAction<AppState | null>>;
  selectedWard: Ward; showToast: (m: string) => void; onBrowse: () => void; onCheckout: () => void;
}) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [editKey, setEditKey] = useState<string | null>(null);
  const shop = state.shops.find((s) => s.id === state.cart.shopId);
  const totals = cartTotals(state.cart, state.items, shop, selectedWard);

  if (state.cart.lines.length === 0) {
    return (
      <div className="rise space-y-3">
        <h2 className="flex items-center gap-2 text-[16px] font-extrabold tracking-tight"><span className="primary-grad h-5 w-1 rounded-full" aria-hidden />ခြင်း</h2>
        <EmptyState title="ခြင်းထဲမှာ ဘာမှမရှိသေးပါ" body="ဆိုင်တစ်ခုက အစားအစာ ရွေးထည့်လိုက်ပါ။" />
        <PrimaryBtn onClick={onBrowse}>ဆိုင်များ ကြည့်ရန်</PrimaryBtn>
      </div>
    );
  }

  return (
    <div className="rise space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-[16px] font-extrabold tracking-tight"><span className="primary-grad h-5 w-1 rounded-full" aria-hidden />ခြင်း{shop ? ` · ${shop.name}` : ""}</h2>
        <button type="button" onClick={() => setConfirmClear(true)}
          className="min-h-[44px] rounded-full bg-white/85 px-4 text-sm font-bold text-danger shadow-sm ring-1 ring-danger/25 active:scale-[0.98]">
          ခြင်းရှင်းရန်
        </button>
      </div>

      <div className="space-y-2">
        {state.cart.lines.map((line) => {
          const item = state.items.find((i) => i.id === line.itemId);
          const key = lineKey(line);
          if (!item) {
            return (
              <div key={key} className="card-premium flex items-center justify-between gap-3 rounded-[16px] p-3">
                <p className="text-sm text-ink/60">ဒီအစားအစာ မရှိတော့ပါ</p>
                <button type="button" className="min-h-[44px] rounded-full bg-black/5 px-4 font-semibold"
                  onClick={() => setState((s) => (s ? { ...s, cart: setLineQty(s.cart, key, 0) } : s))}>
                  ဖယ်ရန်
                </button>
              </div>
            );
          }
          return (
            <article key={key} className="card-premium rounded-[16px] p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-bold leading-normal">{item.name}</h3>
                  {line.option && <p className="mt-0.5 text-sm text-ink/60">{line.option}</p>}
                  {line.note && <p className="mt-0.5 text-sm font-semibold text-teal">မှတ်ချက် · {line.note}</p>}
                  {!item.isAvailable && <p className="mt-1 text-sm font-semibold text-danger">ကုန်သွားပါပြီ — ဖယ်ပေးပါ</p>}
                  <p className="mt-1 text-sm text-ink/60">{formatMMK(unitPriceWithOption(item, line.option))} × {line.qty}</p>
                </div>
                <span className="shrink-0 text-[17px] font-extrabold text-danger">{formatMMK(unitPriceWithOption(item, line.option) * line.qty)}</span>
              </div>
              <div className="mt-3 flex items-center justify-between">
                <Stepper small qty={line.qty} onChange={(q) => setState((s) => (s ? { ...s, cart: setLineQty(s.cart, key, q) } : s))} />
                <span className="flex items-center">
                <button type="button" data-testid={`cart-edit-${item.id}`} onClick={() => setEditKey(key)}
                  className="min-h-[44px] rounded-full px-3 font-semibold text-teal active:bg-primary-soft">
                  ပြင်ရန်
                </button>
                <button type="button" className="min-h-[44px] rounded-full px-3 font-semibold text-danger active:bg-danger-soft"
                  onClick={() => { setState((s) => (s ? { ...s, cart: setLineQty(s.cart, key, 0) } : s)); showToast("ခြင်းထဲက ဖယ်ပြီးပါပြီ"); }}>
                  ဖယ်ရန်
                </button>
                </span>
              </div>
            </article>
          );
        })}
      </div>

      <section className="hero-dark space-y-2.5 rounded-[18px] p-4 text-white shadow-[0_10px_24px_-14px_rgba(7,46,44,0.6)] ring-1 ring-primary/30" aria-label="စုစုပေါင်း">
        <Row label="အစားအစာ စုစုပေါင်း" value={formatMMK(totals.subtotal)} />
        <Row label={`ပို့ဆောင်ခ (${selectedWard.name})`} value={formatMMK(totals.deliveryFee)} testId="cart-fee" />
        <div className="border-t border-dashed border-primary/40 pt-2.5">
          <Row label="စုစုပေါင်း" value={formatMMK(totals.total)} bold testId="cart-total" />
        </div>
        {totals.etaMinutes !== null && (
          <p className="pt-1 text-sm text-white/70">ခန့်မှန်း ရောက်မည့်အချိန် · <b className="text-primary-pale">{totals.etaMinutes} မိနစ်</b> အတွင်း</p>
        )}
      </section>

      {shop && !isShopOpenNow(shop) && (
        <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 font-semibold text-danger ring-1 ring-danger/20">
          ဆိုင် ပိတ်သွားပါပြီ — order တင်လို့မရပါ။
        </p>
      )}
      {shop?.minOrder && totals.subtotal < shop.minOrder && (
        <p role="alert" data-testid="cart-min-order" className="rounded-2xl bg-primary-soft px-4 py-3 font-semibold text-teal ring-1 ring-primary/30">
          အနည်းဆုံး {formatMMK(shop.minOrder)} ဖိုး မှာပေးပါ — နောက်ထပ် {formatMMK(shop.minOrder - totals.subtotal)} ဖိုး လိုပါသေးတယ်။
          <span className="mt-2 block h-2 overflow-hidden rounded-full bg-white/80" aria-hidden>
            <span className="primary-grad block h-full rounded-full transition-all"
              style={{ width: `${Math.round(minOrderProgress(totals.subtotal, shop.minOrder).ratio * 100)}%` }} />
          </span>
        </p>
      )}
      <PrimaryBtn testId="cart-checkout"
        disabled={!shop || !isShopOpenNow(shop) || Boolean(shop.minOrder && totals.subtotal < shop.minOrder)}
        onClick={onCheckout}>
        Order တင်ရန် · {formatMMK(totals.total)}
      </PrimaryBtn>

      {editKey && (() => {
        const line = state.cart.lines.find((l) => lineKey(l) === editKey);
        const item = line ? state.items.find((i) => i.id === line.itemId) : undefined;
        if (!line || !item) return null;
        return (
          <CartLineEditSheet item={item} initialOption={line.option} initialNote={line.note ?? ""}
            onClose={() => setEditKey(null)}
            onSave={(option, note) => {
              setState((st) => (st ? { ...st, cart: updateCartLine(st.cart, editKey, { option, note }) } : st));
              setEditKey(null);
              showToast("ခြင်းထဲက ပစ္စည်း ပြင်ပြီးပါပြီ");
            }} />
        );
      })()}

      {confirmClear && (
        <ConfirmDialog title="ခြင်းရှင်းမလား?" body="ခြင်းထဲက ပစ္စည်းအားလုံး ပျောက်သွားပါမယ်။" confirmLabel="ရှင်းမယ်"
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => { setConfirmClear(false); setState((s) => (s ? { ...s, cart: clearCart() } : s)); showToast("ခြင်းရှင်းပြီးပါပြီ"); }} />
      )}
    </div>
  );
}

function CartLineEditSheet({ item, initialOption, initialNote, onClose, onSave }: {
  item: MenuItem; initialOption?: string; initialNote: string;
  onClose: () => void; onSave: (option?: string, note?: string) => void;
}) {
  const [option, setOption] = useState(initialOption ?? item.options?.[0]);
  const [note, setNote] = useState(initialNote);
  return (
    <Sheet title={`${item.name} ပြင်ရန်`} onClose={onClose}>
      <div className="space-y-3.5">
        {(item.options?.length ?? 0) > 0 && (
          <div>
            <p className="mb-2 font-semibold">ရွေးချယ်စရာ</p>
            <div className="flex flex-wrap gap-2">
              {(item.options ?? []).map((o) => (
                <Chip key={o} active={option === o} onClick={() => setOption(o)}>
                  {o}{optionDelta(item, o) > 0 ? ` (+${formatMMK(optionDelta(item, o))})` : ""}
                </Chip>
              ))}
            </div>
          </div>
        )}
        <div>
          <label className="mb-1.5 block text-sm font-semibold tracking-wide text-ink/75" htmlFor="cart-line-note">
            မှတ်ချက် (မထည့်လည်းရ)
          </label>
          <input id="cart-line-note" data-testid="cart-line-note" value={note}
            onChange={(e) => setNote(e.target.value)} placeholder="ဥပမာ — အစပ် လျှော့ပေးပါ" className={inputCls} />
        </div>
        <PrimaryBtn testId="cart-line-save" onClick={() => onSave(option, note.trim() || undefined)}>
          သိမ်းမယ် · {formatMMK(unitPriceWithOption(item, option))}
        </PrimaryBtn>
      </div>
    </Sheet>
  );
}

function Row({ label, value, bold, testId }: { label: string; value: string; bold?: boolean; testId?: string }) {
  return (
    <div className={`flex items-center justify-between gap-3 ${bold ? "text-[15px] font-extrabold" : ""}`}>
      <span className={bold ? "text-primary-pale" : "text-white/70"}>{label}</span>
      <span data-testid={testId} className={bold ? "primary-text text-[22px]" : "font-semibold"}>{value}</span>
    </div>
  );
}
