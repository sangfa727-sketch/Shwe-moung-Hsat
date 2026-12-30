"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { AppState } from "@/lib/types";
import type { Profile } from "@/lib/supabase";
import { fetchNeonProfile } from "@/lib/api-client";
import { neonAuth } from "@/lib/neon-auth";
import { NeonAuthScreen } from "@/components/Auth";
import { NeonAdmin } from "@/components/NeonAdmin";
import { listNeonAdminOrders } from "@/lib/neon-orders";

function emptyOwnerState(): AppState {
  return {
    schemaVersion: 3,
    cityName: "မိုင်းဆတ်",
    wards: [],
    shops: [],
    items: [],
    cart: { shopId: null, lines: [] },
    selectedWardId: "",
    orders: [],
    riders: [],
    currentRiderId: null,
    settings: { acceptTimeoutMinutes: 10, commissionPercent: null },
    settlementMarks: {},
    shopCategories: [],
  };
}

export default function OwnerApp() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [checked, setChecked] = useState(false);
  const [stateValue, setState] = useState<AppState | null>(emptyOwnerState);
  const state = stateValue ?? emptyOwnerState();
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [revision, setRevision] = useState(0);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2600);
  }, []);

  const verifySession = useCallback(async () => {
    if (!neonAuth) {
      setError("Neon Auth configuration မရှိပါ။");
      setProfile(null);
      setChecked(true);
      return;
    }
    setChecked(false);
    try {
      const session = await neonAuth.adapter.getSession();
      if (session.error) throw session.error;
      if (!session.data.session) {
        setProfile(null);
        setError("");
        setChecked(true);
        return;
      }
      const verified = await fetchNeonProfile();
      setProfile(verified);
      setError(verified.role !== "admin" || verified.appOwner !== true
        ? "ဤ App ကို App Owner အကောင့်တစ်ခုတည်းသာ အသုံးပြုနိုင်ပါသည်။"
        : "");
    } catch (cause) {
      setProfile(null);
      setError(cause instanceof Error ? cause.message : "အကောင့်အတည်ပြုမရပါ။");
    } finally {
      setChecked(true);
    }
  }, []);

  useEffect(() => {
    void verifySession();
    if (!neonAuth) return;
    const { data } = neonAuth.adapter.onAuthStateChange(() => {
      setRevision((value) => value + 1);
    });
    return () => data.subscription.unsubscribe();
  }, [verifySession]);

  useEffect(() => {
    if (revision > 0) void verifySession();
  }, [revision, verifySession]);

  useEffect(() => {
    if (profile?.role !== "admin" || profile.appOwner !== true) return;
    let alive = true;
    void listNeonAdminOrders("all", 0).then((orders) => {
      if (alive) setState((current) => current ? { ...current, orders } : current);
    }).catch((cause) => {
      if (alive) setError(cause instanceof Error ? cause.message : "Order စာရင်းကို ဖတ်မရပါ။");
    });
    return () => { alive = false; };
  }, [profile?.id, profile?.role, profile?.appOwner]);

  async function signOut() {
    if (!neonAuth) return;
    const result = await neonAuth.adapter.signOut();
    if (result.error) {
      setError("အကောင့်ထွက်မအောင်မြင်ပါ။");
      return;
    }
    setProfile(null);
    setError("");
    setState(emptyOwnerState());
  }

  const isOwner = profile?.role === "admin" && profile.appOwner === true;
  const authScreen = useMemo(() => (
    <NeonAuthScreen
      showToast={showToast}
      onDone={() => { void verifySession(); }}
      onOwnerDone={() => { void verifySession(); }}
      onGuest={() => setError("ဧည့်သည်ဝင်ရောက်ခွင့် မရှိပါ။")}
      allowGuest={false}
    />
  ), [showToast, verifySession]);

  if (!checked) {
    return <main className="flex min-h-dvh items-center justify-center p-6 text-center"><p>App Owner အကောင့်ကို စစ်ဆေးနေပါသည်…</p></main>;
  }

  if (!profile) {
    return <main className="min-h-dvh">
      {authScreen}
      {error && <p role="alert" className="mx-4 mt-3 rounded-xl bg-danger-soft p-3 text-sm font-bold text-danger">{error}</p>}
    </main>;
  }

  if (!isOwner) {
    return <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6 text-center">
      <h1 className="text-xl font-black">App Owner သီးသန့်</h1>
      <p role="alert" className="text-sm text-danger">{error || "ဤအကောင့်တွင် App Owner authority မရှိပါ။"}</p>
      <button type="button" onClick={() => void signOut()} className="min-h-12 rounded-xl bg-teal px-4 font-bold text-white">အကောင့်ထွက်ရန်</button>
    </main>;
  }

  return <main className="mx-auto min-h-dvh w-full max-w-screen-2xl space-y-4 p-3 pb-10 sm:p-5 lg:p-8">
    <header className="flex items-center justify-between gap-3 rounded-2xl bg-teal p-4 text-white">
      <div><p className="text-xs opacity-75">SHWE MONG HSAT · {process.env.NEXT_PUBLIC_APP_ENV?.toUpperCase()}</p><h1 className="text-lg font-black">App Owner Console</h1><p className="text-xs opacity-80">{profile.name || "App Owner"} · Verified Owner</p></div>
      <button type="button" onClick={() => void signOut()} className="min-h-10 rounded-full border border-white/40 px-3 text-xs font-bold">ထွက်ရန်</button>
    </header>
    <NeonAdmin state={state} setState={setState} showToast={showToast} isAppOwner />
    {toast && <p role="status" className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-md rounded-xl bg-teal p-3 text-center text-sm font-bold text-white shadow-xl">{toast}</p>}
  </main>;
}
