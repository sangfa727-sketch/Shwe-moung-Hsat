"use client";
import React, { useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { authErrorMessage, type Profile } from "@/lib/supabase";
import { isValidEmailAddress } from "@/lib/email-validation";
import { Field, LogoMark, PrimaryBtn, inputCls } from "./ui";

/**
 * အကောင့်ဝင် / အကောင့်ဖွင့် screen (connected mode မှာပဲ ပေါ်တယ်)။
 * အကောင့်အသစ်တိုင်း customer အဖြစ် စတယ် — ဆိုင်ရှင်/rider/admin
 * ဖြစ်ဖို့ admin က promotion လုပ်ပေးရတယ် (docs/SUPABASE_SETUP.md)။
 */
export function AuthScreen({ sb, onDone, onGuest, showToast }: {
  sb: SupabaseClient;
  onDone: () => void;
  onGuest: () => void;
  showToast: (m: string) => void;
}) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError("");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Email ပုံစံ မှန်အောင် ထည့်ပေးပါ"); return;
    }
    if (password.length < 6) { setError("Password က အနည်းဆုံး ၆ လုံး ရှိရပါမယ်"); return; }
    if (mode === "signup" && !name.trim()) { setError("နာမည် ထည့်ပေးပါ"); return; }
    setBusy(true);
    try {
      if (mode === "signup") {
        const { data, error: err } = await sb.auth.signUp({
          email: email.trim(), password,
          options: { data: { name: name.trim(), phone: phone.trim() } },
        });
        if (err) { setError(authErrorMessage(err)); return; }
        if (!data.session) {
          showToast("အကောင့်ဖွင့်ပြီးပါပြီ — email ထဲက အတည်ပြု link ကို နှိပ်ပြီး ဝင်လိုက်ပါ");
          setMode("login");
          return;
        }
        showToast("အကောင့်ဖွင့်ပြီး ဝင်ပြီးပါပြီ");
      } else {
        const { error: err } = await sb.auth.signInWithPassword({
          email: email.trim(), password,
        });
        if (err) { setError(authErrorMessage(err)); return; }
        showToast("ဝင်ပြီးပါပြီ");
      }
      onDone();
    } catch {
      setError("အင်တာနက် ချိတ်ဆက်မှု စစ်ပေးပါ");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-column mx-auto flex min-h-dvh w-full max-w-[440px] flex-col px-4 pb-10 pt-[max(1.25rem,env(safe-area-inset-top))]">
      <div className="mb-5 text-center">
        <div className="mb-2 flex justify-center"><LogoMark size={52} /></div>
        <h1 className="text-[26px] font-black leading-tight tracking-[0.14em]"><span className="text-ink">BIG</span> <span className="text-primary">BIG</span></h1>
        <p className="mt-1.5 text-sm text-ink/60">မိုင်းဆတ် · အစားအစာ ပို့ဆောင်မှု</p>
      </div>

      <div className="card-premium space-y-3.5 rounded-[18px] p-4" data-testid="auth-card">
        <div className="grid grid-cols-2 gap-1 rounded-full bg-teal p-1 shadow-[0_14px_28px_-18px_rgba(7,46,44,0.8)]" role="tablist" aria-label="ဝင်ရန် ရွေးချယ်မှု">
          {([["login", "အကောင့်ဝင်ရန်"], ["signup", "အကောင့်ဖွင့်ရန်"]] as const).map(([value, label]) => (
            <button key={value} type="button" role="tab" aria-selected={mode === value}
              data-testid={`auth-tab-${value}`}
              onClick={() => { setMode(value); setError(""); }}
              className={`min-h-[46px] rounded-full px-3 text-sm font-extrabold transition active:scale-[0.98] ${mode === value ? "primary-grad text-primary-ink shadow-primary" : "text-white/60"}`}>
              {label}
            </button>
          ))}
        </div>

        {mode === "signup" && (
          <>
            <Field label="နာမည်">
              <input data-testid="auth-name" value={name} onChange={(e) => setName(e.target.value)}
                className={inputCls} placeholder="နာမည် ထည့်ပါ" autoComplete="name" />
            </Field>
            <Field label="ဖုန်းနံပါတ်">
              <input data-testid="auth-phone" value={phone} onChange={(e) => setPhone(e.target.value)}
                className={inputCls} placeholder="09xxxxxxxxx" inputMode="tel" autoComplete="tel" />
            </Field>
          </>
        )}
        <Field label="Email">
          <input data-testid="auth-email" value={email} onChange={(e) => setEmail(e.target.value)}
            className={inputCls} placeholder="name@example.com" type="email" autoComplete="email" />
        </Field>
        <Field label="Password">
          <input data-testid="auth-password" value={password} onChange={(e) => setPassword(e.target.value)}
            className={inputCls} placeholder="အနည်းဆုံး ၆ လုံး" type="password"
            autoComplete={mode === "signup" ? "new-password" : "current-password"}
            onKeyDown={(e) => { if (e.key === "Enter") void submit(); }} />
        </Field>

        {error && (
          <p role="alert" data-testid="auth-error"
            className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm font-bold text-danger ring-1 ring-danger/20">
            {error}
          </p>
        )}

        <PrimaryBtn testId="auth-submit" disabled={busy} onClick={() => void submit()}>
          {busy ? "ခဏစောင့်ပါ…" : mode === "signup" ? "အကောင့်ဖွင့်ရန်" : "ဝင်ရန်"}
        </PrimaryBtn>

        <p className="text-center text-[13px] leading-relaxed text-ink/55">
          အကောင့်အသစ်တိုင်း customer အဖြစ် စပါတယ်။ ဆိုင်ရှင် / rider
          အကောင့်ဖြစ်ဖို့ စီမံခန့်ခွဲသူက ပြောင်းပေးရပါတယ်။
        </p>
      </div>

      <button type="button" data-testid="auth-guest" onClick={onGuest}
        className="mx-auto mt-4 min-h-[48px] rounded-full px-5 text-sm font-extrabold text-teal ring-1 ring-primary/40 transition active:scale-[0.98]">
        ဧည့်သည်အဖြစ် ဆိုင်များ ကြည့်မယ်
      </button>
    </div>
  );
}

