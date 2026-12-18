"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type { AppState, MenuItem, Order, Shop, Ward } from "@/lib/types";
import {
  addToCart, cartTotals, clearCart, deleteItem, deleteWard, etaMinutes,
  formatMMK, lineKey, setLineQty, uid, upsertItem, upsertShop, upsertWard,
} from "@/lib/logic";
import { loadState, resetState, saveState } from "@/lib/store";
import {
  applyAutoCancel, isActiveOrder, isUnassignedReady, reorderToCart, replaceOrder, transitionOrder,
  type OrderAction,
} from "@/lib/order-logic";
import { riderActiveDeliveries } from "@/lib/rider-logic";
import { AdminOrders, Checkout, CustomerOrders, OwnerOrders } from "./Orders";
import { AuthScreen, ConnectionCard } from "./Auth";
import { isSupabaseConfigured } from "@/lib/supabase-config";
import {
  fetchProfile, fetchRemoteSlice, getSupabase, mergeRemoteSlice,
  syncStateDiff, visibleTabs, type Profile,
} from "@/lib/supabase";
import { AdminRiders, RiderView, Settlement } from "./Rider";
import { Chip, ConfirmDialog, EmptyState, Field, LogoMark, PrimaryBtn, Sheet, Stepper, Toggle, artClass, inputCls } from "./ui";

type View = "home" | "cart" | "checkout" | "orders" | "owner" | "admin" | "rider";

const SHOP_CATEGORIES = ["မြန်မာစာ", "ရှမ်းစာ", "အကင်", "လက်ဖက်ရည်ဆိုင်", "အချိုပွဲ", "အခြား"];

