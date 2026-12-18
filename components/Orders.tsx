"use client";
import React, { useEffect, useMemo, useState } from "react";
import type { AppState, Order, OrderStatus, PaymentMethod, Shop, Ward } from "@/lib/types";
import { cartTotals, formatMMK } from "@/lib/logic";
import {
  PAYMENT_LABELS, STATUS_LABELS, createOrder, filterOrders, isActiveOrder,
  isOverdue, isValidMyanmarPhone, type OrderAction,
} from "@/lib/order-logic";
import { Chip, ConfirmDialog, EmptyState, Field, PrimaryBtn, inputCls } from "./ui";

type SetState = React.Dispatch<React.SetStateAction<AppState | null>>;

export function useNow(intervalMs = 15000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function formatClock(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay ? `${hh}:${mm}` : `${d.getDate()}/${d.getMonth() + 1} ${hh}:${mm}`;
}

export function StatusPill({ order, now }: { order: Order; now: number }) {
  const overdue = isOverdue(order, now);
  const cls =
    order.status === "pending"
      ? "bg-gold-soft text-gold ring-gold/40"
      : order.status === "accepted" || order.status === "preparing"
        ? "bg-espresso text-gold-pale ring-gold/40"
        : order.status === "ready"
          ? "bg-fresh-soft text-fresh ring-fresh/30"
          : "bg-chili-soft text-chili ring-chili/25";
  return (
    <span className="flex shrink-0 flex-col items-end gap-1">
      <span className={`rounded-full px-3 py-1.5 text-xs font-extrabold ring-1 ${cls}`} data-testid={`order-status-${order.id}`}>
        {STATUS_LABELS[order.status]}
      </span>
      {overdue && (
        <span className="rounded-full bg-chili px-3 py-1 text-xs font-extrabold text-white" data-testid={`order-overdue-${order.id}`}>
          အချိန်ကျော်နေသည်
        </span>
      )}
    </span>
  );
}

const TIMELINE: OrderStatus[] = ["pending", "accepted", "preparing", "ready"];
const TIMELINE_LABELS: Record<string, string> = {
  pending: "Order တင်ပြီး",
  accepted: "ဆိုင်လက်ခံပြီး",
  preparing: "ပြင်ဆင်နေသည်",
  ready: "ယူရန် အသင့်ဖြစ်ပြီ",
};

export function OrderTimeline({ order }: { order: Order }) {
  if (order.status === "rejected" || order.status === "cancelled") {
    return (
      <div className="rounded-2xl bg-chili-soft px-4 py-3 text-sm leading-relaxed text-chili ring-1 ring-chili/20">
        <b>{STATUS_LABELS[order.status]}</b>
        {order.endReason && <span> — {order.endReason}</span>}
      </div>
    );
  }
  const currentIdx = TIMELINE.indexOf(order.status);
  return (
    <ol className="space-y-0" aria-label="Order အခြေအနေ">
      {TIMELINE.map((step, i) => {
        const event = order.history.find((h) => h.status === step);
        const done = i <= currentIdx;
        return (
          <li key={step} className="relative flex gap-3 pb-4 last:pb-0">
            {i < TIMELINE.length - 1 && (
              <span className={`absolute left-[11px] top-6 h-[calc(100%-20px)] w-0.5 rounded ${i < currentIdx ? "gold-grad" : "bg-black/10"}`} aria-hidden />
            )}
            <span className={`relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-extrabold ${done ? "gold-grad text-espresso-deep shadow-gold" : "bg-black/10 text-ink/40"}`} aria-hidden>
              {done ? "✓" : i + 1}
            </span>
            <div className="flex flex-1 items-baseline justify-between gap-3">
              <span className={done ? "font-bold" : "text-ink/45"}>{TIMELINE_LABELS[step]}</span>
              {event && <span className="text-sm text-ink/50">{formatClock(event.at)}</span>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function OrderCard({
  order, now, children, defaultOpen, showCustomer,
}: {
  order: Order; now: number; children?: React.ReactNode; defaultOpen?: boolean; showCustomer?: boolean;
}) {
  const [open, setOpen] = useState(!!defaultOpen);
  const overdue = isOverdue(order, now);
  const acceptLeft = Math.ceil((order.acceptDeadline - now) / 60000);
  return (
    <article
      className={`card-premium overflow-hidden rounded-[26px] ${overdue ? "ring-2 ring-chili/60" : ""}`}
      data-testid={`order-${order.id}`}
    >
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="block w-full p-4 text-left active:bg-gold-soft/40"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-extrabold leading-snug tracking-tight">
              {order.shopName}
              {order.isDemo && <span className="ml-2 rounded-full bg-gold-soft px-2 py-0.5 text-xs font-bold text-gold ring-1 ring-gold/30">နမူနာ</span>}
            </h3>
            <p className="mt-0.5 text-sm font-semibold text-ink/55">
              {order.code} · {formatClock(order.placedAt)}
            </p>
            <p className="mt-1 text-sm text-ink/65">
              {order.items.reduce((a, i) => a + i.qty, 0)} မျိုး · {order.wardName} ·{" "}
              <b className="text-chili">{formatMMK(order.total)}</b>
            </p>
            {showCustomer && (
              <p className="mt-0.5 text-sm text-ink/65">{order.customerName} · {order.phone}</p>
            )}
            {(order.status === "rejected" || order.status === "cancelled") && order.endReason && (
              <p className="mt-1 text-sm font-semibold leading-relaxed text-chili">{order.endReason}</p>
            )}
            {isActiveOrder(order) && (
              <p className={`mt-1 text-sm font-bold ${overdue ? "text-chili" : "text-espresso"}`}>
                ရောက်ရမည့်အချိန် {formatClock(order.etaDeadline)} အတွင်း
                {order.status === "pending" && acceptLeft > 0 && (
                  <span className="text-ink/55"> · ဆိုင်လက်ခံရန် {acceptLeft} မိနစ် ကျန်</span>
                )}
              </p>
            )}
          </div>
          <StatusPill order={order} now={now} />
        </div>
        <p className="mt-2 text-sm font-semibold text-gold">{open ? "အသေးစိတ် ပိတ်ရန် ‹" : "အသေးစိတ် ကြည့်ရန် ›"}</p>
      </button>

      {open && (
        <div className="space-y-4 border-t border-gold/20 px-4 pb-4 pt-4">
          <OrderTimeline order={order} />
          <div className="space-y-1.5 rounded-2xl bg-white/70 px-4 py-3 ring-1 ring-gold/20">
            {order.items.map((i, idx) => (
              <div key={idx} className="flex items-baseline justify-between gap-3 text-sm">
                <span>{i.name}{i.option ? ` (${i.option})` : ""} × {i.qty}</span>
                <span className="shrink-0 font-semibold">{formatMMK(i.unitPrice * i.qty)}</span>
              </div>
            ))}
            <div className="flex items-baseline justify-between gap-3 border-t border-dashed border-gold/40 pt-1.5 text-sm text-ink/65">
              <span>ပို့ဆောင်ခ ({order.wardName})</span>
              <span>{formatMMK(order.deliveryFee)}</span>
            </div>
            <div className="flex items-baseline justify-between gap-3 font-extrabold">
              <span>စုစုပေါင်း</span>
              <span className="text-chili">{formatMMK(order.total)}</span>
            </div>
            <p className="text-sm text-ink/65">ငွေချေပုံ · {PAYMENT_LABELS[order.paymentMethod]}</p>
          </div>
          <div className="space-y-1 text-sm leading-relaxed text-ink/70">
            <p><b className="text-ink">ပို့ရမည့်သူ:</b> {order.customerName} · {order.phone}</p>
            <p><b className="text-ink">လိပ်စာ:</b> {order.address}{order.landmark ? ` (${order.landmark})` : ""} · {order.wardName}</p>
            {order.note && <p><b className="text-ink">မှတ်ချက်:</b> {order.note}</p>}
          </div>
          {children}
        </div>
      )}
    </article>
  );
}

/* ------------------------------ Checkout ------------------------------ */

const PAYMENT_NOTES: Record<PaymentMethod, string> = {
  cod: "ပစ္စည်းရောက်မှ ငွေသားချေပါ",
  kbzpay: "ဆိုင်က အတည်ပြုပြီးမှ လွှဲပါ — app ထဲက တိုက်ရိုက်လွှဲလို့ မရသေးပါ",
  wave: "ဆိုင်က အတည်ပြုပြီးမှ လွှဲပါ — app ထဲက တိုက်ရိုက်လွှဲလို့ မရသေးပါ",
};

export function Checkout({ state, setState, selectedWard, onBack, onDone, showToast }: {
  state: AppState; setState: SetState; selectedWard: Ward;
  onBack: () => void; onDone: (order: Order) => void; showToast: (m: string) => void;
}) {
  const shop = state.shops.find((s) => s.id === state.cart.shopId);
  const totals = cartTotals(state.cart, state.items, shop, selectedWard);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [landmark, setLandmark] = useState("");
  const [note, setNote] = useState("");
  const [payment, setPayment] = useState<PaymentMethod>("cod");
  const [errors, setErrors] = useState<Record<string, string>>({});

  if (!shop || state.cart.lines.length === 0) {
    return (
      <div className="rise space-y-4">
        <EmptyState title="ခြင်းထဲမှာ ဘာမှမရှိပါ" body="အရင်ဆုံး ဆိုင်က အစားအစာ ရွေးထည့်လိုက်ပါ။" />
        <PrimaryBtn onClick={onBack}>ဆိုင်များ ကြည့်ရန်</PrimaryBtn>
      </div>
    );
  }

  function submit() {
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = "နာမည် ထည့်ပေးပါ";
    if (!isValidMyanmarPhone(phone)) errs.phone = "ဖုန်းနံပါတ် မှန်အောင် ထည့်ပေးပါ (ဥပမာ 09123456789)";
    if (!address.trim()) errs.address = "လိပ်စာ ထည့်ပေးပါ";
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;

    const result = createOrder({
      cart: state.cart,
      items: state.items,
      shop,
      ward: selectedWard,
      input: { customerName: name, phone, address, landmark, note, paymentMethod: payment },
      acceptTimeoutMinutes: state.settings.acceptTimeoutMinutes,
      existingOrderCount: state.orders.length,
    });
    if (!result.ok) {
      showToast(
        result.reason === "shop-closed" ? "ဆိုင် ပိတ်သွားပါပြီ"
        : result.reason === "sold-out" ? "ခြင်းထဲက ပစ္စည်းတစ်ခု ကုန်သွားပါပြီ — ခြင်းကို စစ်ပေးပါ"
        : "Order တင်လို့မရပါ — အချက်အလက် စစ်ပေးပါ",
      );
      return;
    }
    onDone(result.order);
  }

  const errCls = "mt-1.5 text-sm font-semibold text-chili";

  return (
    <div className="rise space-y-5">
      <button type="button" onClick={onBack} className="min-h-[44px] rounded-full bg-espresso px-4 font-semibold text-gold-pale shadow active:scale-[0.98]">
        ‹ ခြင်းသို့ ပြန်ရန်
      </button>
      <h2 className="flex items-center gap-2.5 text-xl font-extrabold tracking-tight">
        <span className="gold-grad h-7 w-1.5 rounded-full" aria-hidden />Order တင်ရန် · {shop.name}
      </h2>

      <section className="space-y-1.5 card-premium rounded-[26px] p-4" aria-label="Order အကျဉ်း">
        {state.cart.lines.map((line) => {
          const item = state.items.find((i) => i.id === line.itemId);
          if (!item) return null;
          return (
            <div key={`${line.itemId}-${line.option ?? ""}`} className="flex items-baseline justify-between gap-3 text-sm">
              <span>{item.name}{line.option ? ` (${line.option})` : ""} × {line.qty}</span>
              <span className="shrink-0 font-semibold">{formatMMK(item.price * line.qty)}</span>
            </div>
          );
        })}
        <div className="flex items-baseline justify-between gap-3 border-t border-dashed border-gold/40 pt-1.5 text-sm text-ink/65">
          <span>ပို့ဆောင်ခ ({selectedWard.name})</span>
          <span data-testid="checkout-fee">{formatMMK(totals.deliveryFee)}</span>
        </div>
        <div className="flex items-baseline justify-between gap-3 text-lg font-extrabold">
          <span>စုစုပေါင်း</span>
          <span className="text-chili" data-testid="checkout-total">{formatMMK(totals.total)}</span>
        </div>
        {totals.etaMinutes !== null && (
          <p className="text-sm text-ink/65">
            ခန့်မှန်း <b className="text-espresso">{totals.etaMinutes} မိနစ်</b> အတွင်း ရောက်ပါမယ်
            (ပြင်ဆင် {shop.prepMinutes} + ပို့ဆောင် {selectedWard.deliveryMinutes})
          </p>
        )}
      </section>

      <section className="space-y-4 card-premium rounded-[28px] p-5" aria-label="ပို့ရမည့်သူ အချက်အလက်">
        <Field label="နာမည်">
          <input data-testid="co-name" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} placeholder="သင့်နာမည်" autoComplete="name" />
        </Field>
        {errors.name && <p role="alert" className={errCls}>{errors.name}</p>}
        <Field label="ဖုန်းနံပါတ်">
          <input data-testid="co-phone" value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} placeholder="09123456789" inputMode="tel" autoComplete="tel" />
        </Field>
        {errors.phone && <p role="alert" className={errCls}>{errors.phone}</p>}
        <div>
          <span className="mb-1.5 block text-sm font-semibold tracking-wide text-ink/75">ပို့ဆောင်မည့် ရပ်ကွက်</span>
          <div className="flex flex-wrap gap-2">
            {state.wards.map((w) => (
              <Chip key={w.id} testId={`co-ward-${w.id}`} active={w.id === selectedWard.id}
                onClick={() => setState((s) => (s ? { ...s, selectedWardId: w.id } : s))}>
                {w.name} · {formatMMK(w.deliveryFee)}
              </Chip>
            ))}
          </div>
        </div>
        <Field label="လိပ်စာ">
          <input data-testid="co-address" value={address} onChange={(e) => setAddress(e.target.value)} className={inputCls} placeholder="လမ်း၊ အိမ်နံပါတ်" autoComplete="street-address" />
        </Field>
        {errors.address && <p role="alert" className={errCls}>{errors.address}</p>}
        <Field label="အနီးအနား အမှတ်အသား (မထည့်လည်းရ)">
          <input data-testid="co-landmark" value={landmark} onChange={(e) => setLandmark(e.target.value)} className={inputCls} placeholder="ဥပမာ — ဈေးအနီး၊ ကျောင်းရှေ့" />
        </Field>
        <Field label="မှတ်ချက် (မထည့်လည်းရ)">
          <input data-testid="co-note" value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} placeholder="ဥပမာ — အစပ် လျှော့ပေးပါ" />
        </Field>
      </section>

      <section className="space-y-3" aria-label="ငွေချေပုံ">
        <h3 className="font-extrabold">ငွေချေပုံ ရွေးပါ</h3>
        {(Object.keys(PAYMENT_LABELS) as PaymentMethod[]).map((m) => (
          <button
            key={m} type="button" data-testid={`pay-${m}`} aria-pressed={payment === m}
            onClick={() => setPayment(m)}
            className={`block w-full rounded-[22px] p-4 text-left transition active:scale-[0.995] ${
              payment === m ? "hero-dark text-white shadow-lg ring-2 ring-gold/60" : "card-premium text-ink"
            }`}
          >
            <span className="flex items-center justify-between gap-3">
              <span className="font-extrabold">{PAYMENT_LABELS[m]}</span>
              <span className={`flex h-7 w-7 items-center justify-center rounded-full font-extrabold ${payment === m ? "gold-grad text-espresso-deep" : "bg-black/10 text-transparent"}`} aria-hidden>✓</span>
            </span>
            <span className={`mt-1 block text-sm ${payment === m ? "text-white/70" : "text-ink/60"}`}>{PAYMENT_NOTES[m]}</span>
          </button>
        ))}
      </section>

      <PrimaryBtn testId="checkout-submit" onClick={submit}>
        Order တင်မယ် · {formatMMK(totals.total)}
      </PrimaryBtn>
      <p className="text-center text-sm leading-relaxed text-ink/55">
        ဆိုင်က {state.settings.acceptTimeoutMinutes} မိနစ်အတွင်း လက်မခံရင် order အလိုအလျောက် ပယ်သွားပါမယ်။
      </p>
    </div>
  );
}

/* --------------------------- Customer orders --------------------------- */

export function CustomerOrders({ state, focusOrderId, onCancel, onReorder, onBrowse }: {
  state: AppState;
  focusOrderId: string | null;
  onCancel: (order: Order) => void;
  onReorder: (order: Order) => void;
  onBrowse: () => void;
}) {
  const now = useNow();
  const [cancelId, setCancelId] = useState<string | null>(null);
  const orders = useMemo(() => filterOrders(state.orders, {}, now), [state.orders, now]);
  const cancelOrder = state.orders.find((o) => o.id === cancelId);

  return (
    <div className="rise space-y-4">
      <h2 className="flex items-center gap-2.5 text-xl font-extrabold tracking-tight">
        <span className="gold-grad h-7 w-1.5 rounded-full" aria-hidden />မှာထားသော Order များ
      </h2>
      {orders.length === 0 && (
        <>
          <EmptyState title="Order မရှိသေးပါ" body="ဆိုင်က အစားအစာ ရွေးပြီး order တင်လိုက်ပါ။" />
          <PrimaryBtn onClick={onBrowse}>ဆိုင်များ ကြည့်ရန်</PrimaryBtn>
        </>
      )}
      {orders.map((order) => (
        <OrderCard key={order.id} order={order} now={now} defaultOpen={order.id === focusOrderId}>
          <div className="flex flex-wrap gap-2">
            {order.status === "pending" && (
              <button type="button" data-testid={`order-cancel-${order.id}`} onClick={() => setCancelId(order.id)}
                className="min-h-[48px] flex-1 rounded-full bg-chili-soft px-5 font-bold text-chili ring-1 ring-chili/25 active:scale-[0.98]">
                Order ပယ်ရန်
              </button>
            )}
            <button type="button" data-testid={`order-reorder-${order.id}`} onClick={() => onReorder(order)}
              className="gold-grad min-h-[48px] flex-1 rounded-full px-5 font-extrabold text-espresso-deep shadow-gold ring-1 ring-gold/50 active:scale-[0.98]">
              ပြန်မှာရန်
            </button>
          </div>
          {order.status === "ready" && (
            <p className="rounded-2xl bg-fresh-soft px-4 py-3 text-sm font-semibold leading-relaxed text-fresh ring-1 ring-fresh/25">
              အစားအစာ အသင့်ဖြစ်ပါပြီ။ Rider ပို့ဆောင်မှုက နောက်အဆင့် (Milestone 3) မှာ ပါလာမှာပါ။
            </p>
          )}
        </OrderCard>
      ))}

      {cancelOrder && (
        <ConfirmDialog
          title="Order ပယ်မလား?"
          body={`${cancelOrder.code} ကို ပယ်လိုက်ပါမယ်။ ဆိုင်လက်ခံပြီးရင် ပယ်လို့မရတော့ပါ။`}
          confirmLabel="ပယ်မယ်"
          onCancel={() => setCancelId(null)}
          onConfirm={() => { setCancelId(null); onCancel(cancelOrder); }}
        />
      )}
    </div>
  );
}

/* ----------------------------- Owner orders ----------------------------- */

const REJECT_REASONS = ["ပစ္စည်းကုန်နေပါတယ်", "ဆိုင် အလုပ်များနေပါတယ်", "ဒီနေ့ ပိတ်တော့မှာပါ"];

export function OwnerOrders({ state, shop, onAction }: {
  state: AppState; shop: Shop; onAction: (order: Order, action: OrderAction, reason?: string) => void;
}) {
  const now = useNow();
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const orders = useMemo(
    () => filterOrders(state.orders, { shopId: shop.id }, now),
    [state.orders, shop.id, now],
  );
  const pending = orders.filter((o) => o.status === "pending");
  const rest = orders.filter((o) => o.status !== "pending");

  function actionBtn(order: Order) {
    if (order.status === "pending") {
      return (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" data-testid={`order-accept-${order.id}`} onClick={() => onAction(order, "accept")}
            className="gold-grad min-h-[52px] rounded-full font-extrabold text-espresso-deep shadow-gold ring-1 ring-gold/50 active:scale-[0.98]">
            လက်ခံမယ်
          </button>
          <button type="button" data-testid={`order-reject-${order.id}`} onClick={() => { setRejectId(order.id); setRejectReason(""); }}
            className="min-h-[52px] rounded-full bg-chili-soft font-bold text-chili ring-1 ring-chili/25 active:scale-[0.98]">
            ငြင်းမယ်
          </button>
        </div>
      );
    }
    if (order.status === "accepted") {
      return (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" data-testid={`order-preparing-${order.id}`} onClick={() => onAction(order, "preparing")}
            className="gold-grad min-h-[52px] rounded-full font-extrabold text-espresso-deep shadow-gold ring-1 ring-gold/50 active:scale-[0.98]">
            ပြင်ဆင်နေပြီ
          </button>
          <button type="button" data-testid={`order-ready-${order.id}`} onClick={() => onAction(order, "ready")}
            className="min-h-[52px] rounded-full bg-fresh font-extrabold text-white shadow active:scale-[0.98]">
            အသင့်ဖြစ်ပြီ
          </button>
        </div>
      );
    }
    if (order.status === "preparing") {
      return (
        <button type="button" data-testid={`order-ready-${order.id}`} onClick={() => onAction(order, "ready")}
          className="min-h-[52px] w-full rounded-full bg-fresh font-extrabold text-white shadow active:scale-[0.98]">
          ယူရန် အသင့်ဖြစ်ပြီ
        </button>
      );
    }
    return null;
  }

  return (
    <div className="space-y-4">
      {pending.length > 0 && (
        <p className="rounded-2xl bg-chili px-4 py-3 font-extrabold text-white shadow-lg" role="status" data-testid="owner-pending-alert">
          Order အသစ် {pending.length} ခု လက်ခံရန် စောင့်နေပါတယ်
        </p>
      )}
      {orders.length === 0 && (
        <EmptyState title="Order မရှိသေးပါ" body="Customer မှာလာရင် ဒီနေရာမှာ ပေါ်လာပါမယ်။" />
      )}
      {[...pending, ...rest].map((order) => (
        <OrderCard key={order.id} order={order} now={now} showCustomer defaultOpen={order.status === "pending"}>
          {actionBtn(order)}
          {order.status === "ready" && (
            <p className="rounded-2xl bg-fresh-soft px-4 py-3 text-sm font-semibold text-fresh ring-1 ring-fresh/25">
              အသင့်ဖြစ်ပြီ — rider လာယူဖို့ စောင့်နေပါတယ် (Milestone 3)။
            </p>
          )}
        </OrderCard>
      ))}

      {rejectId && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-espresso-deep/60 backdrop-blur-[2px] sm:items-center" role="dialog" aria-modal="true" aria-label="Order ငြင်းရန်">
          <div className="sheet-up max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-[28px] bg-gradient-to-b from-[#fffdf7] to-[#fdf3df] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl ring-1 ring-gold/30 sm:rounded-[28px]">
            <h2 className="mb-1 text-lg font-extrabold tracking-tight">Order ငြင်းမလား?</h2>
            <p className="mb-4 text-sm leading-relaxed text-ink/65">အကြောင်းရင်း ရွေးပေးရင် customer က မြင်ရပါမယ်။</p>
            <div className="mb-3 flex flex-wrap gap-2">
              {REJECT_REASONS.map((r) => (
                <Chip key={r} active={rejectReason === r} onClick={() => setRejectReason(r)}>{r}</Chip>
              ))}
            </div>
            <input data-testid="reject-reason" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)}
              className={inputCls} placeholder="အခြား အကြောင်းရင်း (မထည့်လည်းရ)" />
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button type="button" onClick={() => setRejectId(null)} className="min-h-[52px] rounded-2xl bg-white font-semibold ring-1 ring-gold/30 active:scale-[0.98]">
                မငြင်းတော့ပါ
              </button>
              <button type="button" data-testid="reject-confirm"
                onClick={() => {
                  const order = state.orders.find((o) => o.id === rejectId);
                  setRejectId(null);
                  if (order) onAction(order, "reject", rejectReason);
                }}
                className="min-h-[52px] rounded-2xl bg-chili font-extrabold text-white shadow active:scale-[0.98]">
                ငြင်းမယ်
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ----------------------------- Admin orders ----------------------------- */

type AdminStatusFilter = "all" | "active" | "overdue" | OrderStatus;

export function AdminOrders({ state, setState, showToast }: {
  state: AppState; setState: SetState; showToast: (m: string) => void;
}) {
  const now = useNow();
  const [status, setStatus] = useState<AdminStatusFilter>("all");
  const [wardId, setWardId] = useState<string>("all");
  const [shopId, setShopId] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [timeoutInput, setTimeoutInput] = useState(String(state.settings.acceptTimeoutMinutes));

  const orders = useMemo(
    () => filterOrders(state.orders, { status, wardId, shopId, query }, now),
    [state.orders, status, wardId, shopId, query, now],
  );
  const pendingCount = state.orders.filter((o) => o.status === "pending").length;
  const overdueCount = state.orders.filter((o) => isOverdue(o, now)).length;
  const activeCount = state.orders.filter(isActiveOrder).length;

  const statusChips: [AdminStatusFilter, string][] = [
    ["all", "အားလုံး"],
    ["active", `ဆောင်ရွက်ဆဲ (${activeCount})`],
    ["pending", `စောင့်နေသည် (${pendingCount})`],
    ["overdue", `အချိန်ကျော် (${overdueCount})`],
    ["ready", "အသင့်ဖြစ်ပြီ"],
    ["rejected", "ငြင်းထားသည်"],
    ["cancelled", "ပယ်ထားသည်"],
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2 text-center" aria-label="Order အကျဉ်း">
        {[
          ["ဆောင်ရွက်ဆဲ", activeCount],
          ["လက်ခံရန် စောင့်", pendingCount],
          ["အချိန်ကျော်", overdueCount],
        ].map(([label, count]) => (
          <div key={label as string} className={`rounded-[22px] px-2 py-3 ring-1 ${label === "အချိန်ကျော်" && (count as number) > 0 ? "bg-chili text-white ring-chili" : "card-premium ring-gold/20"}`}>
            <p className="text-2xl font-extrabold">{count}</p>
            <p className="text-xs font-semibold opacity-75">{label}</p>
          </div>
        ))}
      </div>

      <input data-testid="admin-order-search" value={query} onChange={(e) => setQuery(e.target.value)}
        placeholder="Order code၊ ဖုန်း၊ နာမည်နဲ့ ရှာရန်" className={inputCls} type="search" aria-label="Order ရှာရန်" />

      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1" aria-label="အခြေအနေ စစ်ထုတ်ရန်">
        {statusChips.map(([value, label]) => (
          <Chip key={value} testId={`admin-status-${value}`} active={status === value} onClick={() => setStatus(value)}>{label}</Chip>
        ))}
      </div>
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1" aria-label="ရပ်ကွက် စစ်ထုတ်ရန်">
        <Chip testId="admin-ward-all" active={wardId === "all"} onClick={() => setWardId("all")}>ရပ်ကွက် အားလုံး</Chip>
        {state.wards.map((w) => (
          <Chip key={w.id} testId={`admin-ward-${w.id}`} active={wardId === w.id} onClick={() => setWardId(w.id)}>{w.name}</Chip>
        ))}
      </div>
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1" aria-label="ဆိုင် စစ်ထုတ်ရန်">
        <Chip testId="admin-shop-all" active={shopId === "all"} onClick={() => setShopId("all")}>ဆိုင် အားလုံး</Chip>
        {state.shops.map((s) => (
          <Chip key={s.id} testId={`admin-shop-${s.id}`} active={shopId === s.id} onClick={() => setShopId(s.id)}>{s.name}</Chip>
        ))}
      </div>

      {orders.length === 0 && (
        <EmptyState title="Order မတွေ့ပါ" body="ရွေးထားတဲ့ စစ်ထုတ်မှုနဲ့ ကိုက်ညီတဲ့ order မရှိပါ။" />
      )}
      {orders.map((order) => (
        <OrderCard key={order.id} order={order} now={now} showCustomer />
      ))}

      <section className="space-y-3 card-premium rounded-[28px] p-5" aria-label="ဆိုင်လက်ခံချိန် သတ်မှတ်ချက်">
        <h3 className="font-extrabold">ဆိုင် လက်ခံရမည့် အချိန်</h3>
        <p className="text-sm leading-relaxed text-ink/65">
          ဆိုင်က ဒီမိနစ်အတွင်း လက်မခံရင် order အလိုအလျောက် ပယ်သွားပါမယ်။
        </p>
        <div className="flex gap-2">
          <input data-testid="accept-timeout" value={timeoutInput} onChange={(e) => setTimeoutInput(e.target.value)}
            className={inputCls} inputMode="numeric" type="number" min={1} max={120} aria-label="လက်ခံရမည့် မိနစ်" />
          <button type="button" data-testid="accept-timeout-save"
            onClick={() => {
              const n = Number(timeoutInput);
              if (!Number.isFinite(n) || n < 1 || n > 120) { showToast("၁–၁၂၀ မိနစ်အတွင်း ထည့်ပေးပါ"); return; }
              setState((st) => (st ? { ...st, settings: { acceptTimeoutMinutes: Math.round(n) } } : st));
              showToast(`လက်ခံချိန် ${Math.round(n)} မိနစ် သတ်မှတ်ပြီးပါပြီ`);
            }}
            className="gold-grad min-h-[52px] shrink-0 rounded-2xl px-6 font-extrabold text-espresso-deep shadow-gold ring-1 ring-gold/50 active:scale-[0.98]">
            သိမ်းရန်
          </button>
        </div>
        <p className="text-sm text-ink/55">အခု သတ်မှတ်ထားတာ · {state.settings.acceptTimeoutMinutes} မိနစ်</p>
      </section>
    </div>
  );
}
