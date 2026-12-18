"use client";
import React, { useEffect } from "react";
import { createPortal } from "react-dom";
import { iconForCategoryName } from "@/lib/shop-categories";

/** Turmeric cloche logo mark — နနွင်း over a serving dome, readable at small size. */
export function LogoMark({ size = 52 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label="ရွှေမိုင်းဆတ်" className="shrink-0 drop-shadow-[0_6px_14px_rgba(245,190,60,0.45)]">
      <defs>
        <linearGradient id="smh-primary" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fbe3a1" />
          <stop offset="45%" stopColor="#f5be3c" />
          <stop offset="78%" stopColor="#c97f0a" />
          <stop offset="100%" stopColor="#e3a81c" />
        </linearGradient>
        <linearGradient id="smh-plate" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#fff9ee" />
          <stop offset="100%" stopColor="#f0dfc0" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="17" fill="#0c4a48" stroke="rgba(245,190,60,0.55)" strokeWidth="1.5" />
      <g className="steam" stroke="#fbe3a1" strokeWidth="2.4" strokeLinecap="round" fill="none" opacity="0.95">
        <path d="M24 17c-2-2.4 2-3.6 0-6" />
        <path d="M32 16c-2-2.4 2-3.6 0-6" />
        <path d="M40 17c-2-2.4 2-3.6 0-6" />
      </g>
      <path d="M13 40c1.6-11 9.4-18 19-18s17.4 7 19 18H13z" fill="url(#smh-primary)" />
      <path d="M20 34c2.4-5.4 7-8.6 12-9" stroke="rgba(255,249,238,0.8)" strokeWidth="2.4" strokeLinecap="round" fill="none" />
      <rect x="9" y="43.5" width="46" height="4.6" rx="2.3" fill="url(#smh-plate)" />
      <rect x="24" y="51" width="16" height="3.4" rx="1.7" fill="url(#smh-primary)" />
    </svg>
  );
}

/** Gradient/pattern art class per food category (demo has no photos). */
export function artClass(category: string): string {
  if (category.includes("ရှမ်း") || category.includes("ခေါက်ဆွဲ") || category.includes("တိုဟူး")) return "art-shan";
  if (category.includes("အကင်")) return "art-grill";
  if (category.includes("လက်ဖက်") || category.includes("အချိုရည်")) return "art-tea";
  if (category.includes("အချိုပွဲ")) return "art-sweet";
  if (category.includes("မြန်မာ") || category.includes("ထမင်း") || category.includes("အသုပ်") || category.includes("မုန့်")) return "art-burmese";
  return "art-other";
}

export function Chip({ active, onClick, children, testId }: { active?: boolean; onClick: () => void; children: React.ReactNode; testId?: string }) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={!!active}
      onClick={onClick}
      className={`min-h-[44px] shrink-0 rounded-full px-3.5 text-[13px] font-semibold transition active:scale-[0.97] ${
        active
          ? "primary-grad text-primary-ink shadow-primary ring-1 ring-primary/60"
          : "glass-chip text-ink/80 active:bg-primary-soft"
      }`}
    >
      {children}
    </button>
  );
}

export function Toggle({ on, onChange, label, testId }: { on: boolean; onChange: (v: boolean) => void; label: string; testId?: string }) {
  return (
    <button
      type="button"
      role="switch"
      data-testid={testId}
      aria-checked={on}
      aria-label={label}
      onClick={(e) => { e.stopPropagation(); onChange(!on); }}
      className={`relative h-11 w-[64px] shrink-0 rounded-full shadow-inner transition ${on ? "primary-grad" : "bg-black/20"}`}
    >
      <span className={`absolute top-[6px] h-8 w-8 rounded-full bg-white shadow transition-all ${on ? "left-[30px]" : "left-[6px]"}`} />
    </button>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold tracking-wide text-ink/75">{label}</span>
      {children}
    </label>
  );
}

export const inputCls =
  "glass-input min-h-[50px] w-full rounded-2xl px-4 py-2.5 text-base text-ink outline-none transition placeholder:text-ink/40 focus:ring-2 focus:ring-primary-bright";