export default function App() {
  const sb = getSupabase();
  const connected = isSupabaseConfigured() && sb !== null;
  const [state, setRawState] = useState<AppState | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [authChecked, setAuthChecked] = useState(!connected);
  const [guest, setGuest] = useState(false);
  const [remoteError, setRemoteError] = useState("");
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
    // Connected mode: remote data မရောက်ခင် demo data ကို အစစ်လို မပြပါ။
    setRawState(connected
      ? { ...initial, shops: [], items: [], orders: [], riders: [], cart: clearCart() }
      : initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (state && !connected) saveState(state); }, [state, connected]);

  // Connected mode: session/profile ဖတ်၊ remote data ဖတ်၊ realtime နားထောင်။
  useEffect(() => {
    if (!connected || !sb) return;
    let alive = true;
    async function refresh() {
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
          let prof = await fetchProfile(sb!, user.id);
          if (!prof) {
            await sb!.from("profiles").insert({
              id: user.id, role: "customer",
              name: String(user.user_metadata?.name ?? ""),
              phone: String(user.user_metadata?.phone ?? ""),
            });
            prof = await fetchProfile(sb!, user.id);
          }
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
      await refresh();
    }
    void loadSession();
    const { data: authSub } = sb.auth.onAuthStateChange(() => { void loadSession(); });
    const channel = sb.channel("shwe-live")
      .on("postgres_changes", { event: "*", schema: "public" }, () => { void refresh(); })
      .subscribe();
    return () => {
      alive = false;
      authSub.subscription.unsubscribe();
      void sb.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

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

  if (connected && sb && authChecked && !profile && !guest) {
    return (
      <AuthScreen sb={sb} showToast={showToast}
        onDone={() => setGuest(false)}
        onGuest={() => setGuest(true)} />
    );
  }

  if (!state || (connected && !authChecked)) {
    return (
      <main className="app-column mx-auto flex min-h-dvh w-full max-w-[440px] items-center justify-center px-6">
        <div className="text-center"><div className="mb-2 flex justify-center"><LogoMark size={52} /></div><p className="font-bold">ရွှေမိုင်းဆတ်</p><p className="mt-1 text-sm text-ink/60">ဖွင့်နေပါသည်…</p></div>
      </main>
    );
  }

  const selectedWard = state.wards.find((w) => w.id === state.selectedWardId) ?? state.wards[0];
  const cartShop = state.shops.find((s) => s.id === state.cart.shopId);
  const totals = cartTotals(state.cart, state.items, cartShop, selectedWard);
  const pendingCount = state.orders.filter((o) => o.status === "pending").length;
  const activeOrderCount = state.orders.filter(isActiveOrder).length;
  const unassignedReadyCount = state.orders.filter(isUnassignedReady).length;
  const failedCount = state.orders.filter((o) => o.status === "delivery_failed").length;
  const adminAttentionCount = pendingCount + unassignedReadyCount + failedCount;
  const tabs = visibleTabs(connected, profile);
  const riderBadgeCount = state.currentRiderId
    ? riderActiveDeliveries(state.orders, state.currentRiderId).length
    : state.orders.filter((o) => o.riderId && (o.status === "assigned" || o.status === "picked_up")).length;

  function handleOrderAction(order: Order, action: OrderAction, reason?: string) {
    const result = transitionOrder(order, action, Date.now(), reason);
    if (!result.ok) { showToast("ဒီအခြေအနေမှာ ဒီလုပ်ဆောင်ချက် လုပ်လို့မရပါ"); return; }
    setState((st) => (st ? { ...st, orders: replaceOrder(st.orders, result.order) } : st));
    showToast(
      action === "accept" ? `Order ${order.code} ကို လက်ခံပြီးပါပြီ`
      : action === "reject" ? `Order ${order.code} ကို ငြင်းပြီးပါပြီ`
      : action === "preparing" ? "ပြင်ဆင်နေပြီလို့ မှတ်ပြီးပါပြီ"
      : action === "ready" ? "အသင့်ဖြစ်ပြီလို့ မှတ်ပြီးပါပြီ"
      : `Order ${order.code} ကို ပယ်ပြီးပါပြီ`,
    );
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

  return (
    <div className="app-column mx-auto min-h-dvh w-full max-w-[440px] pb-28">
      <header className="hero-dark sticky top-0 z-30 text-white shadow-[0_10px_24px_-16px_rgba(23,13,7,0.7)]">
        <div className="px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <LogoMark size={40} />
              <div className="min-w-0">
                <h1 className="gold-text whitespace-nowrap text-[20px] font-extrabold leading-tight tracking-tight">ရွှေမိုင်းဆတ်</h1>
                <p className="whitespace-nowrap text-[9px] font-bold uppercase tracking-[0.18em] text-gold-pale/80">Shwe Mong Hsat</p>
                <p className="mt-0.5 truncate text-[13px] text-white/75">{state.cityName} · အစားအစာ ပို့ဆောင်မှု</p>
              </div>
            </div>
            {!connected && (
              <span data-testid="demo-badge" className="shrink-0 whitespace-nowrap rounded-full bg-white/10 px-2 py-1 text-[10px] font-extrabold text-gold-pale ring-1 ring-gold/40">
                နမူနာ demo
              </span>
            )}
            {connected && !profile && (
              <button type="button" data-testid="nav-signin" onClick={() => setGuest(false)}
                className="flex min-h-[44px] shrink-0 items-center rounded-full bg-white/10 px-4 text-sm font-extrabold text-gold-pale ring-1 ring-gold/40 transition active:scale-[0.97]">
                ဝင်ရန်
              </button>
            )}
            {tabs.rider && (<button type="button" data-testid="nav-rider" onClick={() => { setView("rider"); setShopDetailId(null); }}
              aria-current={view === "rider" ? "page" : undefined}
              className={`relative flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-extrabold ring-1 transition active:scale-[0.97] ${view === "rider" ? "gold-grad text-espresso-deep shadow-gold ring-gold/60" : "bg-white/10 text-gold-pale ring-gold/40"}`}>
              Rider
              {riderBadgeCount > 0 && (
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-chili px-1 text-[11px] font-extrabold text-white shadow" data-testid="nav-badge-rider">
                  {riderBadgeCount}
                </span>
              )}
            </button>)}
          </div>
        </div>
        <div className="gold-rule h-[2px] w-full opacity-70" aria-hidden />
      </header>

      <main className="px-3.5 pt-3">
        {remoteError && (
          <p role="alert" data-testid="remote-error" className="mb-3 rounded-xl bg-chili-soft px-3.5 py-2.5 text-sm font-bold text-chili ring-1 ring-chili/20">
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
              if (connected && !profile) { setGuest(false); showToast("Order တင်ဖို့ အကောင့်ဝင်ပေးပါ"); return; }
              setView("checkout");
            }} />
        )}
        {view === "checkout" && (
          <Checkout state={state} setState={setState} selectedWard={selectedWard} showToast={showToast}
            onBack={() => setView(state.cart.lines.length ? "cart" : "home")}
            onDone={(order) => {
              setState((st) => (st ? { ...st, orders: [order, ...st.orders], cart: clearCart() } : st));
              setFocusOrderId(order.id);
              setView("orders");
              showToast(`Order ${order.code} တင်ပြီးပါပြီ`);
            }} />
        )}
        {view === "orders" && (
          <CustomerOrders state={state} focusOrderId={focusOrderId}
            onCancel={(order) => handleOrderAction(order, "cancel", "Customer က ပယ်လိုက်ပါတယ်")}
            onReorder={handleReorder}
            onBrowse={() => { setView("home"); setShopDetailId(null); }} />
        )}
        {view === "owner" && (
          <Owner state={state} setState={setState} showToast={showToast} onOrderAction={handleOrderAction}
            ownShopId={connected && profile?.role === "shop_owner" ? profile.shopId : undefined} />
        )}
        {view === "admin" && (
          <Admin state={state} setState={setState} showToast={showToast}
            connected={connected} profile={profile}
            onSignOut={connected && sb ? () => { void sb.auth.signOut(); setView("home"); } : undefined} />
        )}
        {view === "rider" && (
          <RiderView state={state} setState={setState} showToast={showToast}
            lockedRiderId={connected && profile?.role === "rider" ? profile.riderId : null} />
        )}
      </main>

      {totals.itemCount > 0 && view === "home" && (
        <button
          type="button" data-testid="cart-bar"
          onClick={() => setView("cart")}
          className="gold-grad fixed inset-x-3.5 bottom-[76px] z-40 mx-auto flex min-h-[50px] w-[calc(100%-28px)] max-w-[412px] items-center justify-between rounded-xl px-4 text-[15px] font-extrabold text-espresso-deep shadow-gold ring-1 ring-gold/60 transition active:scale-[0.99]"
        >
          <span>ခြင်း · {totals.itemCount} မျိုး</span>
          <span>{formatMMK(totals.total)} · ကြည့်ရန် ›</span>
        </button>
      )}

      <nav className="fixed inset-x-0 bottom-0 z-40" aria-label="အဓိက မီနူး">
        <div className="glass-dark mx-auto grid w-full max-w-[440px] border-t border-gold/25 pb-[env(safe-area-inset-bottom)] sm:border-x sm:border-gold/25"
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
              className={`relative flex min-h-[58px] flex-col items-center justify-center gap-0.5 text-xs font-semibold transition ${view === v || (v === "cart" && view === "checkout") ? "text-gold-pale" : "text-white/50"}`}
            >
              <span className={`relative flex h-7 w-11 items-center justify-center rounded-full text-base leading-none transition ${view === v || (v === "cart" && view === "checkout") ? "gold-grad text-espresso-deep shadow-gold" : ""}`} aria-hidden>
                {icon}
                {badge > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-chili px-1 text-[11px] font-extrabold text-white shadow" data-testid={`nav-badge-${v}`}>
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
        <div role="status" className="toast-in glass-dark fixed inset-x-4 bottom-36 z-50 mx-auto max-w-[400px] rounded-xl px-4 py-3 text-center text-sm font-semibold text-gold-pale shadow-2xl ring-1 ring-gold/40">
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
  const categories = useMemo(() => ["အားလုံး", ...Array.from(new Set(state.shops.map((s) => s.category)))], [state.shops]);

  const q = search.trim().toLowerCase();
  const shops = state.shops.filter((s) => {
    if (category !== "အားလုံး" && s.category !== category) return false;
    if (wardOnly && s.wardId !== selectedWard.id) return false;
    if (q) {
      const inShop = `${s.name} ${s.category} ${s.description}`.toLowerCase().includes(q);
      const inMenu = state.items.some((i) => i.shopId === s.id && i.name.toLowerCase().includes(q));
      if (!inShop && !inMenu) return false;
    }
    return true;
  });

  return (
    <div className="rise space-y-3.5">
      <section aria-label="ပို့ဆောင်မည့် ရပ်ကွက်">
        <h2 className="mb-2 flex items-center gap-2 text-[15px] font-extrabold tracking-tight"><span className="gold-grad h-5 w-1 rounded-full" aria-hidden />ပို့ဆောင်မည့် ရပ်ကွက် ရွေးပါ</h2>
        <div className="no-scrollbar -mx-3.5 flex gap-1.5 overflow-x-auto px-3.5 pb-1">
          {state.wards.map((w) => (
            <Chip key={w.id} testId={`ward-${w.id}`} active={w.id === selectedWard.id}
              onClick={() => { setState((s) => (s ? { ...s, selectedWardId: w.id } : s)); showToast(`${w.name} · ပို့ဆောင်ခ ${formatMMK(w.deliveryFee)}`); }}>
              {w.name}
            </Chip>
          ))}
        </div>
        <p className="mt-2 rounded-xl bg-espresso px-3.5 py-2.5 text-[13px] text-white/80 shadow" data-testid="ward-fee-info">
          {selectedWard.name} သို့ ပို့ဆောင်ခ <b className="text-gold-pale">{formatMMK(selectedWard.deliveryFee)}</b> · ပို့ဆောင်ချိန် ခန့်မှန်း <b className="text-gold-pale">{selectedWard.deliveryMinutes} မိနစ်</b>
        </p>
      </section>

      <div>
        <input data-testid="search" value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder="ဆိုင် သို့မဟုတ် အစားအစာ ရှာရန်" className={inputCls} type="search" aria-label="ရှာရန်" />
      </div>

      <div className="no-scrollbar -mx-3.5 flex gap-1.5 overflow-x-auto px-3.5 pb-1" aria-label="အမျိုးအစား">
        {categories.map((c) => (
          <Chip key={c} active={category === c} onClick={() => setCategory(c)}>{c}</Chip>
        ))}
        <Chip testId="ward-only" active={wardOnly} onClick={() => setWardOnly(!wardOnly)}>ဒီရပ်ကွက်က ဆိုင်များသာ</Chip>
      </div>

      <section aria-label="ဆိုင်စာရင်း" className="space-y-2">
        {shops.length === 0 && <EmptyState title="ဆိုင် မတွေ့ပါ" body="ရှာထားတာ သို့မဟုတ် ရွေးထားတဲ့ အမျိုးအစားနဲ့ ကိုက်ညီတဲ့ ဆိုင် မရှိသေးပါ။" />}
        {shops.map((shop) => {
          const ward = state.wards.find((w) => w.id === shop.wardId);
          return (
            <button key={shop.id} type="button" data-testid={`shop-${shop.id}`} onClick={() => onOpenShop(shop.id)}
              className="card-premium flex w-full items-center gap-3 rounded-[16px] p-3 text-left transition active:scale-[0.995]">
              <span className={`art ${artClass(shop.category)} ${shop.isOpen ? "" : "art-dim"} flex h-14 w-14 shrink-0 items-center justify-center rounded-[14px] shadow-sm`} aria-hidden>
                <span className="text-lg font-extrabold text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.5)]">{shop.name.slice(0, 1)}</span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0">
                    <span className="block text-[15px] font-extrabold leading-normal tracking-tight">{shop.name}</span>
                    <span className="block text-xs font-semibold text-ink/55">
                      {shop.category} · {ward?.name ?? ""}
                      {shop.isDemo && <span className="ml-1.5 rounded-full bg-gold-soft px-1.5 py-px text-[11px] font-bold text-gold ring-1 ring-gold/30">နမူနာ</span>}
                    </span>
                  </span>
                  <span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-extrabold ${shop.isOpen ? "bg-fresh-soft text-fresh ring-1 ring-fresh/25" : "bg-black/10 text-ink/55"}`}>
                    {shop.isOpen ? "● ဖွင့်ထားသည်" : "ပိတ်ထားသည်"}
                  </span>
                </span>
                {shop.description && <span className="mt-0.5 block truncate text-[13px] text-ink/65">{shop.description}</span>}
                <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-espresso">
                  <span className="rounded-full bg-gold-soft px-2 py-0.5 ring-1 ring-gold/30">ခန့်မှန်း {etaMinutes(shop, selectedWard)} မိနစ်</span>
                  <span className="text-ink/55">ပို့ခ {formatMMK(selectedWard.deliveryFee)}</span>
                </span>
              </span>
            </button>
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
  const shop = state.shops.find((s) => s.id === shopId);
  const [optionItem, setOptionItem] = useState<MenuItem | null>(null);
  const [pendingOtherShop, setPendingOtherShop] = useState<{ item: MenuItem; qty: number; option?: string } | null>(null);

  if (!shop) {
    return (
      <div className="rise space-y-3">
        <BackBtn onBack={onBack} />
        <EmptyState title="ဆိုင် မတွေ့တော့ပါ" body="ဒီဆိုင်ကို ဖယ်ရှားလိုက်ပြီ ဖြစ်နိုင်ပါတယ်။" />
      </div>
    );
  }

  const items = state.items.filter((i) => i.shopId === shop.id);
  const cats = Array.from(new Set(items.map((i) => i.category || "အခြား")));

  function doAdd(item: MenuItem, qty: number, option?: string) {
    const result = addToCart(state.cart, shop!, item, qty, option);
    if (result.ok) {
      setState((s) => (s ? { ...s, cart: result.cart } : s));
      showToast(`${item.name} ကို ခြင်းထဲ ထည့်ပြီးပါပြီ`);
    } else if (result.reason === "other-shop") {
      setPendingOtherShop({ item, qty, option });
    } else if (result.reason === "sold-out") {
      showToast("ဒီအစားအစာ ကုန်နေပါတယ်");
    } else {
      showToast("ဆိုင် ပိတ်ထားပါတယ်");
    }
  }

  function requestAdd(item: MenuItem) {
    if (!shop!.isOpen) { showToast("ဆိုင် ပိတ်ထားပါတယ်"); return; }
    if (!item.isAvailable) { showToast("ဒီအစားအစာ ကုန်နေပါတယ်"); return; }
    if (item.options && item.options.length > 0) setOptionItem(item);
    else doAdd(item, 1);
  }

  return (
    <div className="rise space-y-3.5">
      <BackBtn onBack={onBack} />
      <section className="card-premium flex items-center gap-3 rounded-[16px] p-3">
        <span className={`art ${artClass(shop.category)} ${shop.isOpen ? "" : "art-dim"} flex h-14 w-14 shrink-0 items-center justify-center rounded-[14px] shadow-sm`} aria-hidden>
          <span className="text-lg font-extrabold text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.5)]">{shop.name.slice(0, 1)}</span>
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-[16px] font-extrabold leading-normal tracking-tight">{shop.name}</h2>
              <p className="text-xs font-semibold text-ink/55">{shop.category} · {state.wards.find((w) => w.id === shop.wardId)?.name ?? ""}</p>
            </div>
            <span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-extrabold ${shop.isOpen ? "bg-fresh-soft text-fresh ring-1 ring-fresh/25" : "bg-black/10 text-ink/55"}`}>
              {shop.isOpen ? "● ဖွင့်ထားသည်" : "ပိတ်ထားသည်"}
            </span>
          </div>
          {shop.description && <p className="mt-0.5 truncate text-[13px] text-ink/65">{shop.description}</p>}
          <p className="mt-1 text-xs font-semibold text-espresso">
            {selectedWard.name} သို့ ခန့်မှန်း <b>{etaMinutes(shop, selectedWard)} မိနစ်</b>
            <span className="text-ink/55"> (ပြင်ဆင် {shop.prepMinutes} + ပို့ဆောင် {selectedWard.deliveryMinutes}) · ပို့ခ {formatMMK(selectedWard.deliveryFee)}</span>
          </p>
        </div>
      </section>

      {items.length === 0 && <EmptyState title="Menu မရှိသေးပါ" body="ဆိုင်ရှင်က menu မတင်ရသေးပါ။ ဆိုင်ရှင် အပိုင်းကနေ တင်လို့ရပါတယ်။" />}

      {cats.map((cat) => (
        <section key={cat} aria-label={cat}>
          <h3 className="mb-2 flex items-center gap-2 text-[15px] font-extrabold tracking-tight"><span className="gold-grad h-5 w-1 rounded-full" aria-hidden />{cat}</h3>
          <div className="space-y-2">
            {items.filter((i) => (i.category || "အခြား") === cat).map((item) => {
              const inCartQty = state.cart.lines.filter((l) => l.itemId === item.id).reduce((a, l) => a + l.qty, 0);
              const blocked = !shop.isOpen || !item.isAvailable;
              return (
                <article key={item.id} className="card-premium flex gap-3 rounded-[16px] p-3">
                  {item.photoDataUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.photoDataUrl} alt={item.name} className="h-14 w-14 shrink-0 rounded-[12px] object-cover shadow-sm ring-1 ring-gold/25" />
                  ) : (
                    <div className={`art ${artClass(item.category)} ${blocked ? "art-dim" : ""} flex h-14 w-14 shrink-0 items-center justify-center rounded-[12px] shadow-sm`} aria-hidden>
                      <span className="text-lg font-extrabold text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.5)]">{item.name.slice(0, 1)}</span>
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <h4 className="text-[15px] font-extrabold leading-normal tracking-tight">{item.name}</h4>
                    {item.description && <p className="mt-0.5 truncate text-[13px] text-ink/60">{item.description}</p>}
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[15px] font-extrabold text-chili">{formatMMK(item.price)}</span>
                      {blocked ? (
                        <span className="rounded-full bg-chili-soft px-3 py-1.5 text-[13px] font-bold text-chili ring-1 ring-chili/20">
                          {!shop.isOpen ? "ဆိုင်ပိတ်ထား" : "ကုန်ပြီ"}
                        </span>
                      ) : inCartQty > 0 && !(item.options && item.options.length) ? (
                        <Stepper small qty={inCartQty} onChange={(q) => {
                          setState((s) => (s ? { ...s, cart: setLineQty(s.cart, lineKey({ itemId: item.id }), q) } : s));
                        }} />
                      ) : (
                        <button type="button" data-testid={`add-${item.id}`} onClick={() => requestAdd(item)}
                          className="gold-grad min-h-[44px] rounded-full px-4 text-sm font-extrabold text-espresso-deep shadow-gold ring-1 ring-gold/50 transition active:scale-[0.97]">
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
        <OptionSheet item={optionItem} onClose={() => setOptionItem(null)}
          onAdd={(qty, option) => { setOptionItem(null); doAdd(optionItem, qty, option); }} />
      )}

      {pendingOtherShop && (
        <ConfirmDialog
          title="ခြင်းထဲမှာ တခြားဆိုင်က ပစ္စည်း ရှိနေပါတယ်"
          body="တစ်ခါမှာရင် ဆိုင်တစ်ဆိုင်ကပဲ မှာလို့ရပါတယ်။ ခြင်းအဟောင်းကို ရှင်းပြီး ဒီဆိုင်က စထည့်မလား?"
          confirmLabel="ရှင်းပြီး ထည့်မယ်"
          onCancel={() => setPendingOtherShop(null)}
          onConfirm={() => {
            const { item, qty, option } = pendingOtherShop;
            setPendingOtherShop(null);
            const result = addToCart(clearCart(), shop, item, qty, option);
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
    <button type="button" onClick={onBack} className="min-h-[44px] rounded-full bg-espresso px-4 font-semibold text-gold-pale shadow active:scale-[0.98]">
      ‹ ဆိုင်စာရင်းသို့ ပြန်ရန်
    </button>
  );
}

function OptionSheet({ item, onClose, onAdd }: { item: MenuItem; onClose: () => void; onAdd: (qty: number, option?: string) => void }) {
  const [option, setOption] = useState(item.options?.[0]);
  const [qty, setQty] = useState(1);
  return (
    <Sheet title={item.name} onClose={onClose}>
      <div className="space-y-3.5">
        <div>
          <p className="mb-2 font-semibold">ရွေးချယ်စရာ</p>
          <div className="flex flex-wrap gap-2">
            {(item.options ?? []).map((o) => (
              <Chip key={o} active={option === o} onClick={() => setOption(o)}>{o}</Chip>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between">
          <span className="font-semibold">အရေအတွက်</span>
          <Stepper qty={qty} onChange={(q) => setQty(Math.max(1, q))} />
        </div>
        <PrimaryBtn testId="option-add" onClick={() => onAdd(qty, option)}>
          ခြင်းထဲ ထည့်ရန် · {formatMMK(item.price * qty)}
        </PrimaryBtn>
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
  const shop = state.shops.find((s) => s.id === state.cart.shopId);
  const totals = cartTotals(state.cart, state.items, shop, selectedWard);

  if (state.cart.lines.length === 0) {
    return (
      <div className="rise space-y-3">
        <h2 className="flex items-center gap-2 text-[16px] font-extrabold tracking-tight"><span className="gold-grad h-5 w-1 rounded-full" aria-hidden />ခြင်း</h2>
        <EmptyState title="ခြင်းထဲမှာ ဘာမှမရှိသေးပါ" body="ဆိုင်တစ်ခုက အစားအစာ ရွေးထည့်လိုက်ပါ။" />
        <PrimaryBtn onClick={onBrowse}>ဆိုင်များ ကြည့်ရန်</PrimaryBtn>
      </div>
    );
  }

  return (
    <div className="rise space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-[16px] font-extrabold tracking-tight"><span className="gold-grad h-5 w-1 rounded-full" aria-hidden />ခြင်း{shop ? ` · ${shop.name}` : ""}</h2>
        <button type="button" onClick={() => setConfirmClear(true)}
          className="min-h-[44px] rounded-full bg-white/85 px-4 text-sm font-bold text-chili shadow-sm ring-1 ring-chili/25 active:scale-[0.98]">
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
                  {!item.isAvailable && <p className="mt-1 text-sm font-semibold text-chili">ကုန်သွားပါပြီ — ဖယ်ပေးပါ</p>}
                  <p className="mt-1 text-sm text-ink/60">{formatMMK(item.price)} × {line.qty}</p>
                </div>
                <span className="shrink-0 text-[17px] font-extrabold text-chili">{formatMMK(item.price * line.qty)}</span>
              </div>
              <div className="mt-3 flex items-center justify-between">
                <Stepper small qty={line.qty} onChange={(q) => setState((s) => (s ? { ...s, cart: setLineQty(s.cart, key, q) } : s))} />
                <button type="button" className="min-h-[44px] rounded-full px-4 font-semibold text-chili active:bg-chili-soft"
                  onClick={() => { setState((s) => (s ? { ...s, cart: setLineQty(s.cart, key, 0) } : s)); showToast("ခြင်းထဲက ဖယ်ပြီးပါပြီ"); }}>
                  ဖယ်ရန်
                </button>
              </div>
            </article>
          );
        })}
      </div>

      <section className="hero-dark space-y-2.5 rounded-[18px] p-4 text-white shadow-[0_10px_24px_-14px_rgba(23,13,7,0.6)] ring-1 ring-gold/30" aria-label="စုစုပေါင်း">
        <Row label="အစားအစာ စုစုပေါင်း" value={formatMMK(totals.subtotal)} />
        <Row label={`ပို့ဆောင်ခ (${selectedWard.name})`} value={formatMMK(totals.deliveryFee)} testId="cart-fee" />
        <div className="border-t border-dashed border-gold/40 pt-2.5">
          <Row label="စုစုပေါင်း" value={formatMMK(totals.total)} bold testId="cart-total" />
        </div>
        {totals.etaMinutes !== null && (
          <p className="pt-1 text-sm text-white/70">ခန့်မှန်း ရောက်မည့်အချိန် · <b className="text-gold-pale">{totals.etaMinutes} မိနစ်</b> အတွင်း</p>
        )}
      </section>

      {shop && !shop.isOpen && (
        <p role="alert" className="rounded-2xl bg-chili-soft px-4 py-3 font-semibold text-chili ring-1 ring-chili/20">
          ဆိုင် ပိတ်သွားပါပြီ — order တင်လို့မရပါ။
        </p>
      )}
      <PrimaryBtn testId="cart-checkout" disabled={!shop?.isOpen} onClick={onCheckout}>
        Order တင်ရန် · {formatMMK(totals.total)}
      </PrimaryBtn>

      {confirmClear && (
        <ConfirmDialog title="ခြင်းရှင်းမလား?" body="ခြင်းထဲက ပစ္စည်းအားလုံး ပျောက်သွားပါမယ်။" confirmLabel="ရှင်းမယ်"
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => { setConfirmClear(false); setState((s) => (s ? { ...s, cart: clearCart() } : s)); showToast("ခြင်းရှင်းပြီးပါပြီ"); }} />
      )}
    </div>
  );
}

function Row({ label, value, bold, testId }: { label: string; value: string; bold?: boolean; testId?: string }) {
  return (
    <div className={`flex items-center justify-between gap-3 ${bold ? "text-[15px] font-extrabold" : ""}`}>
      <span className={bold ? "text-gold-pale" : "text-white/70"}>{label}</span>
      <span data-testid={testId} className={bold ? "gold-text text-[22px]" : "font-semibold"}>{value}</span>
    </div>
  );
}

/* ------------------------------ Owner ------------------------------ */

function Owner({ state, setState, showToast, onOrderAction, ownShopId }: {
  state: AppState; setState: React.Dispatch<React.SetStateAction<AppState | null>>; showToast: (m: string) => void;
  onOrderAction: (order: Order, action: OrderAction, reason?: string) => void;
  /** Connected shop_owner: ကိုယ့်ဆိုင်ပဲ ပြတယ်။ */
  ownShopId?: string | null;
}) {
  const visibleShops = ownShopId ? state.shops.filter((sh) => sh.id === ownShopId) : state.shops;
  const [tab, setTab] = useState<"orders" | "menu" | "settings">("orders");
  const [shopId, setShopId] = useState(ownShopId ?? state.shops[0]?.id ?? "");
  const [creatingShop, setCreatingShop] = useState(state.shops.length === 0);
  const [editingItem, setEditingItem] = useState<MenuItem | "new" | null>(null);
  const [deleteItemId, setDeleteItemId] = useState<string | null>(null);
  const shop = visibleShops.find((s) => s.id === shopId) ?? visibleShops[0];
  const shopItems = shop ? state.items.filter((i) => i.shopId === shop.id) : [];

  const todayOrders = shop
    ? state.orders.filter((o) => o.shopId === shop.id
        && new Date(o.placedAt).toDateString() === new Date().toDateString())
    : [];
  const pendingOrders = shop
    ? state.orders.filter((o) => o.shopId === shop.id && o.status === "pending").length
    : 0;

  return (
    <div className="rise space-y-3">
      {/* ဆိုင်အကျဉ်း — ဖွင့်/ပိတ် + ဒီနေ့ order */}
      <section className="card-premium rounded-[16px] p-3.5" aria-label="ဆိုင်အကျဉ်း">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-[16px] font-extrabold leading-normal tracking-tight">
              {shop ? shop.name : "ဆိုင် မရှိသေးပါ"}
            </h2>
            <p className="mt-0.5 text-[13px] font-semibold text-ink/55">
              ဒီနေ့ order {todayOrders.length} ခု
              {pendingOrders > 0 && <span className="text-chili"> · လက်ခံရန် စောင့် {pendingOrders} ခု</span>}
            </p>
          </div>
          {shop && (
            <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-extrabold ${shop.isOpen ? "bg-fresh-soft text-fresh ring-1 ring-fresh/25" : "bg-black/10 text-ink/55"}`}>
              {shop.isOpen ? "● ဖွင့်ထားသည်" : "ပိတ်ထားသည်"}
            </span>
          )}
        </div>
      </section>

      <div className="grid grid-cols-3 gap-1 rounded-full bg-espresso p-1" role="tablist" aria-label="ဆိုင်ရှင် အပိုင်း ရွေးရန်">
        {([
          ["orders", pendingOrders > 0 ? `Order (${pendingOrders})` : "Order"],
          ["menu", "Menu"],
          ["settings", "ဆိုင် setting"],
        ] as ["orders" | "menu" | "settings", string][]).map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={tab === value} data-testid={`owner-tab-${value}`}
            onClick={() => setTab(value)}
            className={`min-h-[46px] rounded-full px-2 text-sm font-extrabold transition active:scale-[0.98] ${tab === value ? "gold-grad text-espresso-deep shadow-gold" : "text-white/60"}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === "orders" && !creatingShop && shop && (
        <OwnerOrders state={state} shop={shop} onAction={onOrderAction} />
      )}
      {tab === "orders" && (creatingShop || !shop) && (
        <EmptyState title="ဆိုင် မရှိသေးပါ" body="ဆိုင် setting မှာ ဆိုင်အရင် ဖွင့်ပေးပါ။" />
      )}

      {tab === "settings" && (
        <div className="space-y-3">
          <div className="no-scrollbar -mx-3.5 flex gap-1.5 overflow-x-auto px-3.5 pb-1" aria-label="ဆိုင်ရွေးရန်">
            {visibleShops.map((s) => (
              <Chip key={s.id} testId={`owner-shop-${s.id}`} active={!creatingShop && shop?.id === s.id}
                onClick={() => { setShopId(s.id); setCreatingShop(false); }}>
                {s.name}
              </Chip>
            ))}
            {!ownShopId && (
              <Chip testId="owner-new-shop" active={creatingShop} onClick={() => setCreatingShop(true)}>+ ဆိုင်အသစ်</Chip>
            )}
          </div>
          {creatingShop ? (
            <ShopForm state={state} initial={null} submitLabel="ဆိုင်အသစ် ဖွင့်ရန်"
              onSubmit={(s) => {
                setState((st) => (st ? { ...st, shops: upsertShop(st.shops, s) } : st));
                setShopId(s.id); setCreatingShop(false); setTab("menu");
                showToast("ဆိုင်အသစ် ဖွင့်ပြီးပါပြီ");
              }} />
          ) : shop ? (
            <ShopForm key={shop.id} state={state} initial={shop} submitLabel="ဆိုင်အချက်အလက် သိမ်းရန်"
              onSubmit={(s) => {
                setState((st) => (st ? { ...st, shops: upsertShop(st.shops, s) } : st));
                showToast("ဆိုင်အချက်အလက် သိမ်းပြီးပါပြီ");
              }} />
          ) : (
            <EmptyState title="ဆိုင် မရှိသေးပါ" body="“ဆိုင်အသစ်” ကို နှိပ်ပြီး ဆိုင်ဖွင့်လိုက်ပါ။" />
          )}
        </div>
      )}

      {tab === "menu" && (shop && !creatingShop ? (
        <>
          <section aria-label="Menu စာရင်း" className="space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-bold">Menu ({shopItems.length} မျိုး)</h3>
              <button type="button" data-testid="owner-add-item" onClick={() => setEditingItem("new")}
                className="gold-grad min-h-[44px] rounded-full px-5 font-extrabold text-espresso-deep shadow-gold ring-1 ring-gold/50 transition active:scale-[0.97]">
                + အစားအစာ ထည့်ရန်
              </button>
            </div>
            {shopItems.length === 0 && <EmptyState title="Menu မရှိသေးပါ" body="“အစားအစာ ထည့်ရန်” ကို နှိပ်ပြီး ပထမဆုံး menu တင်လိုက်ပါ။" />}
            <div className="card-premium divide-y divide-gold/15 overflow-hidden rounded-[16px]">
            {shopItems.map((item) => (
              <article key={item.id} className="p-3">
                <div className="flex items-center gap-3">
                  {item.photoDataUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.photoDataUrl} alt={item.name} className="h-12 w-12 shrink-0 rounded-[12px] object-cover shadow-sm ring-1 ring-gold/25" />
                  ) : (
                    <div className={`art ${artClass(item.category)} ${item.isAvailable ? "" : "art-dim"} flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] shadow-sm`} aria-hidden>
                      <span className="text-base font-extrabold text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.5)]">{item.name.slice(0, 1)}</span>
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <h4 className="font-bold leading-normal">{item.name}</h4>
                    <p className="mt-0.5 text-sm text-ink/60">{item.category} · {formatMMK(item.price)}</p>
                    <p className={`mt-1 text-sm font-bold ${item.isAvailable ? "text-fresh" : "text-chili"}`}>
                      {item.isAvailable ? "ရောင်းနေသည်" : "ကုန်ပြီ"}
                    </p>
                  </div>
                  <Toggle label={`${item.name} ရောင်း/ကုန်`} on={item.isAvailable}
                    onChange={(v) => {
                      setState((st) => (st ? { ...st, items: upsertItem(st.items, { ...item, isAvailable: v }) } : st));
                      showToast(v ? `${item.name} ပြန်ရောင်းပါပြီ` : `${item.name} ကုန်ပြီလို့ မှတ်ပြီးပါပြီ`);
                    }} />
                </div>
                <div className="mt-1.5 flex items-center gap-1 pl-[60px]">
                  <button type="button" onClick={() => setEditingItem(item)}
                    className="min-h-[44px] rounded-full px-3 text-sm font-extrabold text-espresso active:scale-[0.98]">ပြင်ရန်</button>
                  <button type="button" onClick={() => setDeleteItemId(item.id)}
                    className="min-h-[44px] rounded-full px-3 text-sm font-semibold text-ink/45 active:scale-[0.98]">ဖျက်ရန်</button>
                </div>
              </article>
            ))}
            </div>
          </section>
        </>
      ) : (
        <EmptyState title="ဆိုင် မရှိသေးပါ" body="ဆိုင် setting မှာ ဆိုင်အရင် ဖွင့်ပေးပါ။" />
      ))}

      {editingItem && shop && (
        <ItemFormSheet shop={shop} initial={editingItem === "new" ? null : editingItem}
          existingCategories={Array.from(new Set(shopItems.map((i) => i.category)))}
          onClose={() => setEditingItem(null)}
          onSubmit={(item) => {
            setState((st) => (st ? { ...st, items: upsertItem(st.items, item) } : st));
            setEditingItem(null);
            showToast(editingItem === "new" ? "Menu အသစ် တင်ပြီးပါပြီ" : "Menu ပြင်ပြီးပါပြီ");
          }} />
      )}

      {deleteItemId && (
        <ConfirmDialog title="Menu ဖျက်မလား?" body="ဒီအစားအစာကို menu ကနေ ဖျက်လိုက်ပါမယ်။" confirmLabel="ဖျက်မယ်"
          onCancel={() => setDeleteItemId(null)}
          onConfirm={() => {
            setState((st) => (st ? { ...st, items: deleteItem(st.items, deleteItemId) } : st));
            setDeleteItemId(null);
            showToast("Menu ဖျက်ပြီးပါပြီ");
          }} />
      )}
    </div>
  );
}

function ShopForm({ state, initial, submitLabel, onSubmit }: {
  state: AppState; initial: Shop | null; submitLabel: string; onSubmit: (s: Shop) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [wardId, setWardId] = useState(initial?.wardId ?? state.wards[0]?.id ?? "");
  const [category, setCategory] = useState(initial?.category ?? SHOP_CATEGORIES[0]);
  const [description, setDescription] = useState(initial?.description ?? "");
  const [prep, setPrep] = useState(String(initial?.prepMinutes ?? 15));
  const [isOpen, setIsOpen] = useState(initial?.isOpen ?? true);
  const [error, setError] = useState("");

  function submit() {
    if (!name.trim()) { setError("ဆိုင်နာမည် ထည့်ပေးပါ"); return; }
    const prepNum = Number(prep);
    if (!Number.isFinite(prepNum) || prepNum < 0 || prepNum > 240) { setError("ပြင်ဆင်ချိန်ကို ၀–၂၄၀ မိနစ်အတွင်း ထည့်ပေးပါ"); return; }
    if (!wardId) { setError("ရပ်ကွက် ရွေးပေးပါ"); return; }
    onSubmit({
      id: initial?.id ?? uid("shop"), name: name.trim(), wardId, category,
      description: description.trim(), prepMinutes: Math.round(prepNum), isOpen, isDemo: initial?.isDemo,
    });
  }

  return (
    <section className="space-y-3 card-premium rounded-[18px] p-4" aria-label="ဆိုင်အချက်အလက်">
      <Field label="ဆိုင်နာမည်">
        <input data-testid="shop-name" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} placeholder="ဥပမာ — ရွှေတောင် စားသောက်ဆိုင်" />
      </Field>
      <div>
        <span className="mb-1.5 block text-sm font-semibold tracking-wide text-ink/75">ဆိုင်တည်ရှိရာ ရပ်ကွက်</span>
        <div className="flex flex-wrap gap-2">
          {state.wards.map((w) => (
            <Chip key={w.id} active={wardId === w.id} onClick={() => setWardId(w.id)}>{w.name}</Chip>
          ))}
        </div>
      </div>
      <div>
        <span className="mb-1.5 block text-sm font-semibold tracking-wide text-ink/75">ဆိုင်အမျိုးအစား</span>
        <div className="flex flex-wrap gap-2">
          {SHOP_CATEGORIES.map((c) => (
            <Chip key={c} active={category === c} onClick={() => setCategory(c)}>{c}</Chip>
          ))}
        </div>
      </div>
      <Field label="ဆိုင်အကြောင်း အကျဉ်း">
        <input value={description} onChange={(e) => setDescription(e.target.value)} className={inputCls} placeholder="ဘာတွေ ရနိုင်လဲ" />
      </Field>
      <Field label="ပြင်ဆင်ချိန် (မိနစ်)">
        <input data-testid="shop-prep" value={prep} onChange={(e) => setPrep(e.target.value)} className={inputCls} inputMode="numeric" type="number" min={0} max={240} />
      </Field>
      <div className="flex items-center justify-between gap-3">
        <span className="font-medium">{isOpen ? "ဆိုင် ဖွင့်ထားသည်" : "ဆိုင် ပိတ်ထားသည်"}</span>
        <Toggle label="ဆိုင် ဖွင့်/ပိတ်" on={isOpen} onChange={setIsOpen} />
      </div>
      {error && <p role="alert" className="rounded-2xl bg-chili-soft px-4 py-3 font-medium text-chili">{error}</p>}
      <PrimaryBtn testId="shop-save" onClick={submit}>{submitLabel}</PrimaryBtn>
    </section>
  );
}

function ItemFormSheet({ shop, initial, existingCategories, onClose, onSubmit }: {
  shop: Shop; initial: MenuItem | null; existingCategories: string[];
  onClose: () => void; onSubmit: (i: MenuItem) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [price, setPrice] = useState(initial ? String(initial.price) : "");
  const [category, setCategory] = useState(initial?.category ?? existingCategories[0] ?? "အဓိက");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [photo, setPhoto] = useState<string | undefined>(initial?.photoDataUrl);
  const [isAvailable, setIsAvailable] = useState(initial?.isAvailable ?? true);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  async function onPhoto(file: File) {
    try {
      const url = URL.createObjectURL(file);
      const img = new Image();
      await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error("bad image")); img.src = url; });
      const scale = Math.min(1, 800 / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      setPhoto(canvas.toDataURL("image/jpeg", 0.82));
    } catch {
      setError("ပုံကို ဖတ်လို့မရပါ။ တခြားပုံ ရွေးကြည့်ပါ");
    }
  }

  function submit() {
    if (!name.trim()) { setError("အစားအစာ နာမည် ထည့်ပေးပါ"); return; }
    const priceNum = Number(price);
    if (!Number.isFinite(priceNum) || priceNum <= 0) { setError("ဈေးနှုန်းကို မှန်အောင် ထည့်ပေးပါ"); return; }
    onSubmit({
      id: initial?.id ?? uid("item"), shopId: shop.id, name: name.trim(), price: Math.round(priceNum),
      category: category.trim() || "အခြား", description: description.trim(),
      photoDataUrl: photo, isAvailable, options: initial?.options, isDemo: initial?.isDemo,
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
        {existingCategories.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {existingCategories.map((c) => (
              <Chip key={c} active={category === c} onClick={() => setCategory(c)}>{c}</Chip>
            ))}
          </div>
        )}
        <Field label="အကြောင်းအရာ အကျဉ်း">
          <input value={description} onChange={(e) => setDescription(e.target.value)} className={inputCls} placeholder="ဘာတွေ ပါဝင်လဲ" />
        </Field>
        <div>
          <span className="mb-1.5 block text-sm font-semibold tracking-wide text-ink/75">ပုံ</span>
          <input ref={fileRef} type="file" accept="image/*" className="hidden" aria-label="ပုံရွေးရန်"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void onPhoto(f); }} />
          <div className="flex items-center gap-3">
            {photo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={photo} alt="ရွေးထားသော ပုံ" className="h-16 w-16 rounded-[14px] object-cover shadow ring-1 ring-gold/25" />
            ) : (
              <div className="art art-burmese flex h-16 w-16 items-center justify-center rounded-[14px] text-2xl text-white shadow" aria-hidden><span className="drop-shadow">◍</span></div>
            )}
            <div className="space-y-2">
              <button type="button" onClick={() => fileRef.current?.click()}
                className="min-h-[44px] rounded-full bg-espresso-soft px-5 font-bold text-espresso ring-1 ring-gold/30 active:scale-[0.98]">
                {photo ? "ပုံ ပြောင်းရန်" : "ပုံ တင်ရန်"}
              </button>
              {photo && (
                <button type="button" onClick={() => setPhoto(undefined)}
                  className="block min-h-[44px] rounded-full px-5 font-semibold text-chili">ပုံ ဖယ်ရန်</button>
              )}
            </div>
          </div>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="font-medium">{isAvailable ? "ရောင်းနေသည်" : "ကုန်ပြီ"}</span>
          <Toggle label="ရောင်း/ကုန်" on={isAvailable} onChange={setIsAvailable} />
        </div>
        {error && <p role="alert" className="rounded-2xl bg-chili-soft px-4 py-3 font-medium text-chili">{error}</p>}
        <PrimaryBtn testId="item-save" onClick={submit}>{initial ? "ပြင်ထားတာ သိမ်းရန်" : "Menu တင်ရန်"}</PrimaryBtn>
      </div>
    </Sheet>
  );
}

/* ------------------------------ Admin ------------------------------ */

function Admin({ state, setState, showToast, connected, profile, onSignOut }: {
  state: AppState; setState: React.Dispatch<React.SetStateAction<AppState | null>>; showToast: (m: string) => void;
  connected?: boolean; profile?: Profile | null; onSignOut?: () => void;
}) {
  const [cityName, setCityName] = useState(state.cityName);
  const [editingWard, setEditingWard] = useState<Ward | "new" | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [tab, setTab] = useState<"orders" | "riders" | "settlement" | "settings">("orders");
  const [timeoutInput, setTimeoutInput] = useState(String(state.settings.acceptTimeoutMinutes));

  function tryDeleteWard(ward: Ward) {
    const result = deleteWard(state, ward.id);
    if (!result.ok) {
      showToast(result.reason === "in-use"
        ? `${ward.name} မှာ ဆိုင်တွေ ရှိနေလို့ ဖျက်လို့မရပါ`
        : "နောက်ဆုံး ရပ်ကွက်ကို ဖျက်လို့မရပါ");
      return;
    }
    setState((st) => st ? {
      ...st,
      wards: result.wards,
      selectedWardId: st.selectedWardId === ward.id ? result.wards[0].id : st.selectedWardId,
    } : st);
    showToast(`${ward.name} ကို ဖျက်ပြီးပါပြီ`);
  }

  return (
    <div className="rise space-y-3">
      {/* Dashboard အကျဉ်း — ဒီနေ့ + ဆုံးဖြတ်ပေးရန်ရှိတာ */}
      <section className="card-premium rounded-[16px] p-3.5" aria-label="ဒီနေ့ အကျဉ်း" data-testid="admin-dashboard">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-[16px] font-extrabold tracking-tight">ဒီနေ့</h2>
          <span className="text-[13px] font-semibold text-ink/55">{state.cityName}</span>
        </div>
        <div className="mt-2.5 grid grid-cols-4 gap-2 text-center">
          {([
            ["Order", state.orders.filter((o) => new Date(o.placedAt).toDateString() === new Date().toDateString()).length, false],
            ["လက်ခံရန် စောင့်", state.orders.filter((o) => o.status === "pending").length, false],
            ["Rider မပေးရသေး", state.orders.filter(isUnassignedReady).length, state.orders.some(isUnassignedReady)],
            ["ပို့ပြီး", state.orders.filter((o) => o.status === "delivered" && o.deliveredAt && new Date(o.deliveredAt).toDateString() === new Date().toDateString()).length, false],
          ] as [string, number, boolean][]).map(([label, count, alert]) => (
            <div key={label} className="rounded-[12px] bg-white/60 px-1 py-2.5">
              <p className={`text-[17px] font-extrabold leading-tight ${alert ? "text-chili" : ""}`}>{count}</p>
              <p className="text-[11px] font-semibold leading-normal text-ink/55">{label}</p>
            </div>
          ))}
        </div>
        {(state.orders.some(isUnassignedReady) || state.orders.some((o) => o.status === "delivery_failed")) && (
          <p className="mt-2.5 text-sm font-bold text-chili" role="alert">
            ဆုံးဖြတ်ပေးရန်ရှိပါတယ် —{" "}
            {state.orders.filter(isUnassignedReady).length > 0 && `rider မပေးရသေး ${state.orders.filter(isUnassignedReady).length} ခု`}
            {state.orders.filter(isUnassignedReady).length > 0 && state.orders.some((o) => o.status === "delivery_failed") && " · "}
            {state.orders.some((o) => o.status === "delivery_failed") && `ပို့လို့မရခဲ့ ${state.orders.filter((o) => o.status === "delivery_failed").length} ခု`}
          </p>
        )}
      </section>

      <div className="grid grid-cols-4 gap-1 rounded-full bg-espresso p-1" role="tablist" aria-label="စီမံခန့်ခွဲမှု ရွေးရန်">
        {([
          ["orders", "Order"],
          ["riders", "Rider"],
          ["settlement", "ငွေရှင်း"],
          ["settings", "Setting"],
        ] as ["orders" | "riders" | "settlement" | "settings", string][]).map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={tab === value} data-testid={`admin-tab-${value}`}
            onClick={() => setTab(value)}
            className={`min-h-[48px] rounded-full px-1 text-sm font-extrabold transition active:scale-[0.98] ${tab === value ? "gold-grad text-espresso-deep shadow-gold" : "text-white/60"}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === "orders" && <AdminOrders state={state} setState={setState} showToast={showToast} />}
      {tab === "riders" && <AdminRiders state={state} setState={setState} showToast={showToast} />}
      {tab === "settlement" && <Settlement state={state} setState={setState} showToast={showToast} />}
      {tab === "settings" && (<>

      <ConnectionCard connected={Boolean(connected)} profile={profile ?? null} onSignOut={onSignOut} />

      <section className="card-premium space-y-2.5 rounded-[16px] p-3.5" aria-label="ဆိုင်လက်ခံချိန် သတ်မှတ်ချက်">
        <h3 className="font-extrabold">ဆိုင် လက်ခံရမည့် အချိန်</h3>
        <p className="text-sm leading-relaxed text-ink/60">
          ဆိုင်က ဒီမိနစ်အတွင်း လက်မခံရင် order အလိုအလျောက် ပယ်သွားပါမယ်။
          အခု သတ်မှတ်ထားတာ · {state.settings.acceptTimeoutMinutes} မိနစ်
        </p>
        <div className="flex gap-2">
          <input data-testid="accept-timeout" value={timeoutInput} onChange={(e) => setTimeoutInput(e.target.value)}
            className={inputCls} inputMode="numeric" type="number" min={1} max={120} aria-label="လက်ခံရမည့် မိနစ်" />
          <button type="button" data-testid="accept-timeout-save"
            onClick={() => {
              const n = Number(timeoutInput);
              if (!Number.isFinite(n) || n < 1 || n > 120) { showToast("၁–၁၂၀ မိနစ်အတွင်း ထည့်ပေးပါ"); return; }
              setState((st) => (st ? { ...st, settings: { ...st.settings, acceptTimeoutMinutes: Math.round(n) } } : st));
              showToast(`လက်ခံချိန် ${Math.round(n)} မိနစ် သတ်မှတ်ပြီးပါပြီ`);
            }}
            className="gold-grad min-h-[48px] shrink-0 rounded-full px-6 font-extrabold text-espresso-deep shadow-gold ring-1 ring-gold/50 active:scale-[0.98]">
            သိမ်းရန်
          </button>
        </div>
      </section>

      <section className="space-y-3 card-premium rounded-[18px] p-4" aria-label="မြို့နာမည်">
        <Field label="မြို့နာမည်">
          <input data-testid="city-name" value={cityName} onChange={(e) => setCityName(e.target.value)} className={inputCls} placeholder="မြို့နာမည် ထည့်ပါ" />
        </Field>
        <PrimaryBtn testId="city-save" onClick={() => {
          if (!cityName.trim()) { showToast("မြို့နာမည် ထည့်ပေးပါ"); return; }
          setState((st) => (st ? { ...st, cityName: cityName.trim() } : st));
          showToast("မြို့နာမည် သိမ်းပြီးပါပြီ");
        }}>
          မြို့နာမည် သိမ်းရန်
        </PrimaryBtn>
      </section>

      <section aria-label="ရပ်ကွက်စာရင်း" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-bold">ရပ်ကွက်များ ({state.wards.length})</h3>
          <button type="button" data-testid="admin-add-ward" onClick={() => setEditingWard("new")}
            className="gold-grad min-h-[44px] rounded-full px-5 font-extrabold text-espresso-deep shadow-gold ring-1 ring-gold/50 transition active:scale-[0.97]">
            + ရပ်ကွက် ထည့်ရန်
          </button>
        </div>
        {state.wards.map((ward) => {
          const shopCount = state.shops.filter((s) => s.wardId === ward.id).length;
          return (
            <article key={ward.id} className="card-premium rounded-[16px] p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h4 className="font-bold">{ward.name}{ward.isDemo && <span className="ml-2 rounded-full bg-gold-soft px-2 py-0.5 text-xs font-bold text-gold ring-1 ring-gold/30">နမူနာ</span>}</h4>
                  <p className="mt-1 text-sm text-ink/65">
                    ပို့ဆောင်ခ {formatMMK(ward.deliveryFee)} · ပို့ဆောင်ချိန် {ward.deliveryMinutes} မိနစ် · ဆိုင် {shopCount} ဆိုင်
                  </p>
                </div>
              </div>
              <div className="mt-1 flex items-center gap-1">
                <button type="button" onClick={() => setEditingWard(ward)}
                  className="min-h-[44px] rounded-full px-3 text-sm font-extrabold text-espresso active:scale-[0.98]">ပြင်ရန်</button>
                <button type="button" data-testid={`ward-delete-${ward.id}`} onClick={() => tryDeleteWard(ward)}
                  className="min-h-[44px] rounded-full px-3 text-sm font-semibold text-ink/45 active:scale-[0.98]">ဖျက်ရန်</button>
              </div>
            </article>
          );
        })}
      </section>

      {!connected && (<section className="card-premium rounded-[18px] p-4">
        <h3 className="font-bold">နမူနာ အချက်အလက်</h3>
        <p className="mt-1 text-sm leading-relaxed text-ink/65">
          အခုအဆင့်မှာ အချက်အလက်တွေက ဒီဖုန်း/စက်ထဲမှာပဲ သိမ်းထားပါတယ်။ နမူနာအတိုင်း ပြန်စချင်ရင် ပြန်လည်စတင်လို့ရပါတယ်။
        </p>
        <button type="button" onClick={() => setConfirmReset(true)}
          className="mt-3 min-h-[50px] w-full rounded-2xl bg-espresso-soft font-bold text-espresso ring-1 ring-gold/30 active:scale-[0.99]">
          နမူနာအတိုင်း ပြန်စရန်
        </button>
      </section>)}

      </>)}

      {editingWard && (
        <WardFormSheet initial={editingWard === "new" ? null : editingWard}
          onClose={() => setEditingWard(null)}
          onSubmit={(ward) => {
            setState((st) => (st ? { ...st, wards: upsertWard(st.wards, ward) } : st));
            setEditingWard(null);
            showToast(editingWard === "new" ? "ရပ်ကွက် အသစ် ထည့်ပြီးပါပြီ" : "ရပ်ကွက် ပြင်ပြီးပါပြီ");
          }} />
      )}

      {confirmReset && (
        <ConfirmDialog title="နမူနာအတိုင်း ပြန်စမလား?"
          body="ထည့်ထားတဲ့ ဆိုင်၊ menu၊ ရပ်ကွက်၊ order တွေနဲ့ ခြင်းထဲက ပစ္စည်းတွေ ပျောက်ပြီး နမူနာအချက်အလက် ပြန်ပေါ်လာပါမယ်။"
          confirmLabel="ပြန်စမယ်"
          onCancel={() => setConfirmReset(false)}
          onConfirm={() => { setConfirmReset(false); setState(resetState()); setCityName("မိုင်းဆတ်"); showToast("နမူနာအတိုင်း ပြန်စပြီးပါပြီ"); }} />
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

  function submit() {
    if (!name.trim()) { setError("ရပ်ကွက် နာမည် ထည့်ပေးပါ"); return; }
    const feeNum = Number(fee);
    const minNum = Number(minutes);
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
        <Field label="ပို့ဆောင်ခ (ကျပ်)">
          <input data-testid="ward-fee" value={fee} onChange={(e) => setFee(e.target.value)} className={inputCls} inputMode="numeric" type="number" min={0} placeholder="1000" />
        </Field>
        <Field label="ပို့ဆောင်ချိန် (မိနစ်)">
          <input data-testid="ward-minutes" value={minutes} onChange={(e) => setMinutes(e.target.value)} className={inputCls} inputMode="numeric" type="number" min={1} max={240} placeholder="20" />
        </Field>
        {error && <p role="alert" className="rounded-2xl bg-chili-soft px-4 py-3 font-medium text-chili">{error}</p>}
        <PrimaryBtn testId="ward-save" onClick={submit}>{initial ? "ပြင်ထားတာ သိမ်းရန်" : "ရပ်ကွက် ထည့်ရန်"}</PrimaryBtn>
      </div>
    </Sheet>
  );
}
