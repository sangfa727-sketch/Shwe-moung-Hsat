"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type { AppState, Order, OrderStatus, PaymentMethod, Shop, Ward } from "@/lib/types";
import { cartTotals, formatMMK, hasUnavailableCartItems, unitPriceWithOption } from "@/lib/logic";
import {
  PAYMENT_LABELS, STATUS_LABELS, createOrder, filterOrders, isActiveOrder,
  isOverdue, isUnassignedReady, isValidMyanmarPhone, normalizePhone, mutateOrder, findUniqueOrder, type OrderAction,
} from "@/lib/order-logic";
import {
  adminCancelFailed, assignRider, canAssignRider, deliveredTiming, isRiderOnline, unassignRider,
} from "@/lib/rider-logic";
import {
  OWNER_GROUP_LABELS, PREP_EXTRA_CHOICES, acceptSecondsLeft, formatCountdown,
  findOwnerOrder, groupOwnerOrders, orderSummaryText,
} from "@/lib/owner-logic";
import {
  adminCancelOrder, bulkAssignRider, canAdminCancel, filterByDateRange, findUniqueRider, groupAdminOrders,
} from "@/lib/admin-logic";
import { Chip, ConfirmDialog, EmptyState, Field, PrimaryBtn, Sheet, copyToClipboard, inputCls } from "./ui";
import {
  defaultAddress, ensureCustomer, etaMinutesLeft, groupCustomerOrders, isAddressWardValid,
  shouldResetAddressForWardChange, upsertAddress,
} from "@/lib/customer-logic";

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
      ? "bg-primary-soft text-primary ring-primary/40"
      : order.status === "accepted" || order.status === "preparing" || order.status === "assigned"
        ? "bg-teal text-primary-pale ring-primary/40"
        : order.status === "ready" || order.status === "picked_up" || order.status === "delivered"
          ? "bg-success-soft text-success ring-success/30"
          : "bg-danger-soft text-danger ring-danger/25";
  return (
    <span className="flex shrink-0 flex-col items-end gap-1">
      <span className={`rounded-full px-3 py-1.5 text-xs font-extrabold ring-1 ${cls}`} data-testid={`order-status-${order.id}`}>
        {STATUS_LABELS[order.status]}
      </span>
      {overdue && (
        <span className="rounded-full bg-danger px-3 py-1 text-xs font-extrabold text-white" data-testid={`order-overdue-${order.id}`}>
          အချိန်ကျော်နေသည်
        </span>
      )}
    </span>
  );
}

const TIMELINE: OrderStatus[] = ["pending", "accepted", "preparing", "ready", "assigned", "picked_up", "delivered"];
const TIMELINE_LABELS: Record<string, string> = {
  pending: "Order တင်ပြီး",
  accepted: "ဆိုင်လက်ခံပြီး",
  preparing: "ပြင်ဆင်နေသည်",
  ready: "ယူရန် အသင့်ဖြစ်ပြီ",
  assigned: "Rider ပေးပြီး",
  picked_up: "Rider ယူပြီး — ပို့ဆောင်နေသည်",
  delivered: "ပို့ဆောင်ပြီး",
};