export function PrimaryBtn({ onClick, children, disabled, testId }: { onClick: () => void; children: React.ReactNode; disabled?: boolean; testId?: string }) {
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
      className="primary-grad min-h-[54px] w-full rounded-full px-5 text-[15px] font-extrabold text-primary-ink shadow-primary transition active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-none disabled:bg-black/20 disabled:text-white disabled:shadow-none"
    >
      {children}
    </button>
  );
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  // Portal to <body>: sheets render inside animated (.rise) containers,
  // whose stacking context trapped the sheet UNDER the fixed bottom nav
  // (nav floated over form fields). Portalling + z-[80] puts every
  // sheet above nav/cart bar/header; toast stays above at z-[90].
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-ink/40 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose} role="dialog" aria-modal="true" aria-label={title} data-testid="sheet-backdrop">
      <div
        data-testid="sheet"
        className="sheet-up glass-sheet max-h-[92dvh] w-full max-w-[440px] overflow-y-auto overscroll-contain rounded-t-[28px] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:rounded-[28px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1.5 w-12 rounded-full bg-primary/40 sm:hidden" aria-hidden />
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-[15px] font-extrabold tracking-tight">{title}</h2>
          <button type="button" onClick={onClose} aria-label="ပိတ်ရန်" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-teal text-xl text-primary-pale shadow active:scale-95">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  title, body, confirmLabel, onConfirm, onCancel,
}: { title: string; body: string; confirmLabel: string; onConfirm: () => void; onCancel: () => void }) {
  return (
    <Sheet title={title} onClose={onCancel}>
      <p className="mb-5 leading-relaxed text-ink/80">{body}</p>
      <div className="grid grid-cols-2 gap-3">
        <button type="button" onClick={onCancel} className="glass-chip min-h-[50px] rounded-full font-bold active:scale-[0.98]">
          မလုပ်တော့ပါ
        </button>
        <button type="button" data-testid="confirm-yes" onClick={onConfirm} className="primary-grad min-h-[50px] rounded-full font-extrabold text-primary-ink shadow-primary active:scale-[0.98]">
          {confirmLabel}
        </button>
      </div>
    </Sheet>
  );
}

export function Stepper({ qty, onChange, small }: { qty: number; onChange: (q: number) => void; small?: boolean }) {
  const btn = `${small ? "h-11 w-11" : "h-12 w-12"} flex items-center justify-center rounded-full bg-teal text-xl font-bold text-primary-pale shadow active:scale-95`;
  return (
    <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
      <button type="button" aria-label="လျှော့ရန်" className={btn} onClick={() => onChange(qty - 1)}>−</button>
      <span className="min-w-7 text-center text-base font-extrabold" aria-live="polite">{qty}</span>
      <button type="button" aria-label="တိုးရန်" className={btn} onClick={() => onChange(qty + 1)}>+</button>
    </div>
  );
}

export function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="rise card-premium rounded-[18px] px-5 py-6 text-center">
      <div className="mx-auto mb-2 flex justify-center"><LogoMark size={40} /></div>
      <p className="font-extrabold">{title}</p>
      <p className="mt-1 text-sm leading-relaxed text-ink/60">{body}</p>
    </div>
  );
}


/** Rich filled food illustrations for shop categories — full-colour
 *  artwork on a soft tinted circle (customer row), never thin scribble
 *  line icons. `icon` is an admin-chosen key; without one we guess
 *  from the category name so legacy shops still look right. */
