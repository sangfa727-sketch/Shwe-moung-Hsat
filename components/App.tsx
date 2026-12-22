"use client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { applyOrderActionToOrders } from "@/lib/order-action-logic";
import { findUniqueOrder } from "@/lib/order-logic";
import { loadStateWithSnapshot, saveStateIfUnchanged, STATE_STORAGE_KEY } from "@/lib/store";
import { seedState } from "@/lib/seed";
import {
  applyAutoCancel, AUTO_CANCEL_REASON, isActiveOrder, isUnassignedReady, reorderToCart,
  type OrderAction,
} from "@/lib/order-logic";
import { riderActiveDeliveries } from "@/lib/rider-logic";
import { customerVisibleShops, isShopApproved } from "@/lib/shop-registration";
import { Checkout, CustomerOrders } from "./Orders";
import { Admin } from "./Admin";
import { Owner } from "./Owner";
import { AuthScreen, RoleRequestScreen } from "./Auth";
import { canContinueRoleRequest } from "@/lib/role-request-flow";
import { isNeonOperationalWorkflowReadOnly } from "@/lib/neon-operational-capabilities";
import { assertNeonProfileSessionIdentity } from "@/lib/neon-session-identity";
import { hasAppContextRole } from "@/lib/app-shells";
import { isSupabaseConfigured } from "@/lib/supabase-config";
import { isNeonAuthConfigured, loadNeonProfile, neonAuth, saveNeonProfile, submitRoleRequest, type NeonAppProfile } from "@/lib/neon-auth";
import {
  fetchProfile, fetchRemoteSlice, getSupabase, mergeRemoteSlice,
  syncStateDiff, visibleTabs, type Profile,
} from "@/lib/supabase";
import { RiderView } from "./Rider";
import { CategoryIcon, Chip, ConfirmDialog, EmptyState, LogoMark, PinIcon, PrimaryBtn, Sheet, SplashScreen, Stepper, artClass, inputCls } from "./ui";
import {
  ALL_CATEGORY_NAME, categoryColor, categoryNamesForShop,
  ensureShopCategories, shopMatchesCategory,
} from "@/lib/shop-categories";

type View = "home" | "cart" | "checkout" | "orders" | "owner" | "admin" | "rider" | "profile";

export type AppContext = "customer" | "shop_owner" | "rider";