/**
 * Neon Auth login/register UI. Kept separate from the legacy Supabase screen
 * until App.tsx completes the verified Neon profile/data-flow cutover.
 */
export function NeonAuthScreen({ onDone, onOwnerDone, onGuest, showToast, allowGuest = true }: {
  onDone: () => void;
  onOwnerDone: () => void;
  onGuest: () => void;
  showToast: (message: string) => void;
  allowGuest?: boolean;
}) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [forgotPassword, setForgotPassword] = useState(false);
  const [resetEmailSent, setResetEmailSent] = useState(false);
  const [ownerRegistration, setOwnerRegistration] = useState(false);
  const [verificationPending, setVerificationPending] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const [pendingOwner, setPendingOwner] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError("");
    const normalizedEmail = email.trim().toLowerCase();
    if (!isValidEmailAddress(normalizedEmail)) {
      setError("Email ပုံစံ မှန်အောင် ထည့်ပေးပါ"); return;
    }
    if (ownerRegistration && normalizedEmail !== "sangfa727@gmail.com") {
      setError("သတ်မှတ်ထားသော App Owner Email ဖြင့်သာ ဆက်လက်နိုင်ပါတယ်"); return;
    }
    if (!ownerRegistration && password.length < 8) {
      setError("Password အနည်းဆုံး ၈ လုံး ထည့်ပါ"); return;
    }
    if ((mode === "signup" || ownerRegistration) && !name.trim()) {
      setError("နာမည် ထည့်ပေးပါ"); return;
    }

    setBusy(true);
    try {
      const { neonAuth } = await import("@/lib/neon-auth");
      if (!neonAuth) throw new Error("Neon Auth မသတ်မှတ်ရသေးပါ");
      if (ownerRegistration) {
        const { bootstrapNeonOwner } = await import("@/lib/api-client");
        const current = await neonAuth.adapter.getSession();
        if (current.error) throw current.error;
        if (current.data.session) {
          await bootstrapNeonOwner({ name: name.trim(), phone: phone.trim() });
          showToast("App Owner အာဏာကို အတည်ပြုပြီးပါပြီ");
          onOwnerDone();
          return;
        }
        if (password.length < 8) {
          setError("အကောင့်အသစ်အတွက် Password အနည်းဆုံး ၈ လုံး ထည့်ပါ"); return;
        }
        const result = await neonAuth.adapter.signUp({
          email: normalizedEmail,
          password,
          options: { data: { name: name.trim(), phone: phone.trim() } },
        });
        if (result.error) throw result.error;
        if (!result.data.session) {
          setVerificationEmail(normalizedEmail);
          setVerificationCode("");
          setPendingOwner(true);
          setVerificationPending(true);
          showToast("Email သို့ အတည်ပြုကုဒ် ပို့ထားပါတယ်။ ကုဒ်ထည့်ပြီး Owner Registration ကို ဆက်လုပ်ပါ။");
          return;
        }
        await bootstrapNeonOwner({ name: name.trim(), phone: phone.trim() });
        showToast("App Owner အာဏာကို အတည်ပြုပြီးပါပြီ");
        onOwnerDone();
        return;
      }

      const result = mode === "signup"
        ? await neonAuth.adapter.signUp({
            email: normalizedEmail,
            password,
            options: { data: { name: name.trim(), phone: phone.trim() } },
          })
        : await neonAuth.adapter.signInWithPassword({ email: normalizedEmail, password });

      if (result.error) throw result.error;
      if (mode === "signup" && !result.data.session) {
        setVerificationEmail(normalizedEmail);
        setVerificationCode("");
        setPendingOwner(false);
        setVerificationPending(true);
        showToast("Email သို့ အတည်ပြုကုဒ် ပို့ထားပါတယ်။ ကုဒ်ထည့်ပြီး Register ကို ပြီးစီးပါ။");
        return;
      }
      showToast(mode === "signup" ? "အကောင့်ဖွင့်ပြီး ဝင်ပြီးပါပြီ" : "ဝင်ပြီးပါပြီ");
      onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "အကောင့်ဝင်ရာတွင် အမှားဖြစ်နေပါတယ်");
    } finally {
      setBusy(false);
    }
  }

  async function verifySignupEmail() {
    setError("");
    const code = verificationCode.trim();
    if (!/^[0-9]{6}$/.test(code)) {
      setError("Email မှ အတည်ပြုကုဒ် ၆ လုံး ထည့်ပါ"); return;
    }
    setBusy(true);
    let stage: "otp" | "session" | "login" | "owner" = "otp";
    try {
      const { neonAuth: authClient, neonAuthEmailOtp } = await import("@/lib/neon-auth");
      if (!authClient) throw new Error("Neon Auth မသတ်မှတ်ရသေးပါ");
      const emailOtp = neonAuthEmailOtp?.adapter.emailOtp;
      if (!emailOtp) throw new Error("Email Verification service မရရှိပါ");
      const verified = await emailOtp.verifyEmail({ email: verificationEmail, otp: code });
      if (verified.error) throw verified.error;

      stage = "session";
      const current = await authClient.adapter.getSession();
      if (current.error) throw current.error;
      if (!current.data.session) {
        stage = "login";
        const login = await authClient.adapter.signInWithPassword({ email: verificationEmail, password });
        if (login.error) throw login.error;
        if (!login.data.session) throw new Error("Email အတည်ပြုပြီးပါပြီ။ Login ပြန်ဝင်ပြီး Owner Registration ကို ဆက်လုပ်ပါ။");
      }
      if (pendingOwner) {
        stage = "owner";
        const { bootstrapNeonOwner } = await import("@/lib/api-client");
        await bootstrapNeonOwner({ name: name.trim(), phone: phone.trim() });
        showToast("App Owner အာဏာကို အတည်ပြုပြီးပါပြီ");
        onOwnerDone();
      } else {
        showToast("Email အတည်ပြုပြီး အကောင့်ဖွင့်ပြီးပါပြီ");
        onDone();
      }
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : "မသိရှိရသော အမှား";
      if (detail.toLowerCase().includes("failed to fetch") || detail.toLowerCase().includes("network")) {
        const stageMessage = {
          otp: "OTP Verify API ကို မချိတ်ဆက်နိုင်ပါ",
          session: "Email အတည်ပြုပြီးပါပြီ၊ Session ကို ပြန်မရယူနိုင်ပါ",
          login: "Email အတည်ပြုပြီးပါပြီ၊ Login API ကို မချိတ်ဆက်နိုင်ပါ",
          owner: "Email အတည်ပြုပြီးပါပြီ၊ Owner Bootstrap API ကို မချိတ်ဆက်နိုင်ပါ",
        }[stage];
        setError(`${stageMessage}။ အင်တာနက်နှင့် App ချိတ်ဆက်မှုကို စစ်ဆေးပါ။`);
      } else {
        setError(detail);
      }
    } finally {
      setBusy(false);
    }
  }

  async function resendSignupOtp() {
    setError("");
    setBusy(true);
    try {
      const { neonAuthEmailOtp } = await import("@/lib/neon-auth");
      const emailOtp = neonAuthEmailOtp?.adapter.emailOtp;
      if (!emailOtp) throw new Error("Email Verification service မရရှိပါ");
      const result = await emailOtp.sendVerificationOtp({
        email: verificationEmail,
        type: "email-verification",
      });
      if (result.error) throw result.error;
      showToast("အတည်ပြုကုဒ်အသစ် ပို့ပြီးပါပြီ");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "ကုဒ်ပြန်ပို့ရာတွင် အမှားဖြစ်နေပါတယ်");
    } finally {
      setBusy(false);
    }
  }

  async function requestExistingSignupOtp() {
    setError("");
    const normalizedEmail = email.trim().toLowerCase();
    if (!isValidEmailAddress(normalizedEmail)) {
      setError("Email ပုံစံ မှန်အောင် ထည့်ပေးပါ"); return;
    }
    if (password.length < 8) {
      setError("အကောင့် Password ကို အရင်ထည့်ပါ"); return;
    }
    const isDesignatedOwner = normalizedEmail === "sangfa727@gmail.com";
    setVerificationEmail(normalizedEmail);
    setVerificationCode("");
    setPendingOwner(isDesignatedOwner);
    if (isDesignatedOwner) {
      setOwnerRegistration(true);
      setMode("signup");
    }
    setVerificationPending(true);
    setBusy(true);
    try {
      const { neonAuthEmailOtp } = await import("@/lib/neon-auth");
      const emailOtp = neonAuthEmailOtp?.adapter.emailOtp;
      if (!emailOtp) throw new Error("Email Verification service မရရှိပါ");
      const result = await emailOtp.sendVerificationOtp({
        email: normalizedEmail,
        type: "email-verification",
      });
      if (result.error) throw result.error;
      showToast("Email အတည်ပြုကုဒ် ပို့ပြီးပါပြီ");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "အတည်ပြုကုဒ် ပို့မရပါ");
    } finally {
      setBusy(false);
    }
  }

  async function requestReset() {
    setError("");
    const normalizedEmail = email.trim().toLowerCase();
    if (!isValidEmailAddress(normalizedEmail)) {
      setError("Email ပုံစံ မှန်အောင် ထည့်ပေးပါ"); return;
    }
    setBusy(true);
    try {
      const { requestNeonPasswordReset } = await import("@/lib/neon-auth");
      const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
      const redirectTo = process.env.NEXT_PUBLIC_PASSWORD_RESET_URL
        || new URL(`${basePath}/reset-password/`, window.location.origin).toString();
      await requestNeonPasswordReset(normalizedEmail, redirectTo);
      setResetEmailSent(true);
    } catch {
      // Keep the response generic so account existence is not disclosed.
      setResetEmailSent(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-column mx-auto flex min-h-dvh w-full max-w-[440px] flex-col px-4 pb-10 pt-[max(1.25rem,env(safe-area-inset-top))]">
      <div className="mb-5 text-center">
        <div className="mb-2 flex justify-center"><LogoMark size={52} /></div>
        <h1 className="text-[26px] font-black leading-tight tracking-[0.14em]"><span className="text-ink">BIG</span> <span className="text-primary">BIG</span></h1>
        <p className="mt-1.5 text-sm text-ink/60">မိုင်းဆတ် · အစားအစာ ပို့ဆောင်မှု</p>
      </div>
      <div className="card-premium space-y-3.5 rounded-[18px] p-4" data-testid="neon-auth-card">
        {forgotPassword ? (
          <>
            <h2 className="text-lg font-extrabold">Password ပြန်လည်သတ်မှတ်ရန်</h2>
            {resetEmailSent ? (
              <p role="status" className="rounded-xl bg-teal/10 px-3.5 py-3 text-sm leading-relaxed text-ink/80">
                အကောင့်ရှိပါက Password ပြန်သတ်မှတ်ရန် လမ်းညွှန်ချက်ကို Email သို့ ပို့ပေးပါမည်။ Inbox နှင့် Spam ကို စစ်ဆေးပါ။
              </p>
            ) : (
              <>
                <p className="text-sm leading-relaxed text-ink/65">သင့်အကောင့် Email ကို ထည့်ပါ။ Password အသစ်သတ်မှတ်ရန် Link ပို့ပေးပါမည်။</p>
                <Field label="Email">
                  <input data-testid="neon-reset-email" value={email} onChange={(e) => setEmail(e.target.value)}
                    className={inputCls} type="email" autoComplete="email" />
                </Field>
                {error && <p role="alert" className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm font-bold text-danger">{error}</p>}
                <PrimaryBtn testId="neon-reset-request" disabled={busy} onClick={() => void requestReset()}>
                  {busy ? "ခဏစောင့်ပါ…" : "Reset Link ပို့ရန်"}
                </PrimaryBtn>
              </>
            )}
            <button type="button" onClick={() => { setForgotPassword(false); setResetEmailSent(false); setError(""); }}
              className="min-h-[44px] w-full rounded-full text-sm font-bold text-teal">အကောင့်ဝင်ရန် ပြန်သွားမည်</button>
          </>
        ) : verificationPending ? (
          <>
            <h2 className="text-lg font-extrabold">Email အတည်ပြုရန်</h2>
            <p className="text-sm leading-relaxed text-ink/70">{verificationEmail} သို့ ပို့ထားသော ၆ လုံးပါ အတည်ပြုကုဒ်ကို ထည့်ပါ။</p>
            {pendingOwner && <>
              <Field label="နာမည်"><input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} autoComplete="name" /></Field>
              <Field label="ဖုန်းနံပါတ်"><input value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} inputMode="tel" autoComplete="tel" /></Field>
            </>}
            <Field label="Email အတည်ပြုကုဒ်">
              <input data-testid="neon-signup-otp" value={verificationCode}
                onChange={(e) => setVerificationCode(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))}
                className={inputCls} inputMode="numeric" autoComplete="one-time-code" maxLength={6} />
            </Field>
            {error && <p role="alert" className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm font-bold text-danger">{error}</p>}
            <PrimaryBtn testId="neon-verify-email" disabled={busy} onClick={() => void verifySignupEmail()}>
              {busy ? "ခဏစောင့်ပါ…" : "Email အတည်ပြုရန်"}
            </PrimaryBtn>
            <button type="button" disabled={busy} onClick={() => void resendSignupOtp()}
              className="min-h-[44px] w-full text-sm font-bold text-teal">ကုဒ်ပြန်ပို့ရန်</button>
            <button type="button" onClick={() => { setVerificationPending(false); setPendingOwner(false); setOwnerRegistration(false); setMode("login"); setError(""); }}
              className="min-h-[44px] w-full text-sm font-bold text-teal">အကောင့်ဝင်ရန် ပြန်သွားမည်</button>
          </>
        ) : ownerRegistration ? (
          <>
            <h2 className="text-lg font-extrabold">App Owner အကောင့်ဖွင့်ရန်</h2>
            <p className="rounded-xl bg-teal/10 px-3.5 py-3 text-sm leading-relaxed text-ink/75">
              ပထမဆုံး App Owner အဖြစ် သတ်မှတ်ထားသော sangfa727@gmail.com တစ်ခုတည်းသာ အတည်ပြုနိုင်ပါတယ်။ Email Verification မအောင်မြင်လျှင် Owner အာဏာ မရရှိပါ။
            </p>
            <Field label="နာမည်"><input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} autoComplete="name" /></Field>
            <Field label="ဖုန်းနံပါတ်"><input value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} inputMode="tel" autoComplete="tel" /></Field>
            <Field label="Owner Email"><input value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} type="email" autoComplete="email" /></Field>
            <Field label="Password (အကောင့်အသစ်ဖွင့်ရန်)"><input value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} type="password" autoComplete="new-password" /></Field>
            <PrimaryBtn testId="neon-owner-bootstrap" disabled={busy} onClick={() => void submit()}>
              {busy ? "ခဏစောင့်ပါ…" : "App Owner အဖြစ် အတည်ပြုရန်"}
            </PrimaryBtn>
            <button type="button" onClick={() => { setOwnerRegistration(false); setVerificationPending(false); setPendingOwner(false); setError(""); }}
              className="min-h-[44px] w-full text-sm font-bold text-teal">ပုံမှန် Login / Register သို့ ပြန်သွားရန်</button>
          </>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-1 rounded-full bg-teal p-1" role="tablist" aria-label="ဝင်ရန် ရွေးချယ်မှု">
              {([[ "login", "အကောင့်ဝင်ရန်" ], [ "signup", "အကောင့်ဖွင့်ရန်" ]] as const).map(([value, label]) => (
                <button key={value} type="button" role="tab" aria-selected={mode === value}
                  onClick={() => { setMode(value); setError(""); }}
                  className={`min-h-[46px] rounded-full px-3 text-sm font-extrabold ${mode === value ? "primary-grad text-primary-ink" : "text-white/60"}`}>
                  {label}
                </button>
              ))}
            </div>
            {mode === "signup" && <>
              <Field label="နာမည်"><input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} autoComplete="name" /></Field>
              <Field label="ဖုန်းနံပါတ်"><input value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} inputMode="tel" autoComplete="tel" /></Field>
            </>}
            <Field label="Email"><input value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} type="email" autoComplete="email" /></Field>
            <Field label="Password"><input value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} onKeyDown={(e) => { if (e.key === "Enter") void submit(); }} /></Field>
            {error && <p role="alert" className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm font-bold text-danger">{error}</p>}
            <PrimaryBtn testId="neon-auth-submit" disabled={busy} onClick={() => void submit()}>
              {busy ? "ခဏစောင့်ပါ…" : mode === "signup" ? "အကောင့်ဖွင့်ရန်" : "ဝင်ရန်"}
            </PrimaryBtn>
            {mode === "login" && <button type="button" data-testid="neon-forgot-password"
              onClick={() => { setForgotPassword(true); setError(""); setPassword(""); }}
              className="min-h-[44px] w-full text-sm font-bold text-teal">Password မေ့နေပါသလား?</button>}
            {mode === "login" && <button type="button" data-testid="neon-resend-verification"
              disabled={busy} onClick={() => void requestExistingSignupOtp()}
              className="min-h-[44px] w-full text-sm font-bold text-teal">Email အတည်ပြုကုဒ် ပြန်ပို့ရန်</button>}
            <p className="text-center text-[13px] leading-relaxed text-ink/55">အကောင့်အသစ်တိုင်း Customer အဖြစ် စတင်ပါမယ်။ ဆိုင်ရှင် / Rider အကောင့်များကို Admin ကသာ provision လုပ်ပေးရပါမယ်။</p>
            <button type="button" data-testid="neon-owner-register"
              onClick={() => { setOwnerRegistration(true); setVerificationPending(false); setPendingOwner(false); setEmail("sangfa727@gmail.com"); setMode("signup"); setError(""); }}
              className="min-h-[44px] w-full rounded-full text-sm font-extrabold text-teal ring-1 ring-primary/30">
              App Owner အကောင့်ဖွင့်ရန်
            </button>
          </>
        )}
      </div>
      {allowGuest && <button type="button" onClick={onGuest} className="mx-auto mt-4 min-h-[48px] rounded-full px-5 text-sm font-extrabold text-teal ring-1 ring-primary/40">ဧည့်သည်အဖြစ် ဆိုင်များ ကြည့်မယ်</button>}
    </div>
  );
}

