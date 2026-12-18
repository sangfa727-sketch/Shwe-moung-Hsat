"use client";
import React, { useEffect } from "react";
import { createPortal } from "react-dom";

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


/** Small line icons for food categories (no emoji placeholders).
 *  Drawn in currentColor so active/inactive states stay readable. */
export function CategoryIcon({ category, size = 26 }: { category: string; size?: number }) {
  const common = {
    width: size, height: size, viewBox: "0 0 24 24", fill: "none",
    stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const, "aria-hidden": true,
  };
  if (category === "အားလုံး") return (<svg {...common}><path d="M4 17h16" /><path d="M5 17a7 7 0 0 1 14 0" /><path d="M12 10V8" /><circle cx="12" cy="6.5" r="1" fill="currentColor" stroke="none" /><path d="M3 20h18" /></svg>);
  if (category.includes("ရှမ်း") || category.includes("ခေါက်ဆွဲ") || category.includes("တိုဟူး")) return (<svg {...common}><path d="M4 13h16a8 8 0 0 1-16 0Z" /><path d="M7 10c1.5-1.6 3.5-1.6 5 0s3.5 1.6 5 0" /><path d="M15 3l4 6M18.5 3L21 8" /></svg>);
  if (category.includes("အကင်")) return (<svg {...common}><path d="M5 19L19 5" /><circle cx="9" cy="15" r="2.6" /><circle cx="13" cy="11" r="2.6" /><circle cx="16.5" cy="7.5" r="2.2" /></svg>);
  if (category.includes("လက်ဖက်") || category.includes("အချိုရည်")) return (<svg {...common}><path d="M6 9h11v6a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5Z" /><path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H17" /><path d="M9 5.5c0-1 .8-1.2.8-2.2M13 5.5c0-1 .8-1.2.8-2.2" /></svg>);
  if (category.includes("အချိုပွဲ")) return (<svg {...common}><path d="M5 20h14" /><path d="M6 20v-5h12v5" /><path d="M6 15c2 1.6 4-1.6 6 0s4-1.6 6 0" /><circle cx="12" cy="9" r="2" /><path d="M12 11v1" /></svg>);
  if (category.includes("မြန်မာ") || category.includes("ထမင်း") || category.includes("အသုပ်") || category.includes("မုန့်")) return (<svg {...common}><path d="M4 14h16a8 8 0 0 1-16 0Z" /><path d="M7 11a5 5 0 0 1 10 0" /><path d="M9.5 7.5h.01M12 6.8h.01M14.5 7.5h.01" strokeWidth={2.6} /></svg>);
  return (<svg {...common}><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4" /></svg>);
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