export default function App({ appContext = "customer" }: { appContext?: AppContext }) {
  const sb = getSupabase();
  const authEnabled = isNeonAuthConfigured();
  // Neon Auth identities must never be reused as Supabase data-layer identities.
  // Until Neon operational APIs are ready, Neon mode stays read-only/demo for business workflows.
  const connected = !authEnabled && isSupabaseConfigured() && sb !== null;
  const [state, setRawState] = useState<AppState | null>(null);
  const [storageIssue, setStorageIssue] = useState<"conflict" | "unavailable" | "invalid" | null>(null);
  const [persistenceResult, setPersistenceResult] = useState<{ state: AppState; ok: boolean; reason?: "conflict" | "unavailable" } | null>(null);
  const storageSnapshotRef = useRef<string | null>(null);
  const storageConflictRef = useRef(false);
  const storageSaveChainRef = useRef<Promise<void>>(Promise.resolve());
  const [profile, setProfile] = useState<Profile | null>(null);
  const [neonProfile, setNeonProfile] = useState<NeonAppProfile | null>(null);
  const neonProfileRef = useRef<NeonAppProfile | null>(null);
  neonProfileRef.current = neonProfile;
  const [neonSessionActive, setNeonSessionActive] = useState(false);
  const [profileRetryKey, setProfileRetryKey] = useState(0);
  // OAuth callback carries a public role-request intent; this never grants a role.
  const [roleRequestIntent] = useState<AppContext | null>(() => {
    if (typeof window === "undefined") return null;
    const requestedRole = new URLSearchParams(window.location.search).get("roleRequest");
    return requestedRole === "shop_owner" || requestedRole === "rider" ? requestedRole : null;
  });
  const [authChecked, setAuthChecked] = useState<boolean>(!connected && !authEnabled);
  const [guest, setGuest] = useState(false);
  const [remoteError, setRemoteError] = useState("");
  const profileRef = useRef<Profile | null>(null);
  profileRef.current = profile;
  // Prevent duplicate mismatch handling when the auth callback and session observer race.
  const rejectedRoleSessionRef = useRef<string | null>(null);
  const syncChain = useRef<Promise<void>>(Promise.resolve());
  const handleNeonProfile = useCallback((remote: NeonAppProfile | null, errorMessage?: string, sessionPresent = Boolean(remote), sessionUserId?: string) => {
    setNeonSessionActive(sessionPresent);
    // A profile/API failure must not turn a valid Better Auth session into a signed-out state.
    // Keep any previously loaded profile and expose an explicit retry path instead.
    if (!remote && errorMessage && sessionPresent) {
      // Never retain a profile from a previous account after a cross-account session switch.
      if (neonProfileRef.current?.id !== sessionUserId) {
        setNeonProfile(null);
        setProfile(null);
      }
      setRemoteError(errorMessage);
      setAuthChecked(true);
      return;
    }
    const hasCurrentAppRole = Boolean(remote && hasAppContextRole(remote.roles, appContext));
    const canSubmitRoleRequest = Boolean(remote && canContinueRoleRequest(
      remote.roles, appContext, roleRequestIntent, remote.roleRequest,
    ));
    if (remote && !hasCurrentAppRole && !canSubmitRoleRequest) {
      // A route is not an authorization boundary: reject mismatched role sessions.
      // The auth callback and session observer can report the same session concurrently.
      setNeonSessionActive(false);
      setNeonProfile(null);
      setProfile(null);
      setGuest(false);
      setRemoteError("");
      setAuthChecked(true);
      const rejectionKey = remote.id + ":" + appContext;
      if (rejectedRoleSessionRef.current !== rejectionKey) {
        rejectedRoleSessionRef.current = rejectionKey;
        showToast("ဤ App သို့ ဝင်ခွင့်မရှိပါ — သင့် Account Role နှင့် ကိုက်ညီသော App ကို အသုံးပြုပါ");
        void neonAuth.signOut().then((result) => {
          if (result.error) showToast("Role မကိုက်ညီသည့် Session ကို အလိုအလျောက်ထွက်မရပါ — Sign out ကို ပြန်လုပ်ပါ");
        }).catch(() => {
          showToast("Role မကိုက်ညီသည့် Session ကို အလိုအလျောက်ထွက်မရပါ — Sign out ကို ပြန်လုပ်ပါ");
        });
      }
      return;
    }
    if (remote) rejectedRoleSessionRef.current = null;
    else if (!errorMessage) rejectedRoleSessionRef.current = null;
    setNeonProfile(remote);
    setProfile(remote ? {
      id: remote.id, role: remote.role, name: remote.name, phone: remote.phone,
      shopId: remote.shopId, riderId: remote.riderId,
    } : null);
    setRemoteError(errorMessage || "");
    setAuthChecked(true);
    if (!remote) setGuest(false);
    if (errorMessage) showToast(errorMessage);
  }, [appContext, roleRequestIntent]);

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
  const pendingOrderActionLockRef = useRef(false);
  const [pendingOrderAction, setPendingOrderAction] = useState<{
    orderId: string; shopId: string; action: OrderAction; reason?: string; prepExtraMinutes?: number;
    phase: "queued" | "committing"; baselineHistoryLength?: number; expectedHistoryStatus?: string;
  } | null>(null);
  const [shopDetailId, setShopDetailId] = useState<string | null>(null);
  const [focusOrderId, setFocusOrderId] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    // Neon Auth mode must never hydrate another account's legacy device-local data.
    // Keep existing localStorage untouched until a user-scoped backend store exists.
    const loaded = authEnabled
      ? { state: seedState(), snapshot: null, canPersist: true }
      : loadStateWithSnapshot();
    storageSnapshotRef.current = loaded.snapshot;
    if (!loaded.canPersist) {
      storageConflictRef.current = true;
      setStorageIssue("invalid");
    }
    // Connected mode: remote data မရောက်ခင် demo data ကို အစစ်လို မပြပါ။
    setRawState(connected
      ? { ...loaded.state, shops: [], items: [], orders: [], riders: [], cart: clearCart() }
      : loaded.state);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!state || connected || authEnabled) return;
    const stateToSave = state;
    if (storageConflictRef.current) {
      setPersistenceResult({ state: stateToSave, ok: false, reason: "conflict" });
      return;
    }
    storageSaveChainRef.current = storageSaveChainRef.current.then(async () => {
      if (storageConflictRef.current) {
        setPersistenceResult({ state: stateToSave, ok: false, reason: "conflict" });
        return;
      }
      const saved = await saveStateIfUnchanged(stateToSave, storageSnapshotRef.current);
      if (saved.ok) {
        storageSnapshotRef.current = saved.snapshot;
        setPersistenceResult({ state: stateToSave, ok: true });
      } else if (saved.reason === "conflict") {
        storageConflictRef.current = true;
        setStorageIssue("conflict");
        setPersistenceResult({ state: stateToSave, ok: false, reason: "conflict" });
      } else {
        setStorageIssue("unavailable");
        setPersistenceResult({ state: stateToSave, ok: false, reason: "unavailable" });
      }
    }).catch(() => {
      setStorageIssue("unavailable");
      setPersistenceResult({ state: stateToSave, ok: false, reason: "unavailable" });
    });
  }, [state, connected, authEnabled]);

  // Another same-origin tab changed or cleared the persisted snapshot.
  // Do not hydrate over in-memory edits or silently overwrite the other tab.
  useEffect(() => {
    if (connected || authEnabled) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== STATE_STORAGE_KEY && event.key !== null) return;
      if (event.newValue === storageSnapshotRef.current) return;
      storageConflictRef.current = true;
      setStorageIssue("conflict");
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [connected, authEnabled]);

  // Connected mode: session/profile ဖတ်၊ remote data ဖတ်၊ realtime နားထောင်။
  useEffect(() => {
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
  }, [connected]);

  // Notify only after an auto-cancel has been committed to React state.
  // The ref tracks status transitions so initial/historical cancelled orders
  // do not generate a misleading notification.
  const previousOrderStatuses = useRef<Map<string, { status: string; endReason?: string }> | null>(null);
  useEffect(() => {
    if (!state) return;
    const previous = previousOrderStatuses.current;
    const current = new Map(state.orders.map((order) => [
      `${order.shopId}:${order.id}`, { status: order.status, endReason: order.endReason },
    ]));
    if (previous) {
      const newlyTimedOut = state.orders.filter((order) =>
        previous.get(`${order.shopId}:${order.id}`)?.status === "pending"
        && order.status === "cancelled"
        && order.endReason === AUTO_CANCEL_REASON
      );
      if (newlyTimedOut.length === 1) {
        showToast(`Order ${newlyTimedOut[0].code} ကို ဆိုင်လက်မခံလို့ ပယ်လိုက်ပါပြီ`);
      } else if (newlyTimedOut.length > 1) {
        showToast(`Order ${newlyTimedOut.length} ခုကို ဆိုင်လက်မခံလို့ အလိုအလျောက် ပယ်လိုက်ပါပြီ`);
      }
    }
    previousOrderStatuses.current = current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.orders]);

  // Auto-cancel pending orders the shop did not accept in time.
  // Keep the state updater pure; notification is handled after commit above.
  useEffect(() => {
    const tick = () => {
      const now = Date.now();
      setState((st) => {
        if (!st) return st;
        const { orders, timedOut } = applyAutoCancel(st.orders, now);
        return timedOut.length === 0 ? st : { ...st, orders };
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

  if (authEnabled && authChecked && neonSessionActive && !profile && !guest) {
    return (
      <>
        <NeonSessionBridge onProfile={handleNeonProfile} retryKey={profileRetryKey} />
        <div className="app-column mx-auto flex min-h-dvh w-full max-w-[440px] flex-col justify-center px-4 py-8">
          <section className="card-premium space-y-3 rounded-[18px] p-5" data-testid="neon-profile-recovery">
            <h1 className="text-lg font-extrabold">Account Session ရှိနေပါသည်</h1>
            <p role="alert" className="text-sm leading-relaxed text-ink/70">{remoteError || "Profile ကို ဖတ်မရသေးပါ။"} Session ကို မထွက်စေဘဲ ပြန်လည်ချိတ်ဆက်နိုင်ပါသည်။</p>
            <PrimaryBtn testId="neon-profile-retry" onClick={() => setProfileRetryKey((value) => value + 1)}>ပြန်ကြိုးစားရန်</PrimaryBtn>
            <button type="button" data-testid="neon-profile-signout" onClick={() => {
              void neonAuth.signOut().then((result) => {
                if (result.error) { showToast("အကောင့်ထွက်မရပါ — ပြန်ကြိုးစားပါ"); return; }
                handleNeonProfile(null, undefined, false);
              }).catch(() => showToast("အကောင့်ထွက်မရပါ — ပြန်ကြိုးစားပါ"));
            }} className="min-h-[46px] w-full rounded-full bg-teal-soft px-5 text-sm font-extrabold text-teal ring-1 ring-primary/30">အကောင့်ထွက်ရန်</button>
          </section>
        </div>
      </>
    );
  }

  if (authEnabled && authChecked && !profile && !guest) {
    return (
      <>
      <NeonSessionBridge onProfile={handleNeonProfile} retryKey={profileRetryKey} />
      <AuthScreen appContext={appContext} showToast={showToast}
        onDone={(remote: NeonAppProfile) => handleNeonProfile(remote)}
        onGuest={() => setGuest(true)} />
      </>
    );
  }

  if (!state || (connected && !authChecked) || (authEnabled && !authChecked)) {
    return <><NeonSessionBridge onProfile={handleNeonProfile} retryKey={profileRetryKey} /><SplashScreen /></>;
  }

  // A multi-role Customer identity may apply for an additional Shop/Rider role,
  // but remains in its existing shell until Admin approval and provisioning.
  if (authEnabled && neonProfile && !hasAppContextRole(neonProfile.roles, appContext)
    && (appContext === "shop_owner" || appContext === "rider")
    && canContinueRoleRequest(neonProfile.roles, appContext, roleRequestIntent, neonProfile.roleRequest)) {
    return (
      <>
        <NeonSessionBridge onProfile={handleNeonProfile} retryKey={profileRetryKey} />
        <RoleRequestScreen
          appContext={appContext}
          profile={neonProfile}
          showToast={showToast}
          onDone={handleNeonProfile}
          onSignOut={() => {
            void neonAuth.signOut().then((result) => {
              if (result.error) showToast("အကောင့်ထွက်မရပါ — ပြန်ကြိုးစားပါ");
              else handleNeonProfile(null);
            }).catch(() => showToast("အကောင့်ထွက်မရပါ — ပြန်ကြိုးစားပါ"));
          }}
        />
      </>
    );
  }

  const selectedWard = state.wards.find((w) => w.id === state.selectedWardId) ?? state.wards[0] ?? {
    id: "",
    name: "ရပ်ကွက် မသတ်မှတ်ရသေး",
    deliveryFee: 0,
    deliveryMinutes: 0,
  };
  const cartShop = state.shops.find((s) => s.id === state.cart.shopId);
  const totals = cartTotals(state.cart, state.items, cartShop, selectedWard);
  const pendingCount = state.orders.filter((o) => o.status === "pending").length;
  const activeOrderCount = state.orders.filter(isActiveOrder).length;
  const unassignedReadyCount = state.orders.filter(isUnassignedReady).length;
  const failedCount = state.orders.filter((o) => o.status === "delivery_failed").length;
  const adminAttentionCount = pendingCount + unassignedReadyCount + failedCount;
  // Neon Auth currently provides identity/profile only; do not expose legacy
  // Supabase-backed Owner/Admin/Rider/Order operations in Neon mode.
  const tabs = authEnabled
    ? { home: true, cart: true, orders: false, owner: false, admin: false, rider: false }
    : visibleTabs(connected, profile);
  const riderBadgeCount = state.currentRiderId
    ? riderActiveDeliveries(state.orders, state.currentRiderId).length
    : state.orders.filter((o) => o.riderId && (o.status === "assigned" || o.status === "picked_up")).length;

  function handleOrderAction(order: Order, action: OrderAction, reason?: string, prepExtraMinutes?: number) {
    // This component currently processes one action at a time; guard synchronously
    // so rapid clicks cannot overwrite the single pending-action slot.
    if (pendingOrderActionLockRef.current) {
      showToast("ယခင် Order လုပ်ဆောင်ချက်ကို စစ်ဆေးနေပါတယ် — ခဏစောင့်ပေးပါ");
      return;
    }
    pendingOrderActionLockRef.current = true;
    // The order object supplies identity only. Apply transitions to latest state.
    setPendingOrderAction({ orderId: order.id, shopId: order.shopId, action, reason, prepExtraMinutes, phase: "queued" });
  }

  useEffect(() => {
    if (!pendingOrderAction || !state) return;
    const request = pendingOrderAction;

    if (request.phase === "queued") {
      const current = findUniqueOrder(state.orders, request.orderId, request.shopId);
      const baselineHistoryLength = current?.history.length ?? -1;
      const expectedHistoryStatus = request.action === "accept" ? "accepted"
        : request.action === "reject" ? "rejected"
        : request.action === "preparing" ? "preparing"
        : request.action === "ready" ? "ready"
        : "cancelled";
      // Capture time outside the updater; React may invoke a pure updater more than once.
      const now = Date.now();
      setPendingOrderAction({ ...request, phase: "committing", baselineHistoryLength, expectedHistoryStatus });
      setState((latest) => {
        if (!latest) return latest;
        const applied = applyOrderActionToOrders(latest.orders, request, now);
        return applied.result.ok ? { ...latest, orders: applied.orders } : latest;
      });
      return;
    }

    const current = findUniqueOrder(state.orders, request.orderId, request.shopId);
    const committed = Boolean(current && (request.baselineHistoryLength ?? -1) >= 0
      && current.history.slice(request.baselineHistoryLength ?? -1)
        .some((event) => event.status === request.expectedHistoryStatus));

    if (!committed) {
      showToast(current
        ? "Order အခြေအနေ သို့မဟုတ် လက်ခံချိန် ပြောင်းလဲသွားပါပြီ — လုပ်ဆောင်ချက် မပြုလုပ်နိုင်ပါ"
        : "Order ကို နောက်ဆုံးစာရင်းထဲမှာ မတွေ့တော့ပါ — ပြန်လည်စစ်ဆေးပါ");
      pendingOrderActionLockRef.current = false;
      setPendingOrderAction(null);
      return;
    }

    const code = current!.code;
    showToast(
      request.action === "accept" ? "Order " + code + " ကို လက်ခံပြီးပါပြီ" + (request.prepExtraMinutes ? " (ပြင်ဆင် +" + request.prepExtraMinutes + " မိနစ်)" : "")
      : request.action === "reject" ? "Order " + code + " ကို ငြင်းပြီးပါပြီ"
      : request.action === "preparing" ? "ပြင်ဆင်နေပြီလို့ မှတ်ပြီးပါပြီ"
      : request.action === "ready" ? "အသင့်ဖြစ်ပြီလို့ မှတ်ပြီးပါပြီ"
      : "Order " + code + " ကို ပယ်ပြီးပါပြီ",
    );
    pendingOrderActionLockRef.current = false;
    setPendingOrderAction(null);
  }, [pendingOrderAction, state]);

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
    <>
    <NeonSessionBridge onProfile={handleNeonProfile} retryKey={profileRetryKey} />
    <div className={`app-column mx-auto min-h-dvh w-full max-w-[440px] ${cartBarVisible ? "pb-52" : "pb-28"}`}>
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
                      နမူနာ demo
                    </span>
                  )}
                </h1>
                <p className="mt-0.5 whitespace-nowrap text-[11px] font-semibold leading-snug text-ink/70">{state.cityName} · အစားအစာ ပို့ဆောင်မှု</p>
              </div>
            </div>
            {authEnabled && !profile && (
              <button type="button" data-testid="nav-signin" onClick={() => setGuest(false)}
                className="glass-chip flex min-h-[44px] shrink-0 items-center rounded-full px-4 text-sm font-extrabold text-teal transition active:scale-[0.97]">
                ဝင်ရန်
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
        {storageIssue === "conflict" && (
          <p role="alert" data-testid="storage-conflict" className="mb-3 rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm font-bold text-danger ring-1 ring-danger/20">
            အခြား Tab တစ်ခုက Data ကို ပြောင်းလဲသိမ်းဆည်းထားပါတယ်။ ဒီ Tab မှာ ဆက်မပြင်ပါနှင့်။ မသိမ်းရသေးသော ပြောင်းလဲမှုများကို လိုအပ်ပါက မှတ်သားပြီး နောက်ဆုံး Data ကို ရယူရန် Page ကို Reload လုပ်ပါ။
          </p>
        )}
        {storageIssue === "unavailable" && (
          <p role="alert" data-testid="storage-unavailable" className="mb-3 rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm font-bold text-danger ring-1 ring-danger/20">
            စက်ထဲတွင် Data သိမ်းဆည်းမရပါ။ Storage နေရာလွတ်နှင့် Browser Permission ကို စစ်ဆေးပါ။ လက်ရှိပြောင်းလဲမှုများကို သိမ်းပြီးပြီဟု မယူဆပါနှင့်။
          </p>
        )}
        {storageIssue === "invalid" && (
          <p role="alert" data-testid="storage-invalid" className="mb-3 rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm font-bold text-danger ring-1 ring-danger/20">
            စက်ထဲရှိ ယခင် Data ကို မှန်ကန်စွာဖတ်မရပါ။ မူရင်း Data ကို မဖျက်မိစေရန် သိမ်းဆည်းမှုကို ယာယီပိတ်ထားပါတယ်။ ဆက်မပြင်မီ Data Recovery စစ်ဆေးရန်လိုအပ်ပါတယ်။
          </p>
        )}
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
              if (authEnabled) {
                showToast("Order စနစ်ကို Neon Backend နဲ့ မချိတ်ဆက်ရသေးပါ — လောလောဆယ် Demo ကြည့်ရှုနိုင်ပါတယ်");
                return;
              }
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
          <CustomerOrders state={state} focusOrderId={focusOrderId} showToast={showToast}
            onCancel={(order) => handleOrderAction(order, "cancel", "Customer က ပယ်လိုက်ပါတယ်")}
            onReorder={handleReorder}
            onBrowse={() => { setView("home"); setShopDetailId(null); }} />
        )}
        {view === "profile" && (
          <>
            {authEnabled && neonProfile?.roleRequest && (
              <section data-testid="role-request-status" aria-live="polite" className="card-premium mb-3 space-y-2 rounded-[18px] p-4 ring-1 ring-primary/30">
                <h2 className="font-extrabold">Role လျှောက်လွှာအခြေအနေ</h2>
                <p className="text-sm text-ink/70">လျှောက်ထားသည့်အမျိုးအစား — <b>{neonProfile.roleRequest.requested_role === "shop_owner" ? "Shop Owner" : "Rider"}</b></p>
                <p className="text-sm font-bold" data-testid="role-request-status-value">
                  {neonProfile.roleRequest.status === "pending" ? "စိစစ်အတည်ပြုရန် စောင့်ဆိုင်းနေသည်" : neonProfile.roleRequest.status === "approved" ? "လျှောက်လွှာ အတည်ပြုပြီးပါပြီ" : "လျှောက်လွှာကို ပယ်ချထားပါသည်"}
                </p>
                {neonProfile.roleRequest.status === "approved" && <p className="text-xs leading-relaxed text-ink/60">အတည်ပြုထားခြင်းသည် လုပ်ငန်းဆိုင်ရာ access အလိုအလျောက်ရရှိခြင်း မဟုတ်ပါ။ သက်ဆိုင်ရာ provisioning နှင့် permission စစ်ဆေးမှု ပြီးမှသာ အသုံးပြုနိုင်ပါမည်။</p>}
              </section>
            )}
            <CustomerProfileView state={state} setState={setState} showToast={showToast} connected={connected} authEnabled={authEnabled}
              serverProfile={neonProfile}
              onSaveProfile={authEnabled ? async (input) => {
                await saveNeonProfile(input);
                setNeonProfile((current) => current ? { ...current, name: input.name, phone: input.phone } : current);
              } : undefined}
              onSubmitRoleRequest={authEnabled ? async (input) => {
                await submitRoleRequest(input);
                setNeonProfile((current) => current ? {
                  ...current,
                  name: input.name,
                  phone: input.phone,
                  roleRequest: { requested_role: input.role, status: "pending" },
                } : current);
              } : undefined}
              onSignOut={authEnabled ? async () => {
                try {
                  const result = await neonAuth.signOut();
                  if (result.error) throw result.error;
                  setNeonSessionActive(false);
                  setProfile(null);
                  setNeonProfile(null);
                  setGuest(false);
                  setView("home");
                  setAuthChecked(true);
                  showToast("အကောင့်ထွက်ပြီးပါပြီ");
                } catch {
                  showToast("အကောင့်ထွက်မရပါ — အင်တာနက်ချိတ်ဆက်မှုကို စစ်ပြီး ပြန်ကြိုးစားပါ");
                }
              } : undefined}
              onOpenShop={(id) => { setView("home"); setShopDetailId(id); }} onBrowseOrders={() => {
                if (authEnabled) {
                  showToast("Neon Order History API မပြီးသေးပါ — Demo Order များကို အစစ်အဖြစ် မပြသပါ");
                  return;
                }
                setView("orders");
              }} />
          </>
        )}
        {view === "owner" && (
          <Owner state={state} setState={setState} showToast={showToast} persistenceResult={persistenceResult} onOrderAction={handleOrderAction}
            ownShopId={connected && profile?.role === "shop_owner" ? profile.shopId : undefined}
            ownerId={connected && profile?.role === "shop_owner" ? profile.id : undefined}
            ownerName={connected && profile?.role === "shop_owner" ? profile.name : undefined}
            neonReadOnly={authEnabled && isNeonOperationalWorkflowReadOnly("shopManagement")} />
        )}
        {view === "admin" && (
          <Admin state={state} setState={setState} showToast={showToast}
            connected={connected} profile={profile}
            onSignOut={authEnabled ? async () => {
              try {
                const result = await neonAuth.signOut();
                if (result.error) throw result.error;
                setNeonSessionActive(false);
                setProfile(null);
                setNeonProfile(null);
                setGuest(false);
                setView("home");
                setAuthChecked(true);
              } catch {
                showToast("အကောင့်ထွက်မရပါ — အင်တာနက်ချိတ်ဆက်မှုကို စစ်ပြီး ပြန်ကြိုးစားပါ");
              }
            } : undefined} />
        )}
        {view === "rider" && (
          <RiderView state={state} setState={setState} showToast={showToast}
            lockedRiderId={connected && profile?.role === "rider" ? profile.riderId : null}
            neonReadOnly={authEnabled && isNeonOperationalWorkflowReadOnly("riderDelivery")} />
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
        <div className="glass-nav mx-auto grid w-full max-w-[416px] rounded-[30px] px-1.5 py-1.5"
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
    </>
  );
}

/** Keeps BetterAuthReactAdapter session state reactive, including cross-tab sign-out. */
function NeonSessionBridge({ onProfile, retryKey }: {
  onProfile: (profile: NeonAppProfile | null, errorMessage?: string, sessionPresent?: boolean, sessionUserId?: string) => void;
  retryKey: number;
}) {
  const { data: session, isPending, error } = neonAuth.useSession();

  useEffect(() => {
    if (isPending) return;
    let alive = true;
    if (error) {
      // A session lookup error is not proof that the user signed out; preserve the session flow and retry.
      onProfile(null, "Neon Auth session ကို အတည်မပြုနိုင်ပါ — ပြန်ကြိုးစားပေးပါ", true, session?.user?.id);
      return () => { alive = false; };
    }
    if (!session?.user) {
      onProfile(null, undefined, false);
      return () => { alive = false; };
    }
    void loadNeonProfile().then((remote) => {
      assertNeonProfileSessionIdentity(remote.id, session.user.id);
      if (alive) onProfile(remote, undefined, true, session.user.id);
    }).catch(() => {
      if (alive) onProfile(null, "Neon Profile ကို ပြန်ဖတ်မရပါ — အင်တာနက်နှင့် API ကို စစ်ပါ", true, session.user.id);
    });
    return () => { alive = false; };
  }, [session, isPending, error, onProfile, retryKey]);

  return null;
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

  if (state.wards.length === 0) {
    return (
      <EmptyState
        title="ပို့ဆောင်မည့် ရပ်ကွက်များ မသတ်မှတ်ရသေးပါ"
        body="ဆိုင်များနှင့် Order စနစ်ကို အသုံးပြုနိုင်ရန် Admin မှ ပို့ဆောင်ရေးရပ်ကွက်များကို အရင်သတ်မှတ်ပေးရန် လိုအပ်ပါသည်။"
      />
    );
  }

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

      <section aria-label="ဆိုင်စာရင်း" className="space-y-2">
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
                    onToggle={() => toggleFavouriteInState(setState, shop, showToast, isNeonAuthConfigured())} />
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
              onToggle={() => toggleFavouriteInState(setState, shop, showToast, isNeonAuthConfigured())} />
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
    } else {
      switch (result.reason) {
        case "other-shop":
          setPendingOtherShop({ item, qty, option, note });
          break;
        case "sold-out":
          showToast("ဒီအစားအစာ ကုန်နေပါတယ်");
          break;
        case "shop-closed":
          showToast("ဆိုင် ပိတ်ထားပါတယ်");
          break;
        case "invalid-item":
          showToast("အစားအစာအချက်အလက် မမှန်ကန်ပါ — ဆိုင်ကို အသိပေးပါ");
          break;
        case "invalid-quantity":
          showToast("အရေအတွက် မမှန်ကန်ပါ — ပြန်ရွေးချယ်ပါ");
          break;
        case "invalid-option":
          showToast("ရွေးချယ်ထားသော Option မမှန်ကန်ပါ — ပြန်ရွေးချယ်ပါ");
          break;
      }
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
                onToggle={() => toggleFavouriteInState(setState, shop, showToast, isNeonAuthConfigured())} />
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
            } else {
              switch (result.reason) {
                case "other-shop":
                  showToast("ခြင်းထဲမှာ တခြားဆိုင်က ပစ္စည်း ရှိနေပါတယ်");
                  break;
                case "sold-out":
                  showToast("ဒီအစားအစာ ကုန်သွားပါပြီ");
                  break;
                case "shop-closed":
                  showToast("ဆိုင် ပိတ်သွားပါပြီ");
                  break;
                case "invalid-item":
                  showToast("အစားအစာအချက်အလက် မမှန်ကန်ပါ — ဆိုင်ကို အသိပေးပါ");
                  break;
                case "invalid-quantity":
                  showToast("အရေအတွက် မမှန်ကန်ပါ — ပြန်ရွေးချယ်ပါ");
                  break;
                case "invalid-option":
                  showToast("ရွေးချယ်ထားသော Option မမှန်ကန်ပါ — ပြန်ရွေးချယ်ပါ");
                  break;
              }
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

  if (state.wards.length === 0) {
    return (
      <div className="rise space-y-3">
        <EmptyState
          title="ပို့ဆောင်မည့် ရပ်ကွက်များ မသတ်မှတ်ရသေးပါ"
          body="ရပ်ကွက်နှင့် ပို့ဆောင်ခများ သတ်မှတ်ပြီးမှ Order ဆက်လက်တင်နိုင်ပါမည်။ ခြင်းထဲရှိ အချက်အလက်များကို မဖျက်ထားပါ။"
        />
        <PrimaryBtn onClick={onBrowse}>ဆိုင်များ ကြည့်ရန်</PrimaryBtn>
      </div>
    );
  }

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
