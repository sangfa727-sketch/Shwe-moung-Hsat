"use client";
import React from "react";

export function Chip({ active, onClick, children, testId }: { active?: boolean; onClick: () => void; children: React.ReactNode; testId?: string }) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className={`min-h-[44px] shrink-0 rounded-full px-4 text-sm font-medium transition-colors ${
        active ? "bg-pine text-white shadow-sm" : "bg-white text-ink ring-1 ring-black/10 active:bg-pine-soft"
      }`}
    >
      {children}
    </button>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={(e) => { e.stopPropagation(); onChange(!on); }}
      className={`relative h-8 w-14 shrink-0 rounded-full transition-colors ${on ? "bg-pine" : "bg-black/20"}`}
    >
      <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${on ? "left-7" : "left-1"}`} />
    </button>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-ink/80">{label}</span>
      {children}
    </label>
  );
}

export const inputCls =
  "min-h-[48px] w-full rounded-2xl bg-white px-4 py-3 text-base text-ink ring-1 ring-black/10 outline-none focus:ring-2 focus:ring-pine";

export function PrimaryBtn({ onClick, children, disabled, testId }: { onClick: () => void; children: React.ReactNode; disabled?: boolean; testId?: string }) {
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
      className="min-h-[52px] w-full rounded-2xl bg-pine px-5 text-base font-semibold text-white shadow-sm transition active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-black/20"
    >
      {children}
    </button>
  );
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 sm:items-center" onClick={onClose} role="dialog" aria-modal="true" aria-label={title}>
      <div
        className="sheet-up max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-cream p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="ပိတ်ရန်" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white text-xl ring-1 ring-black/10">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  title, body, confirmLabel, onConfirm, onCancel,
}: { title: string; body: string; confirmLabel: string; onConfirm: () => void; onCancel: () => void }) {
  return (
    <Sheet title={title} onClose={onCancel}>
      <p className="mb-5 leading-relaxed text-ink/80">{body}</p>
      <div className="grid grid-cols-2 gap-3">
        <button type="button" onClick={onCancel} className="min-h-[52px] rounded-2xl bg-white font-semibold ring-1 ring-black/10">
          မလုပ်တော့ပါ
        </button>
        <button type="button" data-testid="confirm-yes" onClick={onConfirm} className="min-h-[52px] rounded-2xl bg-pine font-semibold text-white">
          {confirmLabel}
        </button>
      </div>
    </Sheet>
  );
}

export function Stepper({ qty, onChange, small }: { qty: number; onChange: (q: number) => void; small?: boolean }) {
  const btn = `${small ? "h-11 w-11" : "h-12 w-12"} flex items-center justify-center rounded-full bg-pine-soft text-xl font-bold text-pine-dark active:bg-gold-soft`;
  return (
    <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
      <button type="button" aria-label="လျှော့ရန်" className={btn} onClick={() => onChange(qty - 1)}>−</button>
      <span className="min-w-7 text-center text-base font-bold" aria-live="polite">{qty}</span>
      <button type="button" aria-label="တိုးရန်" className={btn} onClick={() => onChange(qty + 1)}>+</button>
    </div>
  );
}

export function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="rise rounded-3xl bg-white px-6 py-10 text-center ring-1 ring-black/5">
      <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-gold-soft text-2xl" aria-hidden>◎</div>
      <p className="font-bold">{title}</p>
      <p className="mt-1 text-sm leading-relaxed text-ink/60">{body}</p>
    </div>
  );
}
