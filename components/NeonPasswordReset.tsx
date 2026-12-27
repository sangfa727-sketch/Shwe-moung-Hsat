"use client";

import React, { useEffect, useState } from "react";
import { completeNeonPasswordReset } from "@/lib/neon-auth";
import { Field, LogoMark, PrimaryBtn, inputCls } from "@/components/ui";

export function NeonPasswordResetScreen() {
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const resetToken = params.get("token") ?? "";
    setToken(resetToken);
    // Remove the one-time credential from the address bar/history immediately.
    // The reset token is kept only in component memory for this page session.
    if (resetToken || params.has("error")) {
      window.history.replaceState(null, "", window.location.pathname);
    }
    if (params.has("error") || !resetToken) {
      setError("Reset Link သက်တမ်းကုန်သွားခြင်း သို့မဟုတ် မမှန်ကန်ခြင်း ဖြစ်နိုင်ပါတယ်။ Link အသစ်တောင်းပါ။");
    }
  }, []);

  async function submit() {
    setError("");
    if (!token) {
      setError("Reset Token မတွေ့ပါ။ Link အသစ်တောင်းပါ။");
      return;
    }
    if (password.length < 8) {
      setError("Password အနည်းဆုံး ၈ လုံး ထည့်ပါ။");
      return;
    }
    if (password !== confirm) {
      setError("Password နှစ်ခု မတူညီပါ။");
      return;
    }
    setBusy(true);
    try {
      await completeNeonPasswordReset(token, password);
      setComplete(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Password ပြောင်းလဲ၍ မရပါ။ Link အသစ်တောင်းပါ။");
    } finally {
      setBusy(false);
    }
  }

  function backToApp() {
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
    window.location.assign(`${basePath}/`);
  }

  return (
    <main className="app-column mx-auto flex min-h-dvh w-full max-w-[440px] flex-col justify-center px-4 py-10">
      <div className="mb-5 text-center">
        <div className="mb-2 flex justify-center"><LogoMark size={52} /></div>
        <h1 className="text-2xl font-black text-ink">Password အသစ်သတ်မှတ်ရန်</h1>
        <p className="mt-1 text-sm text-ink/60">Big Big · မိုင်းဆတ်</p>
      </div>
      <section className="card-premium space-y-4 rounded-[18px] p-4">
        {complete ? (
          <>
            <p role="status" className="text-center font-bold text-teal">Password အသစ် သတ်မှတ်ပြီးပါပြီ။</p>
            <PrimaryBtn onClick={backToApp}>အကောင့်ဝင်ရန်</PrimaryBtn>
          </>
        ) : (
          <>
            <Field label="Password အသစ်">
              <input data-testid="neon-reset-password" type="password" autoComplete="new-password"
                value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Password ထပ်မံထည့်ရန်">
              <input data-testid="neon-reset-confirm" type="password" autoComplete="new-password"
                value={confirm} onChange={(e) => setConfirm(e.target.value)} className={inputCls}
                onKeyDown={(e) => { if (e.key === "Enter") void submit(); }} />
            </Field>
            {error && <p role="alert" className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm font-bold text-danger">{error}</p>}
            <PrimaryBtn testId="neon-reset-submit" disabled={busy || !token} onClick={() => void submit()}>
              {busy ? "ခဏစောင့်ပါ…" : "Password အသစ် သိမ်းရန်"}
            </PrimaryBtn>
            <button type="button" onClick={backToApp} className="min-h-[44px] w-full text-sm font-bold text-teal">နောက်မှ ပြန်လုပ်မည်</button>
          </>
        )}
      </section>
    </main>
  );
}