export function CategoryIcon({ category, icon, photoDataUrl, size = 34 }: {
  category?: string; icon?: string; photoDataUrl?: string; size?: number;
}) {
  if (photoDataUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={photoDataUrl} alt="" aria-hidden width={size} height={size}
        className="rounded-full object-cover shadow-inner ring-1 ring-black/10"
        style={{ width: size, height: size }} />
    );
  }
  const key = icon ?? iconForCategoryName(category ?? "");
  const common = { width: size, height: size, viewBox: "0 0 48 48", "aria-hidden": true } as const;
  switch (key) {
    case "plate":
      return (
        <svg {...common}>
          <circle cx="24" cy="24" r="13" fill="#fff9ee" />
          <circle cx="24" cy="24" r="13" fill="none" stroke="#d98e1a" strokeWidth="2.4" />
          <circle cx="24" cy="24" r="8.6" fill="#fbf0d3" />
          <path d="M6.5 12v7.2c0 1.5 1 2.4 2.3 2.6V36a2 2 0 0 0 4 0V12h-2.3v6.4H9.2V12Z" fill="#0c4a48" />
          <path d="M38.6 12c2.4 2.8 3.4 6.6 3 10.6-.2 2-1.4 3-3 3.2V36a2 2 0 0 1-4 0V12Z" fill="#0c4a48" />
        </svg>
      );
    case "rice":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="40" rx="13" ry="2.6" fill="rgba(120,84,20,0.18)" />
          <path d="M10 25h28c-.8 8.6-6.4 14-14 14S10.8 33.6 10 25Z" fill="#5b93ad" />
          <path d="M10 25h28c-.2 2.2-.7 4.2-1.6 6H11.6c-.9-1.8-1.4-3.8-1.6-6Z" fill="#7fb3c8" />
          <path d="M13 25c.6-6.8 5.4-11 11-11s10.4 4.2 11 11Z" fill="#fffdf6" />
          <circle cx="19" cy="19" r="1.5" fill="#f3e2b8" /><circle cx="25" cy="16.6" r="1.5" fill="#f3e2b8" />
          <circle cx="29.5" cy="20.5" r="1.5" fill="#f3e2b8" /><circle cx="22.5" cy="21.5" r="1.3" fill="#ecd9ac" />
          <rect x="17" y="38.6" width="14" height="2.8" rx="1.4" fill="#40708c" />
        </svg>
      );
    case "noodle":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="41" rx="13" ry="2.6" fill="rgba(15,94,92,0.20)" />
          <path d="M30 5l8.5 13M35.5 4.5L42 15" stroke="#8a5a2b" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M8 24h32c-.9 9.4-7.2 15.4-16 15.4S8.9 33.4 8 24Z" fill="#0f5e5c" />
          <path d="M8 24h32c-.2 2.4-.8 4.6-1.8 6.6H9.8C8.8 28.6 8.2 26.4 8 24Z" fill="#17807a" />
          <ellipse cx="24" cy="24" rx="16" ry="3.4" fill="#e8873a" />
          <path d="M13 23.4c2.6-2.4 5.4 1.8 8 0s5.4 1.8 8 0 4.4 1.4 6 .4" fill="none" stroke="#fbe3a1" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="17" cy="22.4" r="3.4" fill="#fffdf6" /><circle cx="17" cy="22.4" r="1.7" fill="#f5be3c" />
          <circle cx="31" cy="22" r="2.2" fill="#2e8b57" /><circle cx="27.5" cy="20.6" r="1.7" fill="#57a773" />
          <rect x="17" y="39" width="14" height="2.8" rx="1.4" fill="#0c4a48" />
        </svg>
      );
    case "grill":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="42" rx="12" ry="2.4" fill="rgba(138,74,8,0.20)" />
          <path d="M9 39L39 9" stroke="#8a5a2b" strokeWidth="2.8" strokeLinecap="round" />
          <g transform="rotate(45 17 31)"><rect x="11" y="25.5" width="12" height="11" rx="4" fill="#b85c1e" /><rect x="11" y="25.5" width="12" height="4.6" rx="2.3" fill="#d97b2f" /></g>
          <g transform="rotate(45 24.5 23.5)"><rect x="18.5" y="18" width="12" height="11" rx="4" fill="#8a4a08" /><rect x="18.5" y="18" width="12" height="4.6" rx="2.3" fill="#c46a10" /></g>
          <g transform="rotate(45 32 16)"><rect x="26" y="10.5" width="12" height="11" rx="4" fill="#c46a10" /><rect x="26" y="10.5" width="12" height="4.6" rx="2.3" fill="#eda92e" /></g>
          <circle cx="20.5" cy="27.5" r="2.6" fill="#2e8b57" /><circle cx="28" cy="20" r="2.6" fill="#c0392b" />
        </svg>
      );
    case "tea":
      return (
        <svg {...common}>
          <ellipse cx="23" cy="41.5" rx="14" ry="2.8" fill="rgba(61,107,30,0.20)" />
          <path d="M18 13c-1.8-2.2 1.8-3.4 0-5.6M26 13c-1.8-2.2 1.8-3.4 0-5.6" fill="none" stroke="#57a773" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M10 19h24v7.5c0 6.4-4.6 10.5-12 10.5S10 32.9 10 26.5Z" fill="#fffdf6" />
          <path d="M10 19h24v4.4H10Z" fill="#d98e1a" />
          <path d="M34 21.5h2.6a5 5 0 0 1 0 10H34" fill="none" stroke="#0f5e5c" strokeWidth="3" />
          <path d="M10 30.5c3.4 4.4 7.6 6.5 12 6.5s8.6-2.1 12-6.5c-.8 4-5.4 6.5-12 6.5s-11.2-2.5-12-6.5Z" fill="#cdeadd" />
          <ellipse cx="22" cy="40.4" rx="13" ry="2.6" fill="#0f5e5c" opacity="0.85" />
        </svg>
      );
    case "dessert":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="41" rx="13" ry="2.6" fill="rgba(156,43,62,0.18)" />
          <path d="M11 38h26l-3.2-15H14.2Z" fill="#f3b8c6" />
          <path d="M12.6 31.5h22.8l-1-4.6H13.6Z" fill="#fff3f6" />
          <path d="M14.2 23h19.6c.4-3.8-3.4-6-9.8-6s-10.2 2.2-9.8 6Z" fill="#fffdf6" />
          <circle cx="24" cy="14.5" r="4" fill="#c0392b" />
          <circle cx="22.6" cy="13.2" r="1.3" fill="#f2a49b" />
          <path d="M24 10.8c.6-2 2.2-3.2 4.2-3.6" fill="none" stroke="#2e8b57" strokeWidth="2.2" strokeLinecap="round" />
          <rect x="9" y="38" width="30" height="3" rx="1.5" fill="#d98e1a" />
        </svg>
      );
    case "drink":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="42" rx="11" ry="2.4" fill="rgba(29,90,134,0.20)" />
          <path d="M29 6l-4.5 12" stroke="#0f5e5c" strokeWidth="3.4" strokeLinecap="round" />
          <path d="M14 15h20l-2.2 24a3 3 0 0 1-3 2.7h-9.6a3 3 0 0 1-3-2.7Z" fill="#cfe8f5" />
          <path d="M15.3 22h17.4l-1.5 17a3 3 0 0 1-3 2.7h-8.4a3 3 0 0 1-3-2.7Z" fill="#f0a832" />
          <circle cx="21" cy="30" r="2" fill="#fbe3a1" /><circle cx="27" cy="35" r="1.6" fill="#fbe3a1" />
          <circle cx="25" cy="26.5" r="1.3" fill="#fff3d6" />
          <path d="M14 15h20l-.4 4.4H14.4Z" fill="#fffdf6" opacity="0.75" />
        </svg>
      );
    case "coffee":
      return (
        <svg {...common}>
          <ellipse cx="23" cy="41.5" rx="14" ry="2.8" fill="rgba(90,52,20,0.20)" />
          <path d="M17 12c-1.8-2.2 1.8-3.4 0-5.6M25 12c-1.8-2.2 1.8-3.4 0-5.6" fill="none" stroke="#b07a45" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M9 18h25v8c0 6.6-4.8 11-12.5 11S9 32.6 9 26Z" fill="#fffdf6" />
          <path d="M9 18h25v5H9Z" fill="#6f421f" />
          <ellipse cx="21.5" cy="20.5" rx="8" ry="2" fill="#a9713d" />
          <path d="M34 20.5h2.4a5.2 5.2 0 0 1 0 10.4H34" fill="none" stroke="#6f421f" strokeWidth="3" />
          <ellipse cx="21.5" cy="40.2" rx="13" ry="2.6" fill="#d9b98c" />
        </svg>
      );
    case "pizza":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="42" rx="13" ry="2.5" fill="rgba(163,77,12,0.20)" />
          <path d="M8 13c10-4.4 22-4.4 32 0L24 42Z" fill="#f5c04e" />
          <path d="M8 13c10-4.4 22-4.4 32 0l-2.2 5.2c-8.8-3.6-18.8-3.6-27.6 0Z" fill="#c46a10" />
          <circle cx="19" cy="20" r="3.6" fill="#c0392b" /><circle cx="29" cy="24" r="3.4" fill="#c0392b" />
          <circle cx="23.5" cy="31" r="3" fill="#c0392b" />
          <circle cx="27" cy="17.5" r="2" fill="#2e8b57" /><circle cx="17" cy="27" r="2" fill="#2e8b57" />
          <path d="M15 17c3 2 5 5 6 9M33 17c-2.6 2.4-4.4 5.6-5.4 9.4" fill="none" stroke="#fbe3a1" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );
    case "burger":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="41.5" rx="14" ry="2.7" fill="rgba(138,74,8,0.20)" />
          <path d="M9 21c1.2-7.4 7.2-12 15-12s13.8 4.6 15 12Z" fill="#eda92e" />
          <circle cx="18" cy="15" r="1.4" fill="#fff3d6" /><circle cx="25" cy="12.8" r="1.4" fill="#fff3d6" /><circle cx="31" cy="16" r="1.4" fill="#fff3d6" />
          <path d="M8 23c3-2.6 5.4 1.8 8.4 0s5.4 1.8 8.4 0 5.4 1.8 8.4 0 4 1.2 6.8-.4l-1.6 5H10Z" fill="#57a773" />
          <rect x="9" y="27.5" width="30" height="5" rx="2.5" fill="#8a4a08" />
          <path d="M10 32.5h28l-3.4 4.6H18l-2.4 3.2-2.8-3.2H13Z" fill="#f5be3c" />
          <path d="M10 37h28c-.8 2.8-3.4 4.4-7 4.4H17c-3.6 0-6.2-1.6-7-4.4Z" fill="#d98e1a" />
        </svg>
      );
    case "sushi":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="41.5" rx="14" ry="2.7" fill="rgba(12,74,72,0.20)" />
          <rect x="7" y="34" width="34" height="5" rx="2.5" fill="#0c4a48" />
          <g>
            <rect x="10" y="20" width="13" height="14" rx="4" fill="#173f3d" />
            <rect x="12.4" y="22.4" width="8.2" height="9.2" rx="3" fill="#fffdf6" />
            <circle cx="16.5" cy="27" r="3" fill="#f08a4b" /><circle cx="16.5" cy="27" r="1.4" fill="#c0392b" />
          </g>
          <g>
            <rect x="25" y="20" width="13" height="14" rx="4" fill="#173f3d" />
            <rect x="27.4" y="22.4" width="8.2" height="9.2" rx="3" fill="#fffdf6" />
            <circle cx="31.5" cy="27" r="3" fill="#57a773" /><circle cx="31.5" cy="27" r="1.4" fill="#f5be3c" />
          </g>
          <path d="M15 17c2.4-3.4 6-5 10-4.6-1 3.6-3.4 6-7 7.2Z" fill="#f6a15c" />
          <path d="M27 15.4c3.4-2.4 7.2-2.8 10.6-1.2-1.8 3.2-4.8 5-8.6 5.4Z" fill="#e8873a" />
        </svg>
      );
    case "salad":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="41.5" rx="13" ry="2.6" fill="rgba(61,107,30,0.20)" />
          <path d="M14 22c-4.8-1.4-7-6-5.4-11 5 .4 8.4 3.8 9.4 8.8Z" fill="#57a773" />
          <path d="M24 20c-2-5.4.8-10.6 6-13 1.8 5.2-.4 10.4-4.8 13Z" fill="#2e8b57" />
          <path d="M33 22c1.2-4.8 5.2-7.6 10-7.6-.2 5-3.2 8.8-8 10Z" fill="#7fbf6a" />
          <path d="M8 24h32c-.9 9.2-7.2 15-16 15S8.9 33.2 8 24Z" fill="#0f5e5c" />
          <ellipse cx="24" cy="24" rx="16" ry="3.4" fill="#d9ecc8" />
          <circle cx="17" cy="23.4" r="3" fill="#c0392b" /><circle cx="27" cy="22.8" r="3.2" fill="#f08a4b" />
          <circle cx="32.5" cy="24.2" r="2.2" fill="#f5be3c" /><circle cx="22" cy="25" r="2" fill="#fffdf6" />
          <rect x="17" y="38.8" width="14" height="2.8" rx="1.4" fill="#0c4a48" />
        </svg>
      );
    case "bakery":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="41.5" rx="14" ry="2.7" fill="rgba(163,77,12,0.20)" />
          <path d="M10 35c-3.8-7.8 1.8-17.4 11-20.4 8-2.6 16.6 1.4 19 9.4 1.8 6-1.4 11-7.4 11Z" fill="#e8a34c" />
          <path d="M14 31c-1.6-6.4 2.8-12.8 9.6-14.6 6-1.6 12 1.6 13.8 7.4" fill="none" stroke="#fbe3a1" strokeWidth="3" strokeLinecap="round" />
          <path d="M19 35.4c-.6-6.8 3.4-13 9.6-15.4M28 35.4c.8-6.2 4.6-11 10-13" fill="none" stroke="#c46a10" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="18" cy="24" r="1.5" fill="#fff3d6" /><circle cx="27" cy="20" r="1.5" fill="#fff3d6" /><circle cx="33" cy="27" r="1.5" fill="#fff3d6" />
        </svg>
      );
    case "fruit":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="42" rx="13" ry="2.5" fill="rgba(156,43,62,0.18)" />
          <path d="M24 15c1-4.4 4.2-7.2 9-8-.4 4.8-3.2 8-8 9Z" fill="#2e8b57" />
          <path d="M24 16c.2-3 1.2-5.4 3-7.4" fill="none" stroke="#8a5a2b" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M24 17c-2.8-3-8.4-3.4-12 .2-4.4 4.4-3.4 12.4 1.4 18.2 3.2 3.8 7.4 5.4 10.6 3.4 3.2 2 7.4.4 10.6-3.4 4.8-5.8 5.8-13.8 1.4-18.2-3.6-3.6-9.2-3.2-12-.2Z" fill="#d94f5c" />
          <ellipse cx="17" cy="25" rx="3.2" ry="5" fill="#f2a49b" opacity="0.75" transform="rotate(-18 17 25)" />
        </svg>
      );
    case "seafood":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="41.5" rx="14" ry="2.7" fill="rgba(29,90,134,0.20)" />
          <path d="M7 27c5.8-7.4 13.4-11 21.6-10.2 5 .5 9.4 3 12.4 7-3 4.4-7.4 7.2-12.6 7.8C20.2 32.4 12.8 31.4 7 27Z" fill="#5b93ad" />
          <path d="M8 27l-3.4-7.6c4.8.8 8.6 3.4 10.8 7.6-2.2 4.2-6 6.8-10.8 7.6Z" fill="#40708c" />
          <path d="M20 19.4c3.4 3.4 5 8.4 4.6 13.8M28 18.8c3 3.8 4.2 8.8 3.6 14" fill="none" stroke="#cfe8f5" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="35" cy="23.6" r="2" fill="#173f3d" />
          <path d="M14 36c4.4 2.2 9.8 2.2 15 0M12 39.4c6.4 2.8 14.8 2.8 22 0" fill="none" stroke="#17807a" strokeWidth="2.8" strokeLinecap="round" />
        </svg>
      );
    case "chicken":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="42" rx="13" ry="2.5" fill="rgba(163,77,12,0.20)" />
          <path d="M31 8c6.8 2.2 10.6 8.8 9.4 16.2C39.2 32 32.8 37.4 25 37.4c-8.4 0-14.6-5.8-15-13.4C9.6 15.8 15.4 9.4 23 8.8c2.8-.2 5.6-.2 8-.8Z" fill="#d97b2f" />
          <circle cx="20" cy="19" r="4.4" fill="#eda92e" /><circle cx="30" cy="16" r="3.6" fill="#f5be3c" />
          <circle cx="28" cy="27" r="4.8" fill="#c46a10" /><circle cx="17" cy="29" r="3.4" fill="#b85c1e" />
          <path d="M15 36l-4.6 4.8M10.4 40.8a3.2 3.2 0 1 1 4.4 4.4 3.2 3.2 0 0 1-4.4-4.4Z" fill="#fffdf6" stroke="#e3d3ae" strokeWidth="1.6" />
        </svg>
      );
    case "soup":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="41.5" rx="13" ry="2.6" fill="rgba(163,77,12,0.20)" />
          <path d="M17 13c-1.8-2.2 1.8-3.4 0-5.6M25 13c-1.8-2.2 1.8-3.4 0-5.6M33 13c-1.8-2.2 1.8-3.4 0-5.6" fill="none" stroke="#e8873a" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M8 23h32c-.9 9.2-7.2 15-16 15S8.9 32.2 8 23Z" fill="#c46a10" />
          <ellipse cx="24" cy="23" rx="16" ry="3.6" fill="#f0a832" />
          <circle cx="17" cy="22.6" r="2.6" fill="#2e8b57" /><circle cx="27" cy="22" r="3" fill="#c0392b" />
          <circle cx="32" cy="23.4" r="2" fill="#fbe3a1" />
          <path d="M34 14l7-6" stroke="#8a5a2b" strokeWidth="3" strokeLinecap="round" />
          <ellipse cx="33" cy="16" rx="4" ry="2.6" fill="#d9b98c" transform="rotate(-38 33 16)" />
          <rect x="17" y="38" width="14" height="2.8" rx="1.4" fill="#8a4a08" />
        </svg>
      );
    case "curry":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="41.5" rx="14" ry="2.7" fill="rgba(156,43,62,0.18)" />
          <path d="M7 25h34c-.8 8.8-6.8 14.6-17 14.6S7.8 33.8 7 25Z" fill="#9c2b3e" />
          <ellipse cx="24" cy="25" rx="17" ry="3.8" fill="#e8873a" />
          <path d="M13 24.4c3.4-2.6 7 1.6 10.6 0s7 1.6 10.4 0" fill="none" stroke="#fbe3a1" strokeWidth="2.8" strokeLinecap="round" />
          <circle cx="18" cy="23.4" r="3" fill="#c0392b" /><circle cx="29" cy="23" r="2.6" fill="#2e8b57" />
          <path d="M20 17c-1.6-2 1.6-3.2 0-5.2M28 17c-1.6-2 1.6-3.2 0-5.2" fill="none" stroke="#e8873a" strokeWidth="2.5" strokeLinecap="round" />
          <rect x="16" y="39.4" width="16" height="2.8" rx="1.4" fill="#6e1f2d" />
        </svg>
      );
    case "sandwich":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="41.5" rx="14" ry="2.7" fill="rgba(138,74,8,0.20)" />
          <path d="M8 17c10.6-4.8 21.4-4.8 32 0l-3 6H11Z" fill="#f0c46c" />
          <path d="M9 24c3.4-2.8 6 1.8 9.4 0s6 1.8 9.4 0 6 1.8 9.4 0l-1.8 5H11Z" fill="#57a773" />
          <rect x="10" y="28.6" width="28" height="4.6" rx="2.3" fill="#c0392b" />
          <path d="M10 33.4h28l-4 4.8H20l-2.6 3-2.8-3H13Z" fill="#f5be3c" />
          <path d="M11 38.4h26c-.8 2.2-3 3.4-6.2 3.4H17.2c-3.2 0-5.4-1.2-6.2-3.4Z" fill="#d98e1a" />
        </svg>
      );
    case "icecream":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="43" rx="11" ry="2.3" fill="rgba(156,43,62,0.18)" />
          <path d="M15 23h18l-7.4 19a2 2 0 0 1-3.2 0Z" fill="#d9a05b" />
          <path d="M17.5 27l9 8M30.5 27l-9 8M19.6 34l6.8 5M28.4 34l-6.8 5" stroke="#b07a45" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="17" cy="19" r="7" fill="#f3b8c6" /><circle cx="31" cy="19" r="7" fill="#fff3f6" />
          <circle cx="24" cy="13.5" r="7.5" fill="#f8d7dc" />
          <circle cx="24" cy="7.5" r="3.2" fill="#c0392b" />
          <circle cx="20" cy="15" r="1.5" fill="#fffdf6" /><circle cx="29" cy="17" r="1.4" fill="#f2a49b" />
        </svg>
      );
    case "hotpot":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="42.5" rx="14" ry="2.6" fill="rgba(156,43,62,0.20)" />
          <path d="M16 12c-1.8-2.2 1.8-3.4 0-5.6M24 12c-1.8-2.2 1.8-3.4 0-5.6M32 12c-1.8-2.2 1.8-3.4 0-5.6" fill="none" stroke="#e8873a" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M7 22h34l-2.4 12.4A6 6 0 0 1 32.8 39H15.2a6 6 0 0 1-5.8-4.6Z" fill="#173f3d" />
          <ellipse cx="24" cy="22" rx="17" ry="4" fill="#c0392b" />
          <path d="M24 18.2v7.6" stroke="#fbe3a1" strokeWidth="3" />
          <circle cx="16" cy="21.6" r="2.8" fill="#f08a4b" /><circle cx="32" cy="21.6" r="2.8" fill="#57a773" />
          <circle cx="20" cy="23.4" r="1.8" fill="#fbe3a1" /><circle cx="29" cy="23.4" r="1.8" fill="#fffdf6" />
          <path d="M14 40h20" stroke="#e8873a" strokeWidth="3.4" strokeLinecap="round" />
        </svg>
      );
    case "egg":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="41.5" rx="14" ry="2.7" fill="rgba(217,142,26,0.20)" />
          <circle cx="24" cy="25" r="14" fill="#fff9ee" />
          <circle cx="24" cy="25" r="14" fill="none" stroke="#d98e1a" strokeWidth="2.4" />
          <path d="M15 23c-2.4-4.8 2-9.6 7.4-9.8 4.8-.2 8.8 3 9.8 7.6.8 4-1.8 7.8-5.8 8.8-4.6 1.2-9.4-1.6-11.4-6.6Z" fill="#fffdf6" />
          <circle cx="24" cy="22.5" r="5.6" fill="#f5a623" />
          <circle cx="22" cy="20.5" r="1.8" fill="#fbe3a1" />
          <path d="M13 33c3.4 2.2 7.2 3.2 11 3.2s7.6-1 11-3.2" fill="none" stroke="#57a773" strokeWidth="3" strokeLinecap="round" />
        </svg>
      );
    case "juice":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="42.5" rx="11" ry="2.4" fill="rgba(232,135,58,0.22)" />
          <path d="M30 5l-5 13" stroke="#c0392b" strokeWidth="3.4" strokeLinecap="round" />
          <path d="M14 15h20l-2.2 24a3 3 0 0 1-3 2.7h-9.6a3 3 0 0 1-3-2.7Z" fill="#ffe9c9" />
          <path d="M15.3 22h17.4l-1.5 17a3 3 0 0 1-3 2.7h-8.4a3 3 0 0 1-3-2.7Z" fill="#f08a2e" />
          <circle cx="35" cy="17" r="6" fill="#f5a623" />
          <circle cx="35" cy="17" r="4.2" fill="#fbe3a1" />
          <path d="M35 12.8v8.4M30.8 17h8.4M32 14l6 6M38 14l-6 6" stroke="#e8873a" strokeWidth="1.6" />
          <circle cx="21" cy="31" r="2" fill="#fbe3a1" /><circle cx="27" cy="36" r="1.6" fill="#fbe3a1" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <ellipse cx="24" cy="41" rx="13" ry="2.6" fill="rgba(110,90,51,0.20)" />
          <path d="M17 14c-1.8-2.2 1.8-3.4 0-5.6M25 14c-1.8-2.2 1.8-3.4 0-5.6M33 14c-1.8-2.2 1.8-3.4 0-5.6" fill="none" stroke="#d98e1a" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M8 23h32c-.9 9.4-7.2 15.4-16 15.4S8.9 32.4 8 23Z" fill="#0f5e5c" />
          <ellipse cx="24" cy="23" rx="16" ry="3.4" fill="#f0b429" />
          <circle cx="18" cy="22.4" r="2.4" fill="#2e8b57" /><circle cx="27" cy="21.8" r="2.8" fill="#c0392b" />
          <circle cx="32" cy="23" r="1.8" fill="#fbe3a1" />
          <rect x="17" y="38.4" width="14" height="2.8" rx="1.4" fill="#0c4a48" />
        </svg>
      );
  }
}