export function OrderTimeline({ order }: { order: Order }) {
  if (order.status === "rejected" || order.status === "cancelled") {
    return (
      <div className="rounded-2xl bg-danger-soft px-4 py-3 text-sm leading-relaxed text-danger ring-1 ring-danger/20">
        <b>{STATUS_LABELS[order.status]}</b>
        {order.endReason && <span> — {order.endReason}</span>}
      </div>
    );
  }
  const currentIdx = TIMELINE.indexOf(order.status);
  const timing = deliveredTiming(order);
  return (
    <div className="space-y-3">
      {order.status === "delivery_failed" && (
        <div className="rounded-2xl bg-danger-soft px-4 py-3 text-sm leading-relaxed text-danger ring-1 ring-danger/20" role="status" data-testid={`order-failed-${order.id}`}>
          <b>ပို့လို့မရခဲ့ပါ</b>
          {order.deliveryFailReason && <span> — {order.deliveryFailReason}</span>}
          <span className="block">Admin က ပြန်စီစဉ်ပေးပါမယ်။</span>
        </div>
      )}
      <ol className="space-y-0" aria-label="Order အခြေအနေ">
        {TIMELINE.map((step, i) => {
          // Last matching event wins (reassign / retry add new events).
          const events = order.history.filter((h) => h.status === step);
          const event = events[events.length - 1];
          const done = !!event || (currentIdx >= 0 && i <= currentIdx) ||
            (order.status === "delivery_failed" && !!event);
          const isCurrent = step === order.status;
          return (
            <li key={step} className="relative flex gap-3 pb-4 last:pb-0">
              {i < TIMELINE.length - 1 && (
                <span className={`absolute left-[11px] top-6 h-[calc(100%-20px)] w-0.5 rounded ${done && i < TIMELINE.length - 1 && (TIMELINE[i + 1] && (order.history.some((h) => h.status === TIMELINE[i + 1]) || (currentIdx >= 0 && i + 1 <= currentIdx))) ? "primary-grad" : "bg-black/10"}`} aria-hidden />
              )}
              <span className={`relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-extrabold ${done ? "primary-grad text-primary-ink shadow-primary" : "bg-black/10 text-ink/40"}`} aria-hidden>
                {done ? "✓" : i + 1}
              </span>
              <div className="flex flex-1 items-baseline justify-between gap-3">
                <span className={done ? "font-bold" : "text-ink/45"}>
                  {TIMELINE_LABELS[step]}
                  {step === "assigned" && order.riderName && done && (
                    <span className="block text-sm font-semibold text-ink/60">
                      {order.riderName}
                      {order.riderPhone && (
                        <> · <a href={`tel:${order.riderPhone}`} className="text-teal underline decoration-primary/60 underline-offset-2" data-testid={`order-rider-call-${order.id}`}>{order.riderPhone}</a></>
                      )}
                    </span>
                  )}
                  {step === "delivered" && timing && (
                    <span className={`block text-sm font-semibold ${timing.onTime ? "text-success" : "text-danger"}`} data-testid={`order-delivered-timing-${order.id}`}>
                      {timing.onTime
                        ? timing.minutes === 0 ? "သတ်မှတ်ချိန်အတွင်း ရောက်ပါတယ်" : `သတ်မှတ်ချိန်ထက် ${timing.minutes} မိနစ် စောရောက်ပါတယ်`
                        : `သတ်မှတ်ချိန်ထက် ${timing.minutes} မိနစ် နောက်ကျပါတယ်`}
                      {" "}(သတ်မှတ် {formatClock(order.etaDeadline)})
                    </span>
                  )}
                </span>
                {event && <span className="shrink-0 text-sm text-ink/50">{formatClock(event.at)}</span>}
                {isCurrent && !event && <span className="shrink-0 text-sm font-bold text-primary">အခု</span>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function OrderCard({
  order, now, children, defaultOpen, showCustomer, testIdSuffix,
}: {
  order: Order; now: number; children?: React.ReactNode; defaultOpen?: boolean; showCustomer?: boolean; testIdSuffix?: string;
}) {
  const [open, setOpen] = useState(!!defaultOpen);
  const overdue = isOverdue(order, now);
  const acceptLeft = Math.ceil((order.acceptDeadline - now) / 60000);
  return (
    <article
      className={`card-premium overflow-hidden rounded-[16px] ${overdue ? "ring-2 ring-danger/60" : ""}`}
      data-testid={`order-${order.id}${testIdSuffix ? `-${testIdSuffix}` : ""}`}
    >
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="block w-full p-3 text-left active:bg-primary-soft/40"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-extrabold leading-normal tracking-tight">
              {order.shopName}
              {order.isDemo && <span className="ml-2 rounded-full bg-primary-soft px-2 py-0.5 text-xs font-bold text-primary ring-1 ring-primary/30">နမူနာ</span>}
            </h3>
            <p className="mt-0.5 text-sm font-semibold text-ink/55">
              {order.code} · {formatClock(order.placedAt)}
            </p>
            <p className="mt-1 text-sm text-ink/65">
              {order.items.reduce((a, i) => a + i.qty, 0)} မျိုး · {order.wardName} ·{" "}
              <b className="text-danger">{formatMMK(order.total)}</b>
            </p>
            {showCustomer && (
              <p className="mt-0.5 text-sm text-ink/65">{order.customerName} · {order.phone}</p>
            )}
            {(order.status === "rejected" || order.status === "cancelled") && order.endReason && (
              <p className="mt-1 text-sm font-semibold leading-relaxed text-danger">{order.endReason}</p>
            )}
            {order.status === "delivery_failed" && order.deliveryFailReason && (
              <p className="mt-1 text-sm font-semibold leading-relaxed text-danger">ပို့လို့မရခဲ့ပါ — {order.deliveryFailReason}</p>
            )}
            {order.riderName && order.status !== "delivered" && order.status !== "cancelled" && order.status !== "rejected" && (
              <p className="mt-1 text-sm font-semibold text-teal">
                Rider · {order.riderName}{order.riderPhone ? ` · ${order.riderPhone}` : ""}
              </p>
            )}
            {order.status === "delivered" && (
              <p className="mt-1 text-sm font-semibold text-success">
                {Number.isFinite(order.deliveredAt) && Number.isFinite(new Date(order.deliveredAt as number).getTime())
                  ? `ပို့ပြီး ${formatClock(order.deliveredAt as number)}`
                  : "ပို့ပြီးအချိန် မှတ်တမ်းမရှိပါ — စစ်ဆေးရန်"}
                {order.riderName ? ` · ${order.riderName}` : ""}
                {order.paymentMethod === "cod" ? ` · COD ကောက်ခံငွေ ${Number.isSafeInteger(order.codCollected) && (order.codCollected as number) >= 0 ? formatMMK(order.codCollected as number) : "မှတ်တမ်းမရှိ — စစ်ဆေးရန်"}` : ""}
              </p>
            )}
            {isActiveOrder(order) && (
              <p className={`mt-1 text-sm font-bold ${overdue ? "text-danger" : "text-teal"}`}>
                ရောက်ရမည့်အချိန် {formatClock(order.etaDeadline)} အတွင်း
                {order.status === "pending" && acceptLeft > 0 && (
                  <span className="text-ink/55"> · ဆိုင်လက်ခံရန် {acceptLeft} မိနစ် ကျန်</span>
                )}
              </p>
            )}
          </div>
          <StatusPill order={order} now={now} />
        </div>
        <p className="mt-2 text-sm font-semibold text-primary">{open ? "အသေးစိတ် ပိတ်ရန် ‹" : "အသေးစိတ် ကြည့်ရန် ›"}</p>
      </button>

      {open && (
        <div className="space-y-3 border-t border-primary/20 px-3 pb-3 pt-3">
          <OrderTimeline order={order} />
          <div className="space-y-1.5 rounded-2xl bg-white/70 px-4 py-3 ring-1 ring-primary/20">
            {order.items.map((i, idx) => (
              <div key={idx} className="flex items-baseline justify-between gap-3 text-sm">
                <span>{i.name}{i.option ? ` (${i.option})` : ""} × {i.qty}{i.note ? <span className="block text-[13px] font-semibold text-teal">မှတ်ချက် · {i.note}</span> : null}</span>
                <span className="shrink-0 font-semibold">{formatMMK(i.unitPrice * i.qty)}</span>
              </div>
            ))}
            <div className="flex items-baseline justify-between gap-3 border-t border-dashed border-primary/40 pt-1.5 text-sm text-ink/65">
              <span>ပို့ဆောင်ခ ({order.wardName})</span>
              <span>{formatMMK(order.deliveryFee)}</span>
            </div>
            <div className="flex items-baseline justify-between gap-3 font-extrabold">
              <span>စုစုပေါင်း</span>
              <span className="text-danger">{formatMMK(order.total)}</span>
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
  const unavailableCartItems = hasUnavailableCartItems(state.cart, state.items, shop?.id);
  const totalsValid = !unavailableCartItems && [totals.itemCount, totals.subtotal, totals.deliveryFee, totals.total]
    .every((value) => Number.isSafeInteger(value) && value >= 0);
  const customer = ensureCustomer(state.customer);
  const savedDefault = defaultAddress(customer);
  const savedDefaultWardValid = !!savedDefault && isAddressWardValid(savedDefault.wardId, state.wards);
  const usableDefault = savedDefaultWardValid ? savedDefault : undefined;
  const [name, setName] = useState(customer.name);
  const [phone, setPhone] = useState(customer.phone);
  const [address, setAddress] = useState(usableDefault?.address ?? "");
  const [landmark, setLandmark] = useState(usableDefault?.landmark ?? "");
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(usableDefault?.id ?? null);
  const [saveAddress, setSaveAddress] = useState(!usableDefault);
  const [addressLabel, setAddressLabel] = useState("အိမ်");
  const [note, setNote] = useState("");
  const [payment, setPayment] = useState<PaymentMethod>("cod");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  // Prefill the default address's ward once, so fee/total match it.
  useEffect(() => {
    if (usableDefault && usableDefault.wardId !== selectedWard.id) {
      setState((st) => (st ? { ...st, selectedWardId: usableDefault.wardId } : st));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!shop || state.cart.lines.length === 0) {
    return (
      <div className="rise space-y-3">
        <EmptyState title="ခြင်းထဲမှာ ဘာမှမရှိပါ" body="အရင်ဆုံး ဆိုင်က အစားအစာ ရွေးထည့်လိုက်ပါ။" />
        <PrimaryBtn onClick={onBack}>ဆိုင်များ ကြည့်ရန်</PrimaryBtn>
      </div>
    );
  }

  function submit() {
    if (submittingRef.current) return; // synchronous guard closes same-tick double taps
    if (!totalsValid) {
      showToast("ဈေးနှုန်း သို့မဟုတ် Order စုစုပေါင်း မမှန်ကန်ပါ — ခြင်းကို ပြန်စစ်ပေးပါ");
      return;
    }
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = "နာမည် ထည့်ပေးပါ";
    if (!isValidMyanmarPhone(phone)) errs.phone = "ဖုန်းနံပါတ် မှန်အောင် ထည့်ပေးပါ (ဥပမာ 09123456789)";
    if (!address.trim()) errs.address = "လိပ်စာ ထည့်ပေးပါ";
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;

    // Lock before building the order: React state updates are asynchronous,
    // so a ref is required to block two clicks in the same event/render turn.
    submittingRef.current = true;
    setSubmitting(true);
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
      submittingRef.current = false;
      setSubmitting(false);
      showToast(
        result.reason === "shop-closed" ? "ဆိုင် ပိတ်သွားပါပြီ"
        : result.reason === "below-minimum" ? `အနည်းဆုံး ${formatMMK(shop?.minOrder ?? 0)} ဖိုး မှာပေးပါ`
        : result.reason === "sold-out" ? "ခြင်းထဲက ပစ္စည်းတစ်ခု ကုန်သွားပါပြီ — ခြင်းကို စစ်ပေးပါ"
        : "Order တင်လို့မရပါ — အချက်အလက် စစ်ပေးပါ",
      );
      return;
    }
    // Remember profile (and the address, if asked) for next time.
    setState((st) => {
      if (!st) return st;
      let cust = { ...ensureCustomer(st.customer), name: name.trim(), phone: normalizePhone(phone) };
      const duplicate = cust.addresses.some(
        (a) => a.wardId === selectedWard.id && a.address === address.trim(),
      );
      if (saveAddress && !duplicate) {
        cust = upsertAddress(cust, {
          label: addressLabel, wardId: selectedWard.id,
          address, landmark, isDefault: cust.addresses.length === 0,
        });
      }
      return { ...st, customer: cust };
    });
    onDone(result.order);
  }

  const errCls = "mt-1.5 text-sm font-semibold text-danger";

  return (
    <div className="rise space-y-3.5">
      <button type="button" onClick={onBack} className="min-h-[44px] rounded-full bg-teal px-4 font-semibold text-primary-pale shadow active:scale-[0.98]">
        ‹ ခြင်းသို့ ပြန်ရန်
      </button>
      <h2 className="flex items-center gap-2 text-[16px] font-extrabold tracking-tight">
        <span className="primary-grad h-5 w-1 rounded-full" aria-hidden />Order တင်ရန် · {shop.name}
      </h2>

      {unavailableCartItems && (
        <p role="alert" data-testid="checkout-unavailable-items" className="rounded-xl bg-danger-soft px-3 py-2 text-sm font-semibold text-danger">
          ခြင်းထဲရှိ ပစ္စည်းတစ်ခု မရှိတော့ခြင်း၊ ကုန်သွားခြင်း သို့မဟုတ် Option ပြောင်းလဲသွားခြင်း ဖြစ်နိုင်ပါတယ်။ ခြင်းသို့ပြန်ပြီး ပစ္စည်းကို ဖယ်ရှား/ပြင်ဆင်ပေးပါ။
        </p>
      )}
      <section className="space-y-1.5 card-premium rounded-[16px] p-3" aria-label="Order အကျဉ်း">
        {state.cart.lines.map((line) => {
          const item = state.items.find((i) => i.id === line.itemId);
          if (!item) return null;
          return (
            <div key={`${line.itemId}-${line.option ?? ""}`} className="flex items-baseline justify-between gap-3 text-sm">
              <span>{item.name}{line.option ? ` (${line.option})` : ""} × {line.qty}{line.note ? <span className="block text-[13px] font-semibold text-teal">မှတ်ချက် · {line.note}</span> : null}</span>
              <span className="shrink-0 font-semibold">{formatMMK(unitPriceWithOption(item, line.option) * line.qty)}</span>
            </div>
          );
        })}
        <div className="flex items-baseline justify-between gap-3 border-t border-dashed border-primary/40 pt-1.5 text-sm text-ink/65">
          <span>ပို့ဆောင်ခ ({selectedWard.name})</span>
          <span data-testid="checkout-fee">{formatMMK(totals.deliveryFee)}</span>
        </div>
        <div className="flex items-baseline justify-between gap-3 text-[15px] font-extrabold">
          <span>စုစုပေါင်း</span>
          <span className="text-danger" data-testid="checkout-total">{formatMMK(totals.total)}</span>
        </div>
        {totals.etaMinutes !== null && (
          <p className="text-sm text-ink/65">
            ခန့်မှန်း <b className="text-teal">{totals.etaMinutes} မိနစ်</b> အတွင်း ရောက်ပါမယ်
            (ပြင်ဆင် {shop.prepMinutes} + ပို့ဆောင် {selectedWard.deliveryMinutes})
          </p>
        )}
      </section>

      {savedDefault && !savedDefaultWardValid && (
        <p role="alert" data-testid="checkout-stale-default-address" className="rounded-xl bg-danger-soft px-3 py-2 text-sm font-semibold text-danger">
          အဓိက သိမ်းထားသော လိပ်စာ၏ ရပ်ကွက်ကို မတွေ့တော့ပါ။ မှန်ကန်သော ရပ်ကွက်နှင့် လိပ်စာအသစ်ကို ရွေးပေးပါ။
        </p>
      )}
      <section className="space-y-3 card-premium rounded-[18px] p-4" aria-label="ပို့ရမည့်သူ အချက်အလက်">
        {customer.addresses.length > 0 && (
          <div>
            <span className="mb-1.5 block text-sm font-semibold tracking-wide text-ink/75">သိမ်းထားသော လိပ်စာ ရွေးရန်</span>
            <div className="flex flex-wrap gap-2">
              {customer.addresses.map((a) => isAddressWardValid(a.wardId, state.wards) ? (
                <Chip key={a.id} testId={`co-saved-${a.id}`} active={selectedAddressId === a.id}
                  onClick={() => {
                    setSelectedAddressId(a.id);
                    setAddress(a.address);
                    setLandmark(a.landmark);
                    setSaveAddress(false);
                    setState((st) => (st ? { ...st, selectedWardId: a.wardId } : st));
                  }}>
                  {a.label}{a.isDefault ? " · အဓိက" : ""}
                </Chip>
              ) : (
                <span key={a.id} data-testid={`co-saved-invalid-${a.id}`} className="rounded-full bg-danger-soft px-3.5 py-2 text-[13px] font-semibold text-danger">
                  {a.label} · ရပ်ကွက် မရှိတော့ပါ — Address ပြင်ရန်လိုအပ်
                </span>
              ))}
              <Chip testId="co-saved-new" active={selectedAddressId === null}
                onClick={() => { setSelectedAddressId(null); setAddress(""); setLandmark(""); setSaveAddress(true); }}>
                လိပ်စာ အသစ်
              </Chip>
            </div>
          </div>
        )}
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
                onClick={() => {
                  if (shouldResetAddressForWardChange(selectedWard.id, w.id)) {
                    // An address from another Ward must not be submitted with a new delivery fee/ETA.
                    setSelectedAddressId(null);
                    setAddress("");
                    setLandmark("");
                  }
                  setState((s) => (s ? { ...s, selectedWardId: w.id } : s));
                }}>
                {w.name} · {formatMMK(w.deliveryFee)}
              </Chip>
            ))}
          </div>
        </div>
        <Field label="လိပ်စာ">
          <input data-testid="co-address" value={address} onChange={(e) => { setAddress(e.target.value); setSelectedAddressId(null); }} className={inputCls} placeholder="လမ်း၊ အိမ်နံပါတ်" autoComplete="street-address" />
        </Field>
        {errors.address && <p role="alert" className={errCls}>{errors.address}</p>}
        <Field label="အနီးအနား အမှတ်အသား (မထည့်လည်းရ)">
          <input data-testid="co-landmark" value={landmark} onChange={(e) => setLandmark(e.target.value)} className={inputCls} placeholder="ဥပမာ — ဈေးအနီး၊ ကျောင်းရှေ့" />
        </Field>
        {selectedAddressId === null && (
          <div className="space-y-2">
            <button type="button" data-testid="co-save-address" aria-pressed={saveAddress}
              onClick={() => setSaveAddress(!saveAddress)}
              className="flex min-h-[48px] w-full items-center justify-between rounded-2xl bg-white/80 px-4 font-semibold ring-1 ring-primary/25 active:scale-[0.99]">
              ဒီလိပ်စာ သိမ်းထားမယ်
              <span className={`flex h-7 w-7 items-center justify-center rounded-full font-extrabold ${saveAddress ? "primary-grad text-primary-ink" : "bg-black/10 text-transparent"}`} aria-hidden>✓</span>
            </button>
            {saveAddress && (
              <Field label="လိပ်စာ အမည်">
                <input data-testid="co-address-label" value={addressLabel} onChange={(e) => setAddressLabel(e.target.value)} className={inputCls} placeholder="အိမ် / အလုပ်" />
              </Field>
            )}
          </div>
        )}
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
            className={`block w-full rounded-[14px] p-4 text-left transition active:scale-[0.995] ${
              payment === m ? "hero-dark text-white shadow-lg ring-2 ring-primary/60" : "card-premium text-ink"
            }`}
          >
            <span className="flex items-center justify-between gap-3">
              <span className="font-extrabold">{PAYMENT_LABELS[m]}</span>
              <span className={`flex h-7 w-7 items-center justify-center rounded-full font-extrabold ${payment === m ? "primary-grad text-primary-ink" : "bg-black/10 text-transparent"}`} aria-hidden>✓</span>
            </span>
            <span className={`mt-1 block text-sm ${payment === m ? "text-white/70" : "text-ink/60"}`}>{PAYMENT_NOTES[m]}</span>
          </button>
        ))}
      </section>

      <section className="space-y-1.5 rounded-[16px] bg-teal px-4 py-3 text-sm leading-relaxed text-white/85" aria-label="မတင်ခင် ပြန်စစ်ရန်" data-testid="checkout-review">
        <p className="font-extrabold text-primary-pale">မတင်ခင် ပြန်စစ်ပေးပါ</p>
        <p>{name.trim() || "နာမည် မထည့်ရသေး"} · {phone.trim() || "ဖုန်း မထည့်ရသေး"}</p>
        <p>{address.trim() || "လိပ်စာ မထည့်ရသေး"}{landmark.trim() ? ` (${landmark.trim()})` : ""} · {selectedWard.name}</p>
        <p>{PAYMENT_LABELS[payment]} · စုစုပေါင်း <b className="text-primary-pale">{formatMMK(totals.total)}</b>
          {totals.etaMinutes !== null ? ` · ခန့်မှန်း ${totals.etaMinutes} မိနစ်` : ""}</p>
      </section>

      <PrimaryBtn testId="checkout-submit" disabled={submitting || !totalsValid} onClick={submit}>
        {submitting ? "တင်နေပါသည်…" : `Order တင်မယ် · ${formatMMK(totals.total)}`}
      </PrimaryBtn>
      <p className="text-center text-sm leading-relaxed text-ink/55">
        ဆိုင်က {state.settings.acceptTimeoutMinutes} မိနစ်အတွင်း လက်မခံရင် order အလိုအလျောက် ပယ်သွားပါမယ်။
      </p>
    </div>
  );
}

/* --------------------------- Customer orders --------------------------- */

export function CustomerOrders({ state, focusOrderId, showToast, onCancel, onReorder, onBrowse }: {
  state: AppState;
  focusOrderId: string | null;
  showToast: (m: string) => void;
  onCancel: (order: Order) => void;
  onReorder: (order: Order) => void;
  onBrowse: () => void;
}) {
  const now = useNow(15000);
  const [cancelTarget, setCancelTarget] = useState<{ id: string; shopId: string } | null>(null);
  const [showAllDone, setShowAllDone] = useState(false);
  const groups = useMemo(() => groupCustomerOrders(state.orders), [state.orders]);
  const cancelOrder = cancelTarget ? findUniqueOrder(state.orders, cancelTarget.id, cancelTarget.shopId) : undefined;
  const total = groups.active.length + groups.done.length + groups.ended.length;

  async function copySummary(order: Order) {
    const ok = await copyToClipboard(orderSummaryText(order));
    showToast(ok ? `Order ${order.code} အကျဉ်း ကူးပြီးပါပြီ` : "ကူးလို့မရပါ — ထပ်ကြိုးစားကြည့်ပါ");
  }

  function actions(order: Order) {
    return (
      <div className="space-y-2">
        {isActiveOrder(order) && order.riderPhone && (
          <a href={`tel:${order.riderPhone}`} data-testid={`order-rider-call-btn-${order.id}`}
            className="flex min-h-[50px] items-center justify-center rounded-full bg-teal px-5 font-extrabold text-primary-pale shadow active:scale-[0.98]">
            Rider {order.riderName ?? ""} ကို ခေါ်ရန် · {order.riderPhone}
          </a>
        )}
        <div className="flex flex-wrap gap-2">
          {order.status === "pending" && (
            <button type="button" data-testid={`order-cancel-${order.id}`} onClick={() => setCancelTarget({ id: order.id, shopId: order.shopId })}
              className="min-h-[48px] flex-1 rounded-full bg-danger-soft px-4 font-bold text-danger ring-1 ring-danger/25 active:scale-[0.98]">
              Order ပယ်ရန်
            </button>
          )}
          <button type="button" data-testid={`order-copy-${order.id}`} onClick={() => void copySummary(order)}
            className="min-h-[48px] flex-1 rounded-full bg-white px-4 font-bold text-teal ring-1 ring-primary/35 active:scale-[0.98]">
            အကျဉ်း ကူးရန်
          </button>
          <button type="button" data-testid={`order-reorder-${order.id}`} onClick={() => onReorder(order)}
            className="primary-grad min-h-[48px] flex-1 rounded-full px-4 font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]">
            ပြန်မှာရန်
          </button>
        </div>
        {order.status === "ready" && (
          <p className="rounded-2xl bg-success-soft px-4 py-3 text-sm font-semibold leading-relaxed text-success ring-1 ring-success/25">
            အစားအစာ အသင့်ဖြစ်ပါပြီ။ Rider ပေးပြီးရင် ဒီနေရာမှာ rider နာမည်နဲ့ ဖုန်း ပေါ်လာပါမယ်။
          </p>
        )}
      </div>
    );
  }

  function section(title: string, orders: Order[], prominentFirst = false) {
    if (orders.length === 0) return null;
    return (
      <section aria-label={title} className="space-y-2">
        <h3 className="flex items-center gap-2 text-[14px] font-extrabold tracking-tight">
          <span className="primary-grad h-4 w-1 rounded-full" aria-hidden />
          {title}
          <span className="rounded-full bg-teal px-2 py-0.5 text-[11px] font-extrabold text-primary-pale">{orders.length}</span>
        </h3>
        {orders.map((order, idx) => {
          const left = etaMinutesLeft(order, now);
          const prominent = prominentFirst && idx === 0;
          return (
            <div key={`${order.shopId}:${order.id}:${idx}`} className={prominent ? "rounded-[18px] ring-2 ring-primary/70" : ""}>
              {prominent && (
                <p className={`rounded-t-[18px] px-4 py-2.5 text-sm font-extrabold ${left < 0 ? "bg-danger text-white" : "bg-teal text-primary-pale"}`}
                  data-testid="active-order-banner" role="status">
                  {STATUS_LABELS[order.status]} ·{" "}
                  {left >= 0
                    ? `ရောက်ရန် ခန့်မှန်း ${left} မိနစ် ကျန် (${formatClock(order.etaDeadline)} အတွင်း)`
                    : `သတ်မှတ်ချိန်ထက် ${-left} မိနစ် ကျော်နေပါတယ်`}
                </p>
              )}
              <OrderCard order={order} now={now} defaultOpen={order.id === focusOrderId || prominent} testIdSuffix={String(idx)}>
                {actions(order)}
              </OrderCard>
            </div>
          );
        })}
      </section>
    );
  }

  const visibleDone = showAllDone ? groups.done : groups.done.slice(0, 5);

  return (
    <div className="rise space-y-3.5">
      <h2 className="flex items-center gap-2 text-[16px] font-extrabold tracking-tight">
        <span className="primary-grad h-5 w-1 rounded-full" aria-hidden />မှာထားသော Order များ
      </h2>
      {total === 0 && (
        <>
          <EmptyState title="Order မရှိသေးပါ" body="ဆိုင်က အစားအစာ ရွေးပြီး order တင်လိုက်ပါ။" />
          <PrimaryBtn onClick={onBrowse}>ဆိုင်များ ကြည့်ရန်</PrimaryBtn>
        </>
      )}
      {section("ဆောင်ရွက်ဆဲ", groups.active, true)}
      {section("ပို့ဆောင်ပြီး", visibleDone)}
      {groups.done.length > 5 && (
        <button type="button" data-testid="orders-done-more" onClick={() => setShowAllDone(!showAllDone)}
          className="min-h-[44px] w-full rounded-full bg-white/85 text-sm font-extrabold text-teal shadow-sm ring-1 ring-primary/30 active:scale-[0.98]">
          {showAllDone ? "အနည်းငယ်သာ ပြရန်" : `နောက်ထပ် ${groups.done.length - 5} ခု ပြရန်`}
        </button>
      )}
      {section("ပယ်ပြီး / ငြင်းပြီး", groups.ended)}

      {cancelTarget && !cancelOrder && (
        <p role="alert" data-testid="order-cancel-ambiguous" className="rounded-xl bg-danger-soft px-3 py-2 text-sm font-semibold text-danger">
          Order အမှတ်အသားကို တစ်ခုတည်းအဖြစ် မသတ်မှတ်နိုင်ပါ။ လုံခြုံရေးအတွက် ပယ်ဖျက်မှုကို ရပ်ထားပါတယ်။
        </p>
      )}
      {cancelOrder && (
        <ConfirmDialog
          title="Order ပယ်မလား?"
          body={`${cancelOrder.code} ကို ပယ်လိုက်ပါမယ်။ ဆိုင်လက်ခံပြီးရင် ပယ်လို့မရတော့ပါ။`}
          confirmLabel="ပယ်မယ်"
          onCancel={() => setCancelTarget(null)}
          onConfirm={() => { setCancelTarget(null); onCancel(cancelOrder); }}
        />
      )}
    </div>
  );
}

/* ----------------------------- Owner orders ----------------------------- */

const REJECT_REASONS = ["ပစ္စည်းကုန်နေပါတယ်", "ဆိုင် အလုပ်များနေပါတယ်", "ဒီနေ့ ပိတ်တော့မှာပါ"];

/**
 * Section 1 owner orders: status-grouped tidy list (new first with a
 * live accept countdown), one primary action per state, prep-time
 * adjustment on accept, reject with reason, and a detail sheet with
 * call-customer + copy-summary. Card body and action buttons are
 * separate tap targets — tapping an action never opens the sheet.
 */
export function OwnerOrders({ state, shop, onAction, showToast }: {
  state: AppState; shop: Shop;
  onAction: (order: Order, action: OrderAction, reason?: string, prepExtraMinutes?: number) => void;
  showToast: (m: string) => void;
}) {
  const now = useNow(1000);
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [prepExtra, setPrepExtra] = useState<Record<string, number>>({});
  const [showAllDone, setShowAllDone] = useState(false);

  const groups = useMemo(() => groupOwnerOrders(state.orders, shop.id), [state.orders, shop.id]);
  const pendingCount = groups.find((g) => g.group === "new")?.orders.length ?? 0;
  const detail = detailId ? findOwnerOrder(state.orders, shop.id, detailId) : undefined;

  async function copySummary(order: Order) {
    const ok = await copyToClipboard(orderSummaryText(order));
    showToast(ok ? `Order ${order.code} အကျဉ်း ကူးပြီးပါပြီ` : "ကူးလို့မရပါ — ထပ်ကြိုးစားကြည့်ပါ");
  }

  function primaryAction(order: Order) {
    if (order.status === "pending") {
      const orderKey = `${order.shopId}:${order.id}`;
      const extra = prepExtra[orderKey] ?? 0;
      return (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5" aria-label="ပြင်ဆင်ချိန် ထပ်တိုးရန်">
            <span className="mr-0.5 text-[13px] font-semibold text-ink/55">ပြင်ဆင်ချိန်</span>
            {PREP_EXTRA_CHOICES.map((m) => (
              <button key={m} type="button" data-testid={`prep-extra-${order.id}-${m}`}
                aria-pressed={extra === m}
                onClick={() => setPrepExtra((p) => ({ ...p, [orderKey]: m }))}
                className={`min-h-[44px] rounded-full px-3 text-[13px] font-extrabold transition active:scale-[0.97] ${extra === m ? "primary-grad text-primary-ink shadow-primary ring-1 ring-primary/60" : "bg-white/85 text-ink/65 ring-1 ring-primary/25"}`}>
                {m === 0 ? "ပုံမှန်" : `+${m} မိနစ်`}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <button type="button" data-testid={`order-accept-${order.id}`}
              onClick={() => onAction(order, "accept", undefined, extra)}
              className="primary-grad min-h-[48px] rounded-full font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]">
              လက်ခံမယ်{extra > 0 ? ` (+${extra} မိနစ်)` : ""}
            </button>
            <button type="button" data-testid={`order-reject-${order.id}`}
              onClick={() => { setRejectId(order.id); setRejectReason(""); }}
              className="min-h-[48px] rounded-full px-5 font-bold text-ink/55 ring-1 ring-black/10 active:scale-[0.98]">
              ငြင်းမယ်
            </button>
          </div>
        </div>
      );
    }
    if (order.status === "accepted") {
      return (
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <button type="button" data-testid={`order-preparing-${order.id}`} onClick={() => onAction(order, "preparing")}
            className="primary-grad min-h-[48px] rounded-full font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]">
            ပြင်ဆင်စမယ်
          </button>
          <button type="button" data-testid={`order-ready-${order.id}`} onClick={() => onAction(order, "ready")}
            className="min-h-[48px] rounded-full px-4 font-bold text-teal ring-1 ring-primary/35 active:scale-[0.98]">
            အသင့်ဖြစ်ပြီ
          </button>
        </div>
      );
    }
    if (order.status === "preparing") {
      return (
        <button type="button" data-testid={`order-ready-${order.id}`} onClick={() => onAction(order, "ready")}
          className="primary-grad min-h-[48px] w-full rounded-full font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]">
          ယူရန် အသင့်ဖြစ်ပြီ
        </button>
      );
    }
    return null;
  }

  function stateNote(order: Order) {
    const note = "text-[13px] font-semibold leading-relaxed text-ink/60";
    switch (order.status) {
      case "ready":
        return <p className={note}>အသင့်ဖြစ်ပြီ — Admin က rider ပေးဖို့ စောင့်နေပါတယ်။</p>;
      case "assigned":
        return <p className={note}>Rider {order.riderName ?? ""}{order.riderPhone ? ` · ${order.riderPhone}` : ""} လာယူပါမယ်။</p>;
      case "picked_up":
        return <p className={note}>Rider {order.riderName ?? ""} ယူသွားပြီး — ပို့ဆောင်နေပါတယ်။</p>;
      case "delivery_failed":
        return <p className="text-[13px] font-semibold leading-relaxed text-danger">ပို့လို့မရခဲ့ပါ — {order.deliveryFailReason ?? ""} Admin က ပြန်စီစဉ်ပါမယ်။</p>;
      case "delivered":
        return <p className={note}>ပို့ဆောင်ပြီး{order.deliveredAt ? ` · ${formatClock(order.deliveredAt)}` : ""}{order.riderName ? ` · ${order.riderName}` : ""}။</p>;
      case "rejected": case "cancelled":
        return order.endReason
          ? <p className="text-[13px] font-semibold leading-relaxed text-danger">{order.endReason}</p>
          : null;
      default:
        return null;
    }
  }

  function orderCard(order: Order, index: number) {
    const overdue = isOverdue(order, now);
    const left = acceptSecondsLeft(order, now);
    return (
      <article key={`${shop.id}:${order.id}:${index}`} data-testid={`order-${order.id}-${index}`}
        className={`card-premium overflow-hidden rounded-[16px] ${overdue ? "ring-2 ring-danger/60" : ""}`}>
        <button type="button" data-testid={`owner-order-open-${order.id}-${index}`}
          onClick={() => setDetailId(order.id)}
          className="block w-full p-3 text-left active:bg-primary-soft/40" aria-label={`${order.code} အသေးစိတ် ကြည့်ရန်`}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-extrabold leading-normal tracking-tight">
                {order.customerName}
                {order.isDemo && <span className="ml-2 rounded-full bg-primary-soft px-2 py-0.5 text-xs font-bold text-primary ring-1 ring-primary/30">နမူနာ</span>}
              </h3>
              <p className="mt-0.5 text-[13px] font-semibold text-ink/55">
                {order.code} · {formatClock(order.placedAt)} · {order.wardName}
              </p>
              <p className="mt-1 truncate text-sm text-ink/70">
                {order.items.map((i) => `${i.name}${i.option ? ` (${i.option})` : ""} × ${i.qty}`).join(" · ")}
              </p>
              <p className="mt-1 text-sm text-ink/65">
                {PAYMENT_LABELS[order.paymentMethod]} · <b className="whitespace-nowrap text-danger">{formatMMK(order.total)}</b>
                {order.prepExtraMinutes ? <span className="font-semibold text-teal"> · ပြင်ဆင် +{order.prepExtraMinutes} မိနစ်</span> : null}
              </p>
              {order.status === "pending" && (
                <p className={`mt-1 text-sm font-extrabold ${left <= 120 ? "text-danger" : "text-teal"}`}
                  data-testid={`accept-countdown-${order.id}`}>
                  လက်ခံရန် {formatCountdown(left)} ကျန်
                  <span className="font-semibold text-ink/55"> · ရောက်ရမည် {formatClock(order.etaDeadline)} အတွင်း</span>
                </p>
              )}
              {order.status !== "pending" && isActiveOrder(order) && (
                <p className={`mt-1 text-sm font-bold ${overdue ? "text-danger" : "text-teal"}`}>
                  ရောက်ရမည့်အချိန် {formatClock(order.etaDeadline)} အတွင်း{overdue ? " · အချိန်ကျော်နေသည်" : ""}
                </p>
              )}
            </div>
            <StatusPill order={order} now={now} />
          </div>
        </button>
        {(primaryAction(order) || stateNote(order)) && (
          <div className="space-y-2 border-t border-primary/15 px-3 pb-3 pt-2.5">
            {primaryAction(order)}
            {stateNote(order)}
          </div>
        )}
      </article>
    );
  }

  return (
    <div className="space-y-3.5">
      {pendingCount > 0 && (
        <p className="rounded-[14px] bg-teal px-3.5 py-2.5 text-sm font-extrabold text-primary-pale" role="alert" data-testid="owner-pending-alert">
          ● Order အသစ် {pendingCount} ခု လက်ခံရန် စောင့်နေပါတယ်
        </p>
      )}
      {groups.length === 0 && (
        <EmptyState title="Order မရှိသေးပါ" body="Customer မှာလာရင် ဒီနေရာမှာ ပေါ်လာပါမယ်။ ဆိုင် ဖွင့်ထားဖို့ မမေ့ပါနဲ့။" />
      )}
      {groups.map(({ group, orders }) => {
        const visible = group === "done" && !showAllDone ? orders.slice(0, 5) : orders;
        return (
          <section key={group} aria-label={OWNER_GROUP_LABELS[group]} className="space-y-2">
            <h3 className="flex items-center gap-2 text-[14px] font-extrabold tracking-tight">
              <span className="primary-grad h-4 w-1 rounded-full" aria-hidden />
              {OWNER_GROUP_LABELS[group]}
              <span className="rounded-full bg-teal px-2 py-0.5 text-[11px] font-extrabold text-primary-pale">{orders.length}</span>
            </h3>
            {visible.map((order, index) => orderCard(order, index))}
            {group === "done" && orders.length > 5 && (
              <button type="button" data-testid="owner-done-more" onClick={() => setShowAllDone(!showAllDone)}
                className="min-h-[44px] w-full rounded-full bg-white/85 text-sm font-extrabold text-teal shadow-sm ring-1 ring-primary/30 active:scale-[0.98]">
                {showAllDone ? "အနည်းငယ်သာ ပြရန်" : `နောက်ထပ် ${orders.length - 5} ခု ပြရန်`}
              </button>
            )}
          </section>
        );
      })}

      {detail && (
        <Sheet title={`Order ${detail.code}`} onClose={() => setDetailId(null)}>
          <div className="space-y-3.5" data-testid="owner-order-detail">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-extrabold leading-normal">{detail.customerName}</p>
                <p className="text-[13px] font-semibold text-ink/55">
                  တင်ချိန် {formatClock(detail.placedAt)} · ရောက်ရမည် {formatClock(detail.etaDeadline)} အတွင်း
                  {detail.prepExtraMinutes ? ` · ပြင်ဆင် +${detail.prepExtraMinutes} မိနစ်` : ""}
                </p>
              </div>
              <StatusPill order={detail} now={now} />
            </div>

            <div className="space-y-1.5 rounded-2xl bg-white/70 px-4 py-3 ring-1 ring-primary/20">
              {detail.items.map((i, idx) => (
                <div key={idx} className="flex items-baseline justify-between gap-3 text-sm">
                  <span>{i.name}{i.option ? ` (${i.option})` : ""} × {i.qty}</span>
                  <span className="shrink-0 font-semibold">{formatMMK(i.unitPrice * i.qty)}</span>
                </div>
              ))}
              <div className="flex items-baseline justify-between gap-3 border-t border-dashed border-primary/40 pt-1.5 text-sm text-ink/65">
                <span>ပို့ဆောင်ခ ({detail.wardName})</span>
                <span>{formatMMK(detail.deliveryFee)}</span>
              </div>
              <div className="flex items-baseline justify-between gap-3 font-extrabold">
                <span>စုစုပေါင်း</span>
                <span className="text-danger">{formatMMK(detail.total)}</span>
              </div>
              <p className="text-sm text-ink/65">ငွေချေပုံ · {PAYMENT_LABELS[detail.paymentMethod]}</p>
            </div>

            <div className="space-y-1 text-sm leading-relaxed text-ink/70">
              <p><b className="text-ink">ဖုန်း:</b> {detail.phone}</p>
              <p><b className="text-ink">လိပ်စာ:</b> {detail.address}{detail.landmark ? ` (${detail.landmark})` : ""} · {detail.wardName}</p>
              {detail.note && <p><b className="text-ink">မှတ်ချက်:</b> {detail.note}</p>}
              {detail.riderName && <p><b className="text-ink">Rider:</b> {detail.riderName}{detail.riderPhone ? ` · ${detail.riderPhone}` : ""}</p>}
            </div>

            <OrderTimeline order={detail} />
            {stateNote(detail)}

            <div className="grid grid-cols-2 gap-2">
              <a href={`tel:${detail.phone}`} data-testid="owner-order-call"
                className="flex min-h-[48px] items-center justify-center rounded-full bg-teal font-extrabold text-primary-pale shadow active:scale-[0.98]">
                Customer ကို ခေါ်ရန်
              </a>
              <button type="button" data-testid="owner-order-copy" onClick={() => void copySummary(detail)}
                className="min-h-[48px] rounded-full bg-white font-extrabold text-teal ring-1 ring-primary/35 active:scale-[0.98]">
                အကျဉ်း ကူးရန်
              </button>
            </div>
            {primaryAction(detail)}
          </div>
        </Sheet>
      )}

      {rejectId && (
        <Sheet title="Order ငြင်းမလား?" onClose={() => setRejectId(null)}>
          <div className="space-y-3">
            <p className="text-sm leading-relaxed text-ink/65">အကြောင်းရင်း ရွေးပေးရင် customer က မြင်ရပါမယ်။</p>
            <div className="flex flex-wrap gap-2">
              {REJECT_REASONS.map((r) => (
                <Chip key={r} active={rejectReason === r} onClick={() => setRejectReason(r)}>{r}</Chip>
              ))}
            </div>
            <Field label="အခြား အကြောင်းရင်း (မထည့်လည်းရ)">
              <input data-testid="reject-reason" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)}
                className={inputCls} placeholder="အကြောင်းရင်း ရေးပေးပါ" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <button type="button" onClick={() => setRejectId(null)} className="min-h-[48px] rounded-2xl bg-white font-semibold ring-1 ring-primary/30 active:scale-[0.98]">
                မငြင်းတော့ပါ
              </button>
              <button type="button" data-testid="reject-confirm"
                onClick={() => {
                  const order = findOwnerOrder(state.orders, shop.id, rejectId);
                  setRejectId(null);
                  setDetailId(null);
                  if (!order) {
                    showToast("Order ကို တစ်ခုတည်းအဖြစ် မသတ်မှတ်နိုင်ပါ — လုပ်ဆောင်ချက်ကို ရပ်ထားပါတယ်");
                    return;
                  }
                  onAction(order, "reject", rejectReason);
                }}
                className="min-h-[48px] rounded-2xl bg-danger font-extrabold text-white shadow active:scale-[0.98]">
                ငြင်းမယ်
              </button>
            </div>
          </div>
        </Sheet>
      )}
    </div>
  );
}

/* ----------------------------- Admin orders ----------------------------- */

type AdminStatusFilter = "all" | "active" | "overdue" | "unassigned-ready" | OrderStatus;

/** Assign / reassign / unassign a rider, plus failed-delivery handling. */
export function AssignControls({ state, setState, showToast, order }: {
  state: AppState; setState: SetState; showToast: (m: string) => void; order: Order;
}) {
  const [selectedRiderId, setSelectedRiderId] = useState<string>(order.riderId ?? "");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const activeRiders = state.riders.filter((rider) => isRiderOnline(rider) && findUniqueRider(state.riders, rider.id) === rider);

  if (!findUniqueOrder(state.orders, order.id, order.shopId)) {
    return (
      <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm font-semibold text-danger" role="alert"
        data-testid={`assign-ambiguous-${order.shopId}-${order.id}`}>
        Order အမှတ်အသား မရှင်းလင်းပါ။ လုံခြုံရေးအတွက် Rider ခန့်အပ်မှုကို ပိတ်ထားပါတယ်။
      </p>
    );
  }
  if (!canAssignRider(order)) return null;

  function apply(update: (current: Order, currentState: AppState) => Order | null) {
    // Preflight against the latest rendered snapshot so stale/invalid actions
    // receive explicit feedback. The functional update below still revalidates
    // against React's latest queued state before committing.
    const preflight = mutateOrder(state.orders, order.id, order.shopId, (current) => update(current, state));
    if (!preflight.ok) {
      showToast("Order အခြေအနေ ပြောင်းလဲသွားပါပြီ — ပြန်စစ်ပြီး ထပ်လုပ်ပေးပါ");
      return;
    }
    setState((st) => {
      if (!st) return st;
      const result = mutateOrder(st.orders, order.id, order.shopId, (current) => update(current, st));
      return result.ok ? { ...st, orders: result.orders } : st;
    });
  }

  function doAssign() {
    const rider = findUniqueRider(state.riders, selectedRiderId);
    if (!rider) { showToast("Rider အရင် ရွေးပေးပါ"); return; }
    apply((current, latestState) => {
      const latestRider = findUniqueRider(latestState.riders, rider.id);
      if (!latestRider) return null;
      const result = assignRider(current, latestRider);
      return result.ok ? result.order : null;
    });
  }

  function doUnassign() {
    apply((current) => {
      const result = unassignRider(current);
      return result.ok ? result.order : null;
    });
  }

  function doAdminCancel() {
    if (!cancelReason.trim()) {
      showToast("ပယ်တဲ့ အကြောင်းရင်း ရေးပေးပါ");
      return;
    }
    const validation = adminCancelFailed(order, cancelReason);
    if (!validation.ok) {
      showToast("ဒီ order ကို ပယ်လို့မရပါ — Pickup/Custody အခြေအနေကို စစ်ပါ");
      return;
    }
    apply((current) => {
      const result = adminCancelFailed(current, cancelReason);
      return result.ok ? result.order : null;
    });
  }

  return (
    <div className="space-y-2.5 border-t border-primary/20 pt-3" data-testid={`assign-${order.id}`}>
      {order.status === "delivery_failed" && (
        <p className="text-sm font-extrabold leading-relaxed text-danger" role="alert">
          ပို့လို့မရခဲ့ပါ — {order.deliveryFailReason ?? ""} ပြန်ပို့ခိုင်းမလား၊ ပယ်မလား ဆုံးဖြတ်ပေးပါ။
        </p>
      )}
      <p className="text-sm font-extrabold">
        {order.riderId
          ? <>Rider · {order.riderName}{order.riderPhone ? ` · ${order.riderPhone}` : ""}</>
          : order.status === "ready"
            ? "Rider မပေးရသေးပါ — ပေးပေးပါ"
            : "Rider ကြိုပေးထားလို့ရပါတယ် (ဆိုင် ပြင်ဆင်နေတုန်း)"}
      </p>
      {activeRiders.length === 0 ? (
        <p className="text-sm leading-relaxed text-ink/65">
          ပို့ဆောင်နေတဲ့ rider မရှိပါ။ စီမံခန့်ခွဲ → Rider မှာ rider ထည့်/ဖွင့်ပေးပါ။
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2" aria-label="Rider ရွေးရန်">
            {activeRiders.map((r) => (
              <Chip key={r.id} testId={`assign-rider-${order.id}-${r.id}`}
                active={selectedRiderId === r.id} onClick={() => setSelectedRiderId(r.id)}>
                {r.name}
              </Chip>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" data-testid={`assign-confirm-${order.id}`} onClick={doAssign}
              className="primary-grad min-h-[48px] flex-1 rounded-full px-4 font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]">
              {order.status === "delivery_failed" ? "ပြန်ပို့ခိုင်းမယ်" : order.riderId ? "Rider ပြောင်းပေးမယ်" : "Rider ပေးမယ်"}
            </button>
            {order.riderId && (
              <button type="button" data-testid={`assign-unassign-${order.id}`} onClick={doUnassign}
                className="min-h-[48px] flex-1 rounded-full bg-white px-4 font-bold text-teal ring-1 ring-primary/35 active:scale-[0.98]">
                Rider ဖြုတ်မယ်
              </button>
            )}
          </div>
        </>
      )}
      {order.status === "delivery_failed" && (
        <button type="button" data-testid={`admin-cancel-${order.id}`}
          onClick={() => { setCancelReason(""); setCancelOpen(true); }}
          className="min-h-[44px] rounded-full px-3 text-sm font-semibold text-ink/45 active:scale-[0.98]">
          Order ပယ်မယ် (အကြောင်းရင်းနဲ့)
        </button>
      )}

      {cancelOpen && (
        <Sheet title="Order ပယ်ရန်" onClose={() => setCancelOpen(false)}>
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {["Customer နဲ့ ဆက်သွယ်လို့မရပါ", "လိပ်စာ မှားနေပါတယ်", "Customer က ပယ်ခိုင်းပါတယ်"].map((r) => (
                <Chip key={r} active={cancelReason === r} onClick={() => setCancelReason(r)}>{r}</Chip>
              ))}
            </div>
            <Field label="အကြောင်းရင်း (customer မြင်ရပါမယ်)">
              <input data-testid="admin-cancel-reason" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)}
                className={inputCls} placeholder="အကြောင်းရင်း ရေးပေးပါ" />
            </Field>
            <button type="button" data-testid="admin-cancel-confirm" onClick={doAdminCancel}
              className="min-h-[50px] w-full rounded-2xl bg-danger font-extrabold text-white shadow active:scale-[0.98]">
              ပယ်မယ်
            </button>
          </div>
        </Sheet>
      )}
    </div>
  );
}

export function AdminOrders({ state, setState, showToast }: {
  state: AppState; setState: SetState; showToast: (m: string) => void;
}) {
  const now = useNow();
  const [status, setStatus] = useState<AdminStatusFilter>("all");
  const [wardId, setWardId] = useState<string>("all");
  const [shopId, setShopId] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [datePreset, setDatePreset] = useState<"today" | "7" | "all" | "custom">("all");
  const [fromValue, setFromValue] = useState("");
  const [toValue, setToValue] = useState("");
  const [bulkMode, setBulkMode] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkRiderId, setBulkRiderId] = useState("");

  const parseDay = (v: string) => {
    const [y, m, d] = v.split("-").map(Number);
    return y && m && d ? new Date(y, m - 1, d, 12).getTime() : null;
  };
  const fromTs = datePreset === "today" ? now
    : datePreset === "7" ? now - 6 * 24 * 3600_000
    : datePreset === "custom" ? parseDay(fromValue) : null;
  const toTs = datePreset === "custom" ? parseDay(toValue) : datePreset === "all" ? null : now;

  const orders = useMemo(
    () => filterByDateRange(filterOrders(state.orders, { status, wardId, shopId, query }, now), fromTs, toTs),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.orders, status, wardId, shopId, query, now, datePreset, fromValue, toValue],
  );
  const groups = useMemo(() => groupAdminOrders(orders, now), [orders, now]);
  const pendingCount = state.orders.filter((o) => o.status === "pending").length;
  const overdueCount = state.orders.filter((o) => isOverdue(o, now)).length;
  const activeCount = state.orders.filter(isActiveOrder).length;
  const unassignedReadyCount = state.orders.filter(isUnassignedReady).length;
  const failedCount = state.orders.filter((o) => o.status === "delivery_failed").length;
  // Bulk assignment uses Order IDs only, so ambiguous duplicate IDs must never be selectable.
  const assignable = orders.filter((o) =>
    canAssignRider(o) && state.orders.filter((candidate) => candidate.id === o.id).length === 1);
  const activeRiders = state.riders.filter((rider) =>
    isRiderOnline(rider) && findUniqueRider(state.riders, rider.id) === rider);

  const statusChips: [AdminStatusFilter, string][] = [
    ["all", "အားလုံး"],
    ["active", `ဆောင်ရွက်ဆဲ (${activeCount})`],
    ["pending", `စောင့်နေသည် (${pendingCount})`],
    ["unassigned-ready", `Rider မပေးရသေး (${unassignedReadyCount})`],
    ["assigned", "Rider ပေးပြီး"],
    ["picked_up", "ပို့ဆောင်နေသည်"],
    ["delivery_failed", `ပို့လို့မရခဲ့ (${failedCount})`],
    ["delivered", "ပို့ဆောင်ပြီး"],
    ["overdue", `အချိန်ကျော် (${overdueCount})`],
    ["rejected", "ငြင်းထားသည်"],
    ["cancelled", "ပယ်ထားသည်"],
  ];
  const extraFilters = (wardId !== "all" ? 1 : 0) + (shopId !== "all" ? 1 : 0) + (datePreset !== "all" ? 1 : 0);

  function doBulkAssign() {
    if (!findUniqueRider(state.riders, bulkRiderId)) {
      showToast("Rider အရင် ရွေးပေးပါ");
      return;
    }
    const visibleSelected = selected.filter((id) => assignable.some((order) => order.id === id));
    if (visibleSelected.length === 0) {
      showToast("လက်ရှိစာရင်းထဲက Order အရင် ရွေးပေးပါ");
      return;
    }
    // Re-resolve the rider and recompute against the latest state to avoid overwriting
    // concurrent order/rider changes with a stale render snapshot.
    setState((st) => {
      if (!st) return st;
      const latestRider = findUniqueRider(st.riders, bulkRiderId);
      if (!latestRider || !isRiderOnline(latestRider)) return st;
      const result = bulkAssignRider(st.orders, visibleSelected, latestRider);
      return result.assigned > 0 ? { ...st, orders: result.orders } : st;
    });
    setSelected([]);
    setBulkMode(false);
    showToast("နောက်ဆုံးအခြေအနေကို ပြန်စစ်ပြီး ခန့်အပ်နိုင်တဲ့ Order များကိုသာ ပြင်ဆင်ထားပါတယ်။");
  }

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input data-testid="admin-order-search" value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="Code၊ ဖုန်း၊ နာမည် ရှာရန်" className={inputCls} type="search" aria-label="Order ရှာရန်" />
        <button type="button" data-testid="admin-filter-open" onClick={() => setFilterOpen(true)}
          className={`min-h-[48px] shrink-0 rounded-full px-4 text-sm font-extrabold ring-1 transition active:scale-[0.98] ${extraFilters ? "primary-grad text-primary-ink shadow-primary ring-primary/50" : "bg-white/70 text-teal ring-primary/35"}`}>
          စစ်ထုတ်ရန်{extraFilters ? ` (${extraFilters})` : ""}
        </button>
      </div>
      <div className="no-scrollbar -mx-3.5 flex gap-1.5 overflow-x-auto px-3.5 pb-1" aria-label="အခြေအနေ စစ်ထုတ်ရန်">
        {statusChips.map(([value, label]) => (
          <Chip key={value} testId={`admin-status-${value}`} active={status === value} onClick={() => setStatus(value)}>{label}</Chip>
        ))}
      </div>

      {assignable.length > 0 && (
        <button type="button" data-testid="admin-bulk-toggle" aria-pressed={bulkMode}
          onClick={() => { setBulkMode(!bulkMode); setSelected([]); }}
          className={`min-h-[46px] w-full rounded-full text-sm font-extrabold ring-1 transition active:scale-[0.98] ${bulkMode ? "bg-teal text-primary-pale ring-teal" : "bg-white/70 text-teal ring-primary/35"}`}>
          {bulkMode ? "အစုလိုက် ပေးတာ ပိတ်ရန်" : `အစုလိုက် Rider ပေးရန် (ပေးလို့ရတာ ${assignable.length} ခု)`}
        </button>
      )}
      {bulkMode && (
        <section className="card-premium space-y-2.5 rounded-[16px] p-3.5" aria-label="အစုလိုက် Rider ပေးရန်" data-testid="admin-bulk-panel">
          <p className="text-sm font-extrabold">Order ရွေးပါ ({selected.length} ခု ရွေးထား)</p>
          <div className="flex flex-wrap gap-1.5">
            {assignable.map((o) => (
              <Chip key={o.id} testId={`bulk-order-${o.id}`} active={selected.includes(o.id)}
                onClick={() => setSelected((current) => current.includes(o.id) ? current.filter((x) => x !== o.id) : [...current, o.id])}>
                {o.code} · {o.shopName}
              </Chip>
            ))}
          </div>
          <p className="text-sm font-extrabold">Rider ရွေးပါ</p>
          {activeRiders.length === 0 ? (
            <p className="text-sm text-ink/65">ပို့ဆောင်နေတဲ့ rider မရှိပါ။ Rider tab မှာ ထည့်/ဖွင့်ပေးပါ။</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {activeRiders.map((r) => (
                <Chip key={r.id} testId={`bulk-rider-${r.id}`} active={bulkRiderId === r.id} onClick={() => setBulkRiderId(r.id)}>
                  {r.name}
                </Chip>
              ))}
            </div>
          )}
          <button type="button" data-testid="bulk-assign-confirm" onClick={doBulkAssign}
            className="primary-grad min-h-[50px] w-full rounded-full font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]">
            ရွေးထားတဲ့ order တွေ ပေးမယ်
          </button>
        </section>
      )}

      {filterOpen && (
        <Sheet title="စစ်ထုတ်ရန်" onClose={() => setFilterOpen(false)}>
          <div className="space-y-4">
            <div>
              <p className="mb-2 text-sm font-extrabold">နေ့ရက်</p>
              <div className="flex flex-wrap gap-1.5">
                {([["all", "အားလုံး"], ["today", "ဒီနေ့"], ["7", "နောက်ဆုံး ၇ ရက်"], ["custom", "ကိုယ်တိုင်"]] as const).map(([v, label]) => (
                  <Chip key={v} testId={`admin-date-${v}`} active={datePreset === v} onClick={() => setDatePreset(v)}>{label}</Chip>
                ))}
              </div>
              {datePreset === "custom" && (
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Field label="စသည့်နေ့">
                    <input data-testid="admin-date-from" type="date" value={fromValue}
                      onChange={(e) => setFromValue(e.target.value)} className={inputCls} />
                  </Field>
                  <Field label="ဆုံးသည့်နေ့">
                    <input data-testid="admin-date-to" type="date" value={toValue}
                      onChange={(e) => setToValue(e.target.value)} className={inputCls} />
                  </Field>
                </div>
              )}
            </div>
            <div>
              <p className="mb-2 text-sm font-extrabold">ရပ်ကွက်</p>
              <div className="flex flex-wrap gap-1.5">
                <Chip testId="admin-ward-all" active={wardId === "all"} onClick={() => setWardId("all")}>အားလုံး</Chip>
                {state.wards.map((w) => (
                  <Chip key={w.id} testId={`admin-ward-${w.id}`} active={wardId === w.id} onClick={() => setWardId(w.id)}>{w.name}</Chip>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-2 text-sm font-extrabold">ဆိုင်</p>
              <div className="flex flex-wrap gap-1.5">
                <Chip testId="admin-shop-all" active={shopId === "all"} onClick={() => setShopId("all")}>အားလုံး</Chip>
                {state.shops.map((sh) => (
                  <Chip key={sh.id} testId={`admin-shop-filter-${sh.id}`} active={shopId === sh.id} onClick={() => setShopId(sh.id)}>{sh.name}</Chip>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => { setWardId("all"); setShopId("all"); setDatePreset("all"); }}
                className="min-h-[48px] rounded-full font-bold text-ink/55 ring-1 ring-black/10 active:scale-[0.98]">
                ရှင်းရန်
              </button>
              <button type="button" data-testid="admin-filter-done" onClick={() => setFilterOpen(false)}
                className="primary-grad min-h-[48px] rounded-full font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]">
                ပြီးပြီ
              </button>
            </div>
          </div>
        </Sheet>
      )}

      {orders.length === 0 && (
        <EmptyState title="Order မတွေ့ပါ" body="ရွေးထားတဲ့ စစ်ထုတ်မှုနဲ့ ကိုက်ညီတဲ့ order မရှိပါ။" />
      )}
      {groups.map((g) => (
        <div key={g.group} className="space-y-2.5">
          <h3 className={`flex items-center gap-2 text-sm font-extrabold ${g.group === "attention" ? "text-danger" : "text-ink/70"}`}>
            <span className={`h-4 w-1 rounded-full ${g.group === "attention" ? "bg-danger" : "primary-grad"}`} aria-hidden />
            {g.label} ({g.orders.length})
          </h3>
          {g.orders.map((order, index) => (
            <OrderCard key={`${order.shopId}:${order.id}:${index}`} order={order} now={now} showCustomer testIdSuffix={String(index)}
              defaultOpen={order.status === "delivery_failed" || isUnassignedReady(order)}>
              <AdminOrderActions state={state} setState={setState} showToast={showToast} order={order} />
              <AssignControls state={state} setState={setState} showToast={showToast} order={order} />
            </OrderCard>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Call customer/shop/rider, copy summary, admin-cancel (any active
 *  order except picked-up; failed orders keep their own cancel path). */
function AdminOrderActions({ state, setState, showToast, order }: {
  state: AppState; setState: SetState; showToast: (m: string) => void; order: Order;
}) {
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState("");
  const shop = state.shops.find((s) => s.id === order.shopId);
  const btn = "flex min-h-[44px] flex-1 items-center justify-center rounded-full bg-teal-soft px-3 text-sm font-extrabold text-teal ring-1 ring-primary/30 active:scale-[0.98]";

  async function copySummary() {
    const ok = await copyToClipboard(orderSummaryText(order));
    showToast(ok ? "Order အကျဉ်း ကူးပြီးပါပြီ" : "ကူးလို့မရပါ");
  }

  function doCancel() {
    if (!reason.trim()) {
      showToast("ပယ်တဲ့ အကြောင်းရင်း ရေးပေးပါ");
      return;
    }
    const validation = adminCancelOrder(order, reason);
    if (!validation.ok) {
      showToast("ဒီအခြေအနေမှာ ပယ်လို့မရပါ — Order အခြေအနေကို ပြန်စစ်ပါ");
      return;
    }
    setState((st) => {
      if (!st) return st;
      const result = mutateOrder(st.orders, order.id, order.shopId, (current) => {
        const latest = adminCancelOrder(current, reason);
        return latest.ok ? latest.order : null;
      });
      return result.ok ? { ...st, orders: result.orders } : st;
    });
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        <a href={`tel:${order.phone}`} data-testid={`admin-call-customer-${order.id}`} className={btn}>Customer ဆက်ရန်</a>
        {shop?.phone && (
          <a href={`tel:${shop.phone}`} data-testid={`admin-call-shop-${order.id}`} className={btn}>ဆိုင် ဆက်ရန်</a>
        )}
        {order.riderPhone && (
          <a href={`tel:${order.riderPhone}`} data-testid={`admin-call-rider-${order.id}`} className={btn}>Rider ဆက်ရန်</a>
        )}
        <button type="button" data-testid={`admin-copy-${order.id}`} onClick={copySummary}
          className="flex min-h-[44px] flex-1 items-center justify-center rounded-full bg-white px-3 text-sm font-extrabold text-teal ring-1 ring-primary/35 active:scale-[0.98]">
          အကျဉ်း ကူးရန်
        </button>
      </div>
      {canAdminCancel(order) && order.status !== "delivery_failed" && (
        <button type="button" data-testid={`admin-cancel-open-${order.id}`}
          onClick={() => { setReason(""); setCancelOpen(true); }}
          className="min-h-[44px] rounded-full px-3 text-sm font-semibold text-ink/45 active:scale-[0.98]">
          Admin အနေနဲ့ Order ပယ်မယ် (အကြောင်းရင်းနဲ့)
        </button>
      )}
      {cancelOpen && canAdminCancel(order) && order.status !== "delivery_failed" && (
        <Sheet title="Order ပယ်ရန်" onClose={() => setCancelOpen(false)}>
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {["ဆိုင် ပိတ်သွားပါတယ်", "Customer နဲ့ ဆက်သွယ်လို့မရပါ", "Customer က ပယ်ခိုင်းပါတယ်"].map((r) => (
                <Chip key={r} active={reason === r} onClick={() => setReason(r)}>{r}</Chip>
              ))}
            </div>
            <Field label="အကြောင်းရင်း (customer မြင်ရပါမယ်)">
              <input data-testid="admin-cancel-reason-2" value={reason} onChange={(e) => setReason(e.target.value)}
                className={inputCls} placeholder="အကြောင်းရင်း ရေးပေးပါ" />
            </Field>
            <button type="button" data-testid="admin-cancel-confirm-2" onClick={doCancel}
              className="min-h-[50px] w-full rounded-full bg-danger font-extrabold text-white shadow active:scale-[0.98]">
              ပယ်မယ်
            </button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
