"use client";
import React, { useState } from "react";
import type { Profile } from "@/lib/supabase";
import { neonAuth, loadNeonProfile, saveNeonProfile, requestPasswordResetOtp, resetPasswordWithOtp, neonAuthErrorMessage, type NeonAppProfile } from "@/lib/neon-auth";
import { isValidMyanmarPhone, normalizePhone } from "@/lib/order-logic";
import { googleOAuthCallbackUrl } from "@/lib/oauth-routes";
import { isPublicSignupRole } from "@/lib/app-shells";
import { Field, LogoMark, PrimaryBtn, inputCls } from "./ui";

export function AuthScreen({ appContext, onDone, onGuest, showToast }: {
  appContext: "customer" | "shop_owner" | "rider";
  onDone: (profile: NeonAppProfile) => void;
  onGuest: () => void;
  showToast: (m: string) => void;
}) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const role = appContext;
  const allowPublicSignup = isPublicSignupRole(role);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [accountCreated, setAccountCreated] = useState(false);
  const [authView, setAuthView] = useState<"login" | "forgot-password" | "reset-password">("login");
  const [resetOtp, setResetOtp] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");

  async function continueWithGoogle() {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      // GitHub Pages uses a project base path; callbackURL must return to the app origin/path.
      const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
      const callbackURL = googleOAuthCallbackUrl(window.location.origin, basePath, appContext);
      const { error: socialError } = await neonAuth.signIn.social({
        provider: "google",
        callbackURL,
      });
      if (socialError) throw socialError;
      // If the SDK completes through its popup flow, hydrate the server-owned profile here.
      // Full-page OAuth redirects reload the app and are hydrated by App's session effect.
      const profile = await loadNeonProfile(appContext);
      showToast("Google အကောင့်ဖြင့် ဝင်ပြီးပါပြီ");
      onDone(profile);
    } catch (err) {
      setError(neonAuthErrorMessage(err));
      setBusy(false);
    }
  }

  async function sendPasswordResetCode() {
    setError("");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Password ပြန်လည်သတ်မှတ်ရန် မှန်ကန်သော Email ထည့်ပေးပါ");
      return;
    }
    setBusy(true);
    try {
      await requestPasswordResetOtp(email.trim());
      setResetOtp("");
      setNewPassword("");
      setConfirmNewPassword("");
      setAuthView("reset-password");
      showToast("အကောင့်ရှိပါက Password ပြန်လည်သတ်မှတ်ရန် Code ကို Email သို့ ပို့ပေးပါမည်");
    } catch (err) {
      setError(neonAuthErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function completePasswordReset() {
    setError("");
    if (!/^\d{6}$/.test(resetOtp)) {
      setError("Email မှရရှိသော ဂဏန်း ၆ လုံး Code ကို ထည့်ပေးပါ");
      return;
    }
    if (newPassword.length < 8) {
      setError("Password အသစ် အနည်းဆုံး ၈ လုံး ထည့်ပေးပါ");
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError("Password အသစ်နှင့် အတည်ပြု Password မတူပါ");
      return;
    }
    setBusy(true);
    try {
      await resetPasswordWithOtp({ email: email.trim(), otp: resetOtp, password: newPassword });
      setPassword("");
      setResetOtp("");
      setNewPassword("");
      setConfirmNewPassword("");
      setAuthView("login");
      setMode("login");
      showToast("Password အသစ် ပြောင်းလဲပြီးပါပြီ — ပြန်လည် Login ဝင်ပါ");
    } catch (err) {
      setError(neonAuthErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    setError("");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Email ပုံစံ မှန်အောင် ထည့်ပေးပါ"); return;
    }
    if (password.length < 8) { setError("Password အနည်းဆုံး ၈ လုံး ထည့်ပေးပါ"); return; }
    if (mode === "signup" && !allowPublicSignup) {
      setMode("login");
      setError("ဤ App တွင် အကောင့်အသစ်ဖွင့်ခွင့် မရှိပါ။ Admin မှ စီစဉ်ပေးထားသော Account ဖြင့် Login ဝင်ပါ။");
      return;
    }
    if (mode === "signup" && (!name.trim() || !phone.trim())) {
      setError("နာမည်နဲ့ ဖုန်းနံပါတ် ဖြည့်ပေးပါ"); return;
    }
    if (mode === "signup" && !isValidMyanmarPhone(phone)) {
      setError("မြန်မာဖုန်းနံပါတ် မှန်အောင် ထည့်ပေးပါ (ဥပမာ 09123456789)"); return;
    }
    setBusy(true);
    let accountCreatedDuringAttempt = accountCreated;
    try {
      if (mode === "signup") {
        if (!accountCreated) {
          const { error: signUpError } = await neonAuth.signUp.email({
            email: email.trim(), password, name: name.trim(),
          });
          if (signUpError) throw signUpError;
          // Keep the authenticated account recoverable if a later API write fails.
          accountCreatedDuringAttempt = true;
          setAccountCreated(true);
        }
        // Customer self-registration is the only public signup flow.
        await loadNeonProfile(appContext); // Bootstrap the server-owned profile before updating contact details.
        await saveNeonProfile({ name: name.trim(), phone: normalizePhone(phone) });
        // Reload the server-owned profile after contact details are saved.
        const profile = await loadNeonProfile(appContext);
        showToast("Customer အကောင့်ဖွင့်ပြီးပါပြီ");
        setAccountCreated(false);
        onDone(profile);
      } else {
        const { error: signInError } = await neonAuth.signIn.email({
          email: email.trim(), password,
        });
        if (signInError) throw signInError;
        const profile = await loadNeonProfile(appContext);
        showToast("အကောင့်ဝင်ပြီးပါပြီ");
        onDone(profile);
      }
    } catch (err) {
      setError(mode === "signup" && (accountCreated || accountCreatedDuringAttempt)
        ? `${neonAuthErrorMessage(err)} · အကောင့်ဖွင့်ပြီးသားဖြစ်ပါသည်။ ပြန်ကြိုးစားရန် အောက်ပါခလုတ်ကို ထပ်နှိပ်ပါ။`
        : neonAuthErrorMessage(err));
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
        <p className="mt-1 text-xs font-bold text-primary">{appContext === "customer" ? "Customer App" : appContext === "shop_owner" ? "Shop Owner App" : "Rider App"}</p>
      </div>

      <div className="card-premium space-y-3.5 rounded-[18px] p-4" data-testid="auth-card">
        {authView === "login" && (allowPublicSignup ? <div className="grid grid-cols-2 gap-1 rounded-full bg-teal p-1 shadow-[0_14px_28px_-18px_rgba(7,46,44,0.8)]" role="tablist" aria-label="ဝင်ရန် ရွေးချယ်မှု">
          {([["login", "အကောင့်ဝင်ရန်"], ["signup", "အကောင့်ဖွင့်ရန်"]] as const).map(([value, label]) => (
            <button key={value} type="button" role="tab" aria-selected={mode === value}
              data-testid={`auth-tab-${value}`}
              onClick={() => { setMode(value); setError(""); }}
              className={`min-h-[46px] rounded-full px-3 text-sm font-extrabold transition active:scale-[0.98] ${mode === value ? "primary-grad text-primary-ink shadow-primary" : "text-white/60"}`}>
              {label}
            </button>
          ))}
        </div> : <div className="rounded-full bg-teal px-4 py-3 text-center text-sm font-extrabold text-white">အကောင့်ဝင်ရန်</div>)}

        {authView === "login" && <button type="button" data-testid="auth-google" onClick={() => void continueWithGoogle()}
          disabled={busy}
          className="flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-full bg-white px-4 text-sm font-extrabold text-slate-800 ring-1 ring-slate-300 transition hover:bg-slate-50 active:scale-[0.99] disabled:opacity-60">
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 48 48">
            <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z"/>
            <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.73 7.18l7.65 5.93c4.47-4.13 7.12-10.2 7.12-17.58Z"/>
            <path fill="#FBBC05" d="M10.53 28.59A14.4 14.4 0 0 1 9.75 24c0-1.59.27-3.13.76-4.59l-7.98-6.19A23.9 23.9 0 0 0 0 24c0 3.88.93 7.55 2.56 10.78l7.97-6.19Z"/>
            <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.9-5.87l-7.65-5.93c-2.12 1.42-4.84 2.27-8.25 2.27-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48Z"/>
          </svg>
          Google ဖြင့် ဆက်လက်ရန်
        </button>}
        {authView === "login" && <div className="flex items-center gap-3 py-0.5" aria-hidden="true">
          <span className="h-px flex-1 bg-ink/15" />
          <span className="text-xs font-semibold text-ink/45">သို့မဟုတ် Email ဖြင့်</span>
          <span className="h-px flex-1 bg-ink/15" />
        </div>}

        {authView === "login" && allowPublicSignup && mode === "signup" && (
          <>
            <Field label="နာမည်">
              <input data-testid="auth-name" value={name} disabled={accountCreated} onChange={(e) => setName(e.target.value)}
                className={inputCls} placeholder="နာမည် ထည့်ပါ" autoComplete="name" maxLength={120} />
            </Field>
            <Field label="ဖုန်းနံပါတ်">
              <input data-testid="auth-phone" value={phone} disabled={accountCreated} onChange={(e) => setPhone(e.target.value)}
                className={inputCls} placeholder="09xxxxxxxxx" inputMode="tel" autoComplete="tel" maxLength={32} />
            </Field>
          </>
        )}
        <Field label="Email">
          <input data-testid="auth-email" value={email} disabled={authView === "reset-password" || (mode === "signup" && accountCreated)} onChange={(e) => setEmail(e.target.value)}
            className={inputCls} placeholder="name@example.com" type="email" autoComplete="email" />
        </Field>
        {authView === "login" && <Field label="Password">
          <input data-testid="auth-password" value={password} disabled={mode === "signup" && accountCreated} onChange={(e) => setPassword(e.target.value)}
            className={inputCls} placeholder="အနည်းဆုံး ၈ လုံး" type="password"
            autoComplete={mode === "signup" ? "new-password" : "current-password"}
            onKeyDown={(e) => { if (e.key === "Enter") void submit(); }} />
        </Field>}
        {authView === "login" && mode === "login" && (
          <button type="button" data-testid="auth-forgot-password" onClick={() => { setError(""); setAuthView("forgot-password"); }}
            className="min-h-[40px] px-1 text-left text-sm font-bold text-teal underline underline-offset-2">
            Password မေ့နေပါသလား။
          </button>
        )}
        {authView === "forgot-password" && (
          <div className="space-y-3" data-testid="auth-forgot-password-panel">
            <p className="text-sm leading-relaxed text-ink/65">သင့်အကောင့် Email ကို ထည့်ပါ။ အကောင့်ရှိပါက Password ပြန်လည်သတ်မှတ်ရန် Code ပို့ပေးပါမည်။</p>
            <PrimaryBtn testId="auth-reset-send" disabled={busy} onClick={() => void sendPasswordResetCode()}>
              {busy ? "ခဏစောင့်ပါ…" : "Reset Code ပို့ရန်"}
            </PrimaryBtn>
            <button type="button" onClick={() => { setError(""); setAuthView("login"); }}
              className="min-h-[42px] w-full rounded-full px-4 text-sm font-bold text-teal">Login သို့ ပြန်သွားရန်</button>
          </div>
        )}
        {authView === "reset-password" && (
          <div className="space-y-3" data-testid="auth-reset-password-panel">
            <p className="text-sm leading-relaxed text-ink/65">Email ထဲသို့ ပို့ထားသော ဂဏန်း ၆ လုံး Code နှင့် Password အသစ်ကို ထည့်ပါ။</p>
            <p className="rounded-xl bg-teal-soft px-3 py-2 text-sm font-semibold text-teal">{email}</p>
            <Field label="Email မှရရှိသော Code">
              <input data-testid="auth-reset-otp" value={resetOtp} onChange={(e) => setResetOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                className={inputCls} placeholder="ဂဏန်း ၆ လုံး" inputMode="numeric" autoComplete="one-time-code" maxLength={6} />
            </Field>
            <Field label="Password အသစ်">
              <input data-testid="auth-reset-new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
                className={inputCls} placeholder="အနည်းဆုံး ၈ လုံး" type="password" autoComplete="new-password" maxLength={128} />
            </Field>
            <Field label="Password အသစ် ထပ်မံအတည်ပြုရန်">
              <input data-testid="auth-reset-confirm-password" value={confirmNewPassword} onChange={(e) => setConfirmNewPassword(e.target.value)}
                className={inputCls} placeholder="Password အသစ် ပြန်ထည့်ပါ" type="password" autoComplete="new-password" maxLength={128}
                onKeyDown={(e) => { if (e.key === "Enter") void completePasswordReset(); }} />
            </Field>
            <PrimaryBtn testId="auth-reset-submit" disabled={busy} onClick={() => void completePasswordReset()}>
              {busy ? "ခဏစောင့်ပါ…" : "Password အသစ် သိမ်းရန်"}
            </PrimaryBtn>
            <button type="button" data-testid="auth-reset-resend" disabled={busy} onClick={() => void sendPasswordResetCode()}
              className="min-h-[42px] w-full rounded-full px-4 text-sm font-bold text-teal disabled:opacity-50">Code အသစ် ပြန်ပို့ရန်</button>
            <button type="button" onClick={() => { setError(""); setAuthView("login"); }}
              className="min-h-[42px] w-full rounded-full px-4 text-sm font-bold text-ink/60">Login သို့ ပြန်သွားရန်</button>
          </div>
        )}
        {error && (
          <p role="alert" data-testid="auth-error"
            className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm font-bold text-danger ring-1 ring-danger/20">{error}</p>
        )}
        {authView === "login" && <PrimaryBtn testId="auth-submit" disabled={busy} onClick={() => void submit()}>
          {busy ? "ခဏစောင့်ပါ…" : mode === "signup" ? (accountCreated ? "ဆက်လက်လုပ်ဆောင်ရန်" : "အကောင့်ဖွင့်ရန်") : "ဝင်ရန်"}
        </PrimaryBtn>}
        {authView === "login" && allowPublicSignup && mode === "signup" && (
          <p className="text-center text-[13px] leading-relaxed text-ink/55">
            Customer Account ကိုသာ အများပြည်သူ ဖွင့်နိုင်ပါသည်။ Shop Owner / Rider / Admin Account များကို အတည်ပြုပြီး Admin ကသာ စီစဉ်ပေးပါသည်။
          </p>
        )}
      </div>
      {authView === "login" && allowPublicSignup && <button type="button" data-testid="auth-guest" onClick={onGuest}
        className="mx-auto mt-4 min-h-[48px] rounded-full px-5 text-sm font-extrabold text-teal ring-1 ring-primary/40 transition active:scale-[0.98]">
        ဧည့်သည်အဖြစ် ဆိုင်များ ကြည့်မယ်
      </button>}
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
    <section className="card-premium space-y-2 rounded-[18px] p-4" aria-label="Neon Auth အခြေအနေ"
      data-testid="connection-card">
      <h3 className="flex items-center gap-2 font-extrabold">
        <span className={`h-2.5 w-2.5 rounded-full ${connected ? "bg-success" : "bg-primary"}`} aria-hidden />
        {connected ? "Neon Auth ချိတ်ထားပြီ" : "နမူနာ (demo) mode"}
      </h3>
      {connected ? (
        <>
          <p className="text-sm leading-relaxed text-ink/65">
            Account authentication ကို Neon Managed Auth မှာ စီမံထားပါတယ်။ App business data migration ကို သီးခြားဆက်လုပ်နေပါတယ်။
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
          မချိတ်ရသေးပါ။ Neon project ကို
          <b> Neon Auth configuration </b>
          မှာ Auth URL ဖြည့်လိုက်ရင် တကယ် ချိတ်သွားပါမယ်။
          အဆင့်ဆင့်ကို <b>docs/NEON_BACKEND_API.md</b> မှာ ကြည့်ပါ။
        </p>
      )}
    </section>
  );
}