/** Branded splash shown while the app opens — current turmeric +
 *  liquid-glass design (the old brown loading page is gone). It is
 *  only a first-paint state: state loads from on-device storage, so
 *  this fades straight into the app without artificial delay. */
export function SplashScreen() {
  return (
    <main className="app-column splash-in mx-auto flex min-h-dvh w-full max-w-[440px] flex-col items-center justify-center px-6" data-testid="splash">
      <div className="glass-chip flex h-28 w-28 items-center justify-center rounded-[32px]" aria-hidden>
        <LogoMark size={84} />
      </div>
      <p className="mt-5 text-[26px] font-extrabold leading-normal tracking-tight text-teal">ရွှေမိုင်းဆတ်</p>
      <p className="text-[12px] font-extrabold tracking-[0.22em] text-primary">SHWE MONG HSAT</p>
      <p className="mt-2 text-sm font-semibold text-ink/60">မိုင်းဆတ် · အစားအစာ ပို့ဆောင်မှု</p>
      <div className="mt-7 h-1.5 w-36 overflow-hidden rounded-full bg-primary/20" role="progressbar" aria-label="ဖွင့်နေပါသည်">
        <div className="splash-bar primary-grad h-full w-1/2 rounded-full" />
      </div>
      <p className="mt-3 text-[13px] font-semibold text-ink/50">ဖွင့်နေပါသည်…</p>
    </main>
  );
}

/** Location pin for the ward selector. */
export function PinIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 21s-6.5-5.4-6.5-10.4A6.5 6.5 0 0 1 12 4a6.5 6.5 0 0 1 6.5 6.6C18.5 15.6 12 21 12 21Z" />
      <circle cx="12" cy="10.5" r="2.3" />
    </svg>
  );
}

/** Copy text for real: Clipboard API with a textarea fallback.
 *  Returns true only when the copy actually happened. */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}