const ROLE_LABEL: Record<Profile["role"], string> = {
  customer: "Customer",
  shop_owner: "ဆိုင်ရှင်",
  rider: "Rider",
  admin: "စီမံခန့်ခွဲသူ (Admin)",
};

/** Admin အပိုင်းထဲက ချိတ်ဆက်မှု အခြေအနေ card။ */
export function ConnectionCard({ connected, profile, onSignOut }: {
  connected: boolean;
  profile: Profile | null;
  onSignOut?: () => void;
}) {
  return (
    <section className="card-premium space-y-2 rounded-[18px] p-4" aria-label="Supabase ချိတ်ဆက်မှု"
      data-testid="connection-card">
      <h3 className="flex items-center gap-2 font-extrabold">
        <span className={`h-2.5 w-2.5 rounded-full ${connected ? "bg-success" : "bg-primary"}`} aria-hidden />
        {connected ? "Supabase ချိတ်ထားပြီ" : "နမူနာ (demo) mode"}
      </h3>
      {connected ? (
        <>
          <p className="text-sm leading-relaxed text-ink/65">
            Data က Supabase မှာ သိမ်းထားပြီး စက်အချင်းချင်း တကယ်
            update ဖြစ်နေပါတယ်။
            {profile && <> အခုဝင်ထားတာ: <b>{profile.name || "အမည် မထည့်ရသေး"}</b> · {ROLE_LABEL[profile.role]}</>}
          </p>
          {onSignOut && (
            <button type="button" data-testid="sign-out" onClick={onSignOut}
              className="min-h-[46px] rounded-full bg-teal-soft px-5 text-sm font-extrabold text-teal ring-1 ring-primary/30 transition active:scale-[0.98]">
              အကောင့်ထွက်ရန်
            </button>
          )}
        </>
      ) : (
        <p className="text-sm leading-relaxed text-ink/65">
          အခုအဆင့်မှာ data က ဒီစက်ထဲမှာပဲ ရှိပါတယ် — စက်အချင်းချင်း
          မချိတ်ရသေးပါ။ Supabase project ဖန်တီးပြီး
          <b> lib/supabase-config.ts </b>
          မှာ Project URL နဲ့ anon key ဖြည့်လိုက်ရင် တကယ် ချိတ်သွားပါမယ်။
          အဆင့်ဆင့်ကို <b>docs/SUPABASE_SETUP.md</b> မှာ ကြည့်ပါ။
        </p>
      )}
    </section>
  );
}
