"use client";
import React, { useMemo, useState } from "react";
import type { AppState, Order, Rider } from "@/lib/types";
import { formatMMK, uid } from "@/lib/logic";
import { PAYMENT_LABELS, STATUS_LABELS, isOverdue, isValidMyanmarPhone, normalizePhone, replaceOrder } from "@/lib/order-logic";
import {
  FAIL_REASONS, amountToCollect, dayLabel, deliverOrder, failDelivery,
  pickupOrder, riderActiveDeliveries, riderDaySummary, settlementCsv,
  settlementForDay, settlementText,
} from "@/lib/rider-logic";
import { Chip, ConfirmDialog, EmptyState, Field, PrimaryBtn, Sheet, Toggle, inputCls } from "./ui";
import { settlementMarkKey, toggleSettlementMark } from "@/lib/admin-logic";
import { assignRider } from "@/lib/rider-logic";
import { formatClock, useNow } from "./Orders";

type SetState = React.Dispatch<React.SetStateAction<AppState | null>>;

function applyOrder(setState: SetState, order: Order) {
  setState((st) => (st ? { ...st, orders: replaceOrder(st.orders, order) } : st));
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="flex items-center gap-2 text-[16px] font-extrabold tracking-tight">
      <span className="primary-grad h-5 w-1 rounded-full" aria-hidden />{children}
    </h2>
  );
}

/* ------------------------------ Rider view ------------------------------ */

export function RiderView({ state, setState, showToast, lockedRiderId }: {
  state: AppState; setState: SetState; showToast: (m: string) => void;
  /** Connected mode: အကောင့်နဲ့ ချိတ်ထားတဲ့ rider — ပြောင်းလို့မရ။ */
  lockedRiderId?: string | null;
}) {
  const now = useNow();
  const [detailId, setDetailId] = useState<string | null>(null);
  const rider = state.riders.find((r) => r.id === state.currentRiderId) ?? null;
  const detail = detailId ? state.orders.find((o) => o.id === detailId) ?? null : null;

  if (!rider) {
    return (
      <div className="rise space-y-3">
        <SectionTitle>Rider အပိုင်း</SectionTitle>
        <p className="rounded-2xl bg-teal px-4 py-3 text-sm leading-relaxed text-white/85 shadow-lg">
          အကောင့်ဝင်စနစ် မရှိသေးလို့ ဒါက <b className="text-primary-pale">ဒီစက်ထဲမှာပဲ ရွေးပြတဲ့ ပုံစံ</b>ပါ။
          Supabase နဲ့ တကယ့် account ချိတ်ပြီးမှ rider တစ်ယောက်ချင်း ကိုယ့်ဖုန်းနဲ့ ဝင်ရပါမယ်။
          အခု ဘယ် rider အဖြစ် ကြည့်မလဲ ရွေးပါ။
        </p>
        {state.riders.length === 0 && (
          <EmptyState title="Rider မရှိသေးပါ" body="စီမံခန့်ခွဲ → Rider မှာ rider အရင် ထည့်ပေးပါ။" />
        )}
        {state.riders.map((r) => (
          <button
            key={r.id} type="button" data-testid={`rider-pick-${r.id}`} disabled={!r.isActive}
            onClick={() => setState((st) => (st ? { ...st, currentRiderId: r.id } : st))}
            className="card-premium block w-full rounded-[16px] p-3 text-left transition active:scale-[0.995] disabled:opacity-55"
          >
            <span className="flex items-center justify-between gap-3">
              <span className="min-w-0">
                <span className="block font-extrabold leading-normal">
                  {r.name}
                  {r.isDemo && <span className="ml-2 rounded-full bg-primary-soft px-2 py-0.5 text-xs font-bold text-primary ring-1 ring-primary/30">နမူနာ</span>}
                </span>
                <span className="mt-0.5 block text-sm text-ink/60">
                  {r.phone}{r.vehicleNote ? ` · ${r.vehicleNote}` : ""}
                </span>
              </span>
              <span className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-extrabold ${r.isActive ? "bg-success-soft text-success ring-1 ring-success/30" : "bg-black/10 text-ink/55"}`}>
                {r.isActive ? "ပို့ဆောင်နေသည်" : "နားထားသည်"}
              </span>
            </span>
            {r.isActive && (
              <span className="mt-2 block text-sm font-semibold text-ink/65">
                ပို့ရန်ကျန် {riderActiveDeliveries(state.orders, r.id).length} ခု
              </span>
            )}
          </button>
        ))}
      </div>
    );
  }

  if (detail) {
    return (
      <RiderOrderDetail
        key={detail.id} state={state} setState={setState} showToast={showToast}
        order={detail} rider={rider} now={now} onBack={() => setDetailId(null)}
      />
    );
  }

  const deliveries = riderActiveDeliveries(state.orders, rider.id);
  const summary = riderDaySummary(state.orders, rider.id, now);
  const doneToday = state.orders.filter(
    (o) => o.riderId === rider.id && o.status === "delivered" && o.deliveredAt !== undefined &&
      new Date(o.deliveredAt).toDateString() === new Date(now).toDateString(),
  );

  return (
    <div className="rise space-y-3">
      <div className="hero-dark overflow-hidden rounded-[18px] p-4 text-white shadow-[0_10px_24px_-14px_rgba(7,46,44,0.6)]">
        <p className="text-xs font-extrabold uppercase tracking-[0.22em] text-primary-pale/80">{lockedRiderId ? "Rider · ကိုယ့်အကောင့်" : "Rider · ဒီစက်မှာပဲ ရွေးပြထားသည်"}</p>
        <h2 className="mt-1 text-[19px] font-extrabold leading-normal">{rider.name}</h2>
        <p className="mt-0.5 text-sm text-white/70">{rider.phone}{rider.vehicleNote ? ` · ${rider.vehicleNote}` : ""}</p>
        {!lockedRiderId && (<button
          type="button" data-testid="rider-change"
          onClick={() => setState((st) => (st ? { ...st, currentRiderId: null } : st))}
          className="mt-3 min-h-[44px] rounded-full bg-white/10 px-4 text-sm font-bold text-primary-pale ring-1 ring-primary/40 active:scale-[0.98]"
        >
          Rider ပြောင်းရန်
        </button>)}
        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          {[
            ["ဒီနေ့ ပို့ပြီး", `${summary.deliveries} ခု`],
            ["COD အပ်ရန်", formatMMK(summary.codCollected)],
            ["ပို့ဆောင်ခ စုစု", formatMMK(summary.deliveryFees)],
          ].map(([label, value]) => (
            <div key={label} className="rounded-[12px] bg-white/10 px-2 py-3">
              <p className="text-sm font-extrabold leading-normal text-primary-pale">{value}</p>
              <p className="mt-0.5 text-xs font-semibold text-white/65">{label}</p>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs leading-relaxed text-white/55">
          ပို့ဆောင်ခ ဘယ်သူ့ဝေစုလဲ မသတ်မှတ်ရသေးလို့ စုစုပေါင်းကိုပဲ ပြထားပါတယ်။
        </p>
      </div>

      <h3 className="font-extrabold">ပို့ရန်ကျန်သော Order ({deliveries.length})</h3>
      {deliveries.length === 0 && (
        <EmptyState title="ပို့ရန် order မရှိပါ" body="Admin က order ပေးလာရင် ဒီနေရာမှာ ရောက်ရမည့်အချိန် အစဉ်လိုက် ပေါ်လာပါမယ်။" />
      )}
      {deliveries.map((order) => {
        const overdue = isOverdue(order, now);
        return (
          <button
            key={order.id} type="button" data-testid={`rider-delivery-${order.id}`}
            onClick={() => setDetailId(order.id)}
            className={`card-premium block w-full rounded-[16px] p-3 text-left transition active:scale-[0.995] ${overdue ? "ring-2 ring-danger/60" : ""}`}
          >
            <span className="flex items-start justify-between gap-3">
              <span className="min-w-0">
                <span className="block font-extrabold leading-normal">
                  {order.shopName} → {order.wardName}
                  {order.isDemo && <span className="ml-2 rounded-full bg-primary-soft px-2 py-0.5 text-xs font-bold text-primary ring-1 ring-primary/30">နမူနာ</span>}
                </span>
                <span className="mt-0.5 block text-sm font-semibold text-ink/55">{order.code} · {order.customerName}</span>
                <span className={`mt-1 block text-sm font-bold ${overdue ? "text-danger" : "text-teal"}`}>
                  ရောက်ရမည့်အချိန် {formatClock(order.etaDeadline)} အတွင်း{overdue ? " · အချိန်ကျော်နေသည်" : ""}
                </span>
                <span className="mt-1 block text-sm text-ink/65">
                  {amountToCollect(order) > 0
                    ? <>ကောက်ရန် <b className="text-danger">{formatMMK(amountToCollect(order))}</b> (COD)</>
                    : <>{PAYMENT_LABELS[order.paymentMethod]} · ကောက်စရာ မရှိပါ</>}
                </span>
              </span>
              <span className="shrink-0 rounded-full bg-teal px-3 py-1.5 text-xs font-extrabold text-primary-pale ring-1 ring-primary/40">
                {STATUS_LABELS[order.status]}
              </span>
            </span>
            <span className="mt-2 block text-sm font-semibold text-primary">အသေးစိတ် ကြည့်ရန် ›</span>
          </button>
        );
      })}

      {doneToday.length > 0 && (
        <>
          <h3 className="font-extrabold">ဒီနေ့ ပို့ပြီးသော ({doneToday.length})</h3>
          {doneToday.map((order) => (
            <div key={order.id} className="card-premium rounded-[14px] px-4 py-3 text-sm" data-testid={`rider-done-${order.id}`}>
              <span className="font-bold">{order.code}</span> · {order.shopName} → {order.wardName}
              <span className="block text-ink/60">
                ပို့ပြီး {order.deliveredAt ? formatClock(order.deliveredAt) : ""} · COD ကောက်ထား {formatMMK(order.codCollected ?? 0)}
              </span>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function RiderOrderDetail({ state, setState, showToast, order, rider, now, onBack }: {
  state: AppState; setState: SetState; showToast: (m: string) => void;
  order: Order; rider: Rider; now: number; onBack: () => void;
}) {
  const [sheet, setSheet] = useState<"deliver" | "fail" | null>(null);
  const [codInput, setCodInput] = useState(String(order.total));
  const [codNote, setCodNote] = useState("");
  const [failReason, setFailReason] = useState("");
  const [error, setError] = useState("");
  const shop = state.shops.find((s) => s.id === order.shopId);
  const shopWard = shop ? state.wards.find((w) => w.id === shop.wardId) : undefined;
  const collect = amountToCollect(order);
  const overdue = isOverdue(order, now);

  function doPickup() {
    const r = pickupOrder(order);
    if (!r.ok) { showToast("အခု ယူလို့မရသေးပါ — ဆိုင် အသင့်ဖြစ်မှ ယူပါ"); return; }
    applyOrder(setState, r.order);
    showToast(`Order ${order.code} ကို ယူပြီးပါပြီ — ပို့ဆောင်နေပါတယ်`);
  }

  function doDeliver() {
    const r = deliverOrder(order, {
      codCollected: order.paymentMethod === "cod" ? Number(codInput) : 0,
      codNote,
    });
    if (!r.ok) {
      setError(
        r.reason === "cod-note-required"
          ? "ကောက်တဲ့ငွေက စုစုပေါင်းနဲ့ မတူရင် အကြောင်းရင်း မှတ်ချက်ထည့်ပေးပါ"
          : r.reason === "cod-invalid"
            ? "ကောက်တဲ့ငွေကို မှန်အောင် ထည့်ပေးပါ"
            : "ဒီအခြေအနေမှာ ပို့ပြီးလို့ မှတ်လို့မရပါ",
      );
      return;
    }
    applyOrder(setState, r.order);
    setSheet(null);
    showToast(`Order ${order.code} ပို့ဆောင်ပြီးပါပြီ`);
    onBack();
  }

  function doFail() {
    const r = failDelivery(order, failReason);
    if (!r.ok) { setError("အကြောင်းရင်း ရွေးပေးပါ သို့မဟုတ် ရေးပေးပါ"); return; }
    applyOrder(setState, r.order);
    setSheet(null);
    showToast("ပို့လို့မရကြောင်း Admin ကို မှတ်ပြီးပါပြီ");
    onBack();
  }

  return (
    <div className="rise space-y-3">
      <button type="button" data-testid="rider-back" onClick={onBack}
        className="min-h-[44px] rounded-full bg-teal px-4 font-semibold text-primary-pale shadow active:scale-[0.98]">
        ‹ ပို့ရန်စာရင်းသို့
      </button>

      <section className={`card-premium rounded-[18px] p-4 ${overdue ? "ring-2 ring-danger/60" : ""}`} data-testid={`rider-detail-${order.id}`}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[15px] font-extrabold leading-normal">{order.code}</h2>
            <p className={`mt-0.5 text-sm font-bold ${overdue ? "text-danger" : "text-teal"}`}>
              ရောက်ရမည့်အချိန် {formatClock(order.etaDeadline)} အတွင်း{overdue ? " · အချိန်ကျော်နေသည်" : ""}
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-teal px-3 py-1.5 text-xs font-extrabold text-primary-pale ring-1 ring-primary/40">
            {STATUS_LABELS[order.status]}
          </span>
        </div>

        <div className="mt-4 space-y-3 text-sm leading-relaxed">
          <div className="rounded-2xl bg-white/70 px-4 py-3 ring-1 ring-primary/20">
            <p className="font-extrabold">၁။ ဆိုင်မှာ ယူရန်</p>
            <p className="mt-0.5 text-ink/75">{order.shopName}{shopWard ? ` · ${shopWard.name}` : ""}</p>
            <div className="mt-2 space-y-1">
              {order.items.map((i, idx) => (
                <p key={idx} className="flex justify-between gap-3">
                  <span>{i.name}{i.option ? ` (${i.option})` : ""} × {i.qty}</span>
                  <span className="shrink-0 font-semibold">{formatMMK(i.unitPrice * i.qty)}</span>
                </p>
              ))}
            </div>
          </div>

          <div className="rounded-2xl bg-white/70 px-4 py-3 ring-1 ring-primary/20">
            <p className="font-extrabold">၂။ Customer ဆီ ပို့ရန်</p>
            <p className="mt-0.5 text-ink/75">{order.customerName} · {order.wardName}</p>
            <p className="text-ink/75">{order.address}{order.landmark ? ` (${order.landmark})` : ""}</p>
            {order.note && <p className="text-ink/75">မှတ်ချက်: {order.note}</p>}
            <a
              href={`tel:${order.phone}`} data-testid="rider-call-customer"
              className="primary-grad mt-3 flex min-h-[50px] items-center justify-center rounded-full px-5 font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]"
            >
              ဖုန်းခေါ်ရန် · {order.phone}
            </a>
          </div>

          <div className={`rounded-2xl px-4 py-3 ring-1 ${collect > 0 ? "bg-danger-soft ring-danger/25" : "bg-success-soft ring-success/25"}`}>
            {collect > 0 ? (
              <p className="font-extrabold text-danger">ကောက်ရန် (COD) · {formatMMK(collect)}</p>
            ) : (
              <p className="font-extrabold text-success">
                ကောက်စရာ မရှိပါ — {PAYMENT_LABELS[order.paymentMethod]} နဲ့ ကြိုချေထားပြီးသား (လက်ခံအတည်ပြုပုံစံ)
              </p>
            )}
            <p className="mt-0.5 text-ink/65">
              အစားအစာ {formatMMK(order.subtotal)} + ပို့ဆောင်ခ {formatMMK(order.deliveryFee)} = {formatMMK(order.total)}
            </p>
          </div>
        </div>
      </section>

      {(order.status === "accepted" || order.status === "preparing") && (
        <p className="rounded-2xl bg-primary-soft px-4 py-3 text-sm font-semibold leading-relaxed text-teal ring-1 ring-primary/30" role="status">
          ဆိုင် ပြင်ဆင်နေဆဲပါ။ အသင့်ဖြစ်ပြီဆိုမှ “ယူပြီ” နှိပ်လို့ရပါမယ် — ဆိုင်ဆီ ကြိုသွားထားလို့ရပါတယ်။
        </p>
      )}

      <div className="space-y-2">
        {order.status === "assigned" && (
          <PrimaryBtn testId="rider-pickup" onClick={doPickup}>ဆိုင်က ယူပြီ — ပို့ဆောင်မယ်</PrimaryBtn>
        )}
        {order.status === "picked_up" && (
          <PrimaryBtn testId="rider-delivered" onClick={() => { setError(""); setCodInput(String(order.total)); setSheet("deliver"); }}>
            ပို့ဆောင်ပြီးပြီ
          </PrimaryBtn>
        )}
        {(order.status === "assigned" || order.status === "picked_up") && (
          <button
            type="button" data-testid="rider-fail"
            onClick={() => { setError(""); setFailReason(""); setSheet("fail"); }}
            className="min-h-[48px] w-full rounded-2xl bg-danger-soft font-bold text-danger ring-1 ring-danger/25 active:scale-[0.98]"
          >
            ပို့လို့မရပါ
          </button>
        )}
      </div>

      {sheet === "deliver" && (
        <Sheet title="ပို့ဆောင်ပြီး အတည်ပြုရန်" onClose={() => setSheet(null)}>
          <div className="space-y-3">
            {order.paymentMethod === "cod" ? (
              <>
                <Field label="ကောက်ခဲ့တဲ့ ငွေ (ကျပ်)">
                  <input data-testid="rider-cod-amount" value={codInput} onChange={(e) => setCodInput(e.target.value)}
                    className={inputCls} inputMode="numeric" type="number" min={0} />
                </Field>
                <p className="text-sm text-ink/65">စုစုပေါင်း {formatMMK(order.total)} — မတူရင် အကြောင်းရင်း မှတ်ချက်ထည့်ပေးပါ။</p>
                <Field label="မှတ်ချက် (ငွေမတူရင် မဖြစ်မနေ)">
                  <input data-testid="rider-cod-note" value={codNote} onChange={(e) => setCodNote(e.target.value)}
                    className={inputCls} placeholder="ဥပမာ — အကြွေ မရှိလို့ ၅၀၀ လျှော့ယူခဲ့သည်" />
                </Field>
              </>
            ) : (
              <p className="rounded-2xl bg-success-soft px-4 py-3 font-semibold leading-relaxed text-success ring-1 ring-success/25">
                {PAYMENT_LABELS[order.paymentMethod]} နဲ့ ကြိုချေထားပြီးသားမို့ ငွေကောက်စရာ မရှိပါ (၀ ကျပ်)။
              </p>
            )}
            {error && <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 font-medium text-danger">{error}</p>}
            <PrimaryBtn testId="rider-deliver-confirm" onClick={doDeliver}>ပို့ဆောင်ပြီး အတည်ပြုမယ်</PrimaryBtn>
          </div>
        </Sheet>
      )}

      {sheet === "fail" && (
        <Sheet title="ပို့လို့မရတဲ့ အကြောင်းရင်း" onClose={() => setSheet(null)}>
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {FAIL_REASONS.map((r) => (
                <Chip key={r} active={failReason === r} onClick={() => setFailReason(r)}>{r}</Chip>
              ))}
            </div>
            <Field label="အခြား အကြောင်းရင်း">
              <input data-testid="rider-fail-reason" value={failReason} onChange={(e) => setFailReason(e.target.value)}
                className={inputCls} placeholder="အကြောင်းရင်း ရေးပေးပါ" />
            </Field>
            <p className="text-sm leading-relaxed text-ink/65">
              မှတ်ပြီးရင် order က Admin ဆီ ပြန်ရောက်ပြီး Admin က တခြား rider ပေးတာ၊ ပြန်ပို့ခိုင်းတာ သို့မဟုတ် ပယ်တာ လုပ်ပါမယ်။
            </p>
            {error && <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 font-medium text-danger">{error}</p>}
            <button type="button" data-testid="rider-fail-confirm" onClick={doFail}
              className="min-h-[50px] w-full rounded-2xl bg-danger font-extrabold text-white shadow active:scale-[0.98]">
              ပို့လို့မရကြောင်း မှတ်မယ်
            </button>
          </div>
        </Sheet>
      )}
      <p className="text-center text-xs text-ink/50">Rider: {rider.name}</p>
    </div>
  );
}

/* --------------------------- Admin: rider board --------------------------- */

export function AdminRiders({ state, setState, showToast }: {
  state: AppState; setState: SetState; showToast: (m: string) => void;
}) {
  const now = useNow();
  const [editing, setEditing] = useState<Rider | "new" | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  function upsertRider(rider: Rider) {
    setState((st) => {
      if (!st) return st;
      const exists = st.riders.some((r) => r.id === rider.id);
      return { ...st, riders: exists ? st.riders.map((r) => (r.id === rider.id ? rider : r)) : [...st.riders, rider] };
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-extrabold">Rider များ ({state.riders.length})</h3>
        <button type="button" data-testid="admin-add-rider" onClick={() => setEditing("new")}
          className="primary-grad min-h-[44px] rounded-full px-5 font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.97]">
          + Rider ထည့်ရန်
        </button>
      </div>
      <p className="text-sm leading-relaxed text-ink/65">
        ကိုယ့်ဝန်ထမ်း rider တွေကို ဒီကနေ ထည့်/ပြင်/နားထားလို့ရပါတယ်။ နားထားတဲ့ rider ကို order ပေးလို့မရပါ။
      </p>
      <AssignBoard state={state} setState={setState} showToast={showToast} now={now} />
      {state.riders.length === 0 && (
        <EmptyState title="Rider မရှိသေးပါ" body="“Rider ထည့်ရန်” ကို နှိပ်ပြီး ပထမဆုံး rider ထည့်လိုက်ပါ။" />
      )}
      {state.riders.map((rider) => {
        const active = riderActiveDeliveries(state.orders, rider.id);
        const summary = riderDaySummary(state.orders, rider.id, now);
        return (
          <article key={rider.id} className="card-premium rounded-[16px] p-3" data-testid={`admin-rider-${rider.id}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h4 className="font-extrabold leading-normal">
                  {rider.name}
                  {rider.isDemo && <span className="ml-2 rounded-full bg-primary-soft px-2 py-0.5 text-xs font-bold text-primary ring-1 ring-primary/30">နမူနာ</span>}
                </h4>
                <p className="mt-0.5 text-sm text-ink/60">
                  <a href={`tel:${rider.phone}`} className="font-semibold text-teal underline decoration-primary/60 underline-offset-2">{rider.phone}</a>
                  {rider.vehicleNote ? ` · ${rider.vehicleNote}` : ""}
                </p>
                <p className={`mt-1 text-sm font-bold ${rider.isActive ? "text-success" : "text-ink/50"}`}>
                  {rider.isActive ? "ပို့ဆောင်နေသည်" : "နားထားသည်"}
                </p>
              </div>
              <Toggle
                label={`${rider.name} ပို့ဆောင်/နား`} on={rider.isActive}
                onChange={(v) => {
                  upsertRider({ ...rider, isActive: v });
                  showToast(v ? `${rider.name} ပြန်ပို့ဆောင်ပါပြီ` : `${rider.name} နားထားပြီးပါပြီ`);
                }}
              />
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              {[
                ["ပို့နေဆဲ", `${active.length} ခု`],
                ["ဒီနေ့ ပို့ပြီး", `${summary.deliveries} ခု`],
                ["COD အပ်ရန်", formatMMK(summary.codCollected)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-[12px] bg-white/60 px-2 py-2.5">
                  <p className="text-sm font-extrabold leading-normal">{value}</p>
                  <p className="text-xs font-semibold text-ink/55">{label}</p>
                </div>
              ))}
            </div>
            {active.length > 0 && (
              <p className="mt-2 text-sm leading-relaxed text-ink/65">
                {active.map((o) => `${o.code} (${STATUS_LABELS[o.status]}, ${formatClock(o.etaDeadline)} အတွင်း)`).join(" · ")}
              </p>
            )}
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" data-testid={`admin-rider-edit-${rider.id}`} onClick={() => setEditing(rider)}
                className="min-h-[44px] rounded-full bg-teal-soft font-bold text-teal ring-1 ring-primary/30 active:scale-[0.98]">ပြင်ရန်</button>
              <button type="button" data-testid={`admin-rider-delete-${rider.id}`}
                onClick={() => {
                  if (active.length > 0) { showToast("ပို့နေဆဲ order ရှိနေလို့ ဒီ rider ကို ဖျက်လို့မရပါ"); return; }
                  setDeleteId(rider.id);
                }}
                className="min-h-[44px] rounded-full bg-danger-soft font-bold text-danger ring-1 ring-danger/20 active:scale-[0.98]">ဖျက်ရန်</button>
            </div>
          </article>
        );
      })}

      {editing && (
        <RiderFormSheet
          initial={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSubmit={(rider) => {
            upsertRider(rider);
            setEditing(null);
            showToast(editing === "new" ? "Rider အသစ် ထည့်ပြီးပါပြီ" : "Rider ပြင်ပြီးပါပြီ");
          }}
        />
      )}
      {deleteId && (
        <ConfirmDialog
          title="Rider ဖျက်မလား?" body="ဒီ rider ကို စာရင်းကနေ ဖျက်လိုက်ပါမယ်။ ပို့ပြီးသား order မှတ်တမ်းတွေကတော့ ကျန်နေပါမယ်။"
          confirmLabel="ဖျက်မယ်" onCancel={() => setDeleteId(null)}
          onConfirm={() => {
            setState((st) => (st ? {
              ...st,
              riders: st.riders.filter((r) => r.id !== deleteId),
              currentRiderId: st.currentRiderId === deleteId ? null : st.currentRiderId,
            } : st));
            setDeleteId(null);
            showToast("Rider ဖျက်ပြီးပါပြီ");
          }}
        />
      )}
    </div>
  );
}

/** Ready-but-unassigned orders with one-tap rider chips. */
function AssignBoard({ state, setState, showToast, now }: {
  state: AppState; setState: SetState; showToast: (m: string) => void; now: number;
}) {
  const waiting = state.orders.filter((o) => o.status === "ready" && !o.riderId);
  const activeRiders = state.riders.filter((r) => r.isActive);
  if (waiting.length === 0) {
    return (
      <section className="card-premium rounded-[16px] p-3.5" data-testid="assign-board">
        <h3 className="font-extrabold">Rider ပေးရန် စောင့်နေတဲ့ order</h3>
        <p className="mt-1 text-sm font-semibold text-success">✓ အသင့်ဖြစ်ပြီး rider မပေးရသေးတာ မရှိပါ</p>
      </section>
    );
  }
  return (
    <section className="card-premium space-y-2.5 rounded-[16px] p-3.5" data-testid="assign-board" aria-label="Rider ပေးရန်">
      <h3 className="font-extrabold text-danger">Rider ပေးရန် စောင့်နေသည် ({waiting.length})</h3>
      {waiting.map((order) => (
        <div key={order.id} className="rounded-[12px] bg-white/70 px-3 py-2.5 ring-1 ring-danger/20">
          <p className="text-sm font-extrabold">
            {order.code} · {order.shopName}
            <span className="block text-[13px] font-semibold text-ink/60">
              {order.wardName} · ရောက်ရမည် {formatClock(order.etaDeadline)} အတွင်း
              {now > order.etaDeadline ? " · အချိန်ကျော်နေသည်" : ""}
            </span>
          </p>
          {activeRiders.length === 0 ? (
            <p className="mt-1.5 text-sm text-ink/65">ပို့ဆောင်နေတဲ့ rider မရှိပါ — အောက်မှာ rider ထည့်/ဖွင့်ပေးပါ။</p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {activeRiders.map((r) => (
                <Chip key={r.id} testId={`board-assign-${order.id}-${r.id}`}
                  onClick={() => {
                    const res = assignRider(order, r);
                    if (!res.ok) { showToast("Rider ပေးလို့မရပါ"); return; }
                    applyOrder(setState, res.order);
                    showToast(`${r.name} ကို ${order.code} ပေးပြီးပါပြီ`);
                  }}>
                  {r.name} ကို ပေးမယ်
                </Chip>
              ))}
            </div>
          )}
        </div>
      ))}
    </section>
  );
}

function RiderFormSheet({ initial, onClose, onSubmit }: {
  initial: Rider | null; onClose: () => void; onSubmit: (r: Rider) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [phone, setPhone] = useState(initial?.phone ?? "");
  const [vehicle, setVehicle] = useState(initial?.vehicleNote ?? "");
  const [isActive, setIsActive] = useState(initial?.isActive ?? true);
  const [error, setError] = useState("");

  function submit() {
    if (!name.trim()) { setError("Rider နာမည် ထည့်ပေးပါ"); return; }
    if (!isValidMyanmarPhone(phone)) { setError("ဖုန်းနံပါတ် မှန်အောင် ထည့်ပေးပါ (ဥပမာ 09123456789)"); return; }
    onSubmit({
      id: initial?.id ?? uid("rider"), name: name.trim(), phone: normalizePhone(phone),
      vehicleNote: vehicle.trim(), isActive, isDemo: initial?.isDemo,
    });
  }

  return (
    <Sheet title={initial ? "Rider ပြင်ရန်" : "Rider အသစ် ထည့်ရန်"} onClose={onClose}>
      <div className="space-y-3">
        <Field label="နာမည်">
          <input data-testid="rider-name" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} placeholder="ဥပမာ — ကိုအောင်" />
        </Field>
        <Field label="ဖုန်းနံပါတ်">
          <input data-testid="rider-phone" value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} placeholder="09123456789" inputMode="tel" />
        </Field>
        <Field label="ယာဉ် မှတ်ချက် (မထည့်လည်းရ)">
          <input data-testid="rider-vehicle" value={vehicle} onChange={(e) => setVehicle(e.target.value)} className={inputCls} placeholder="ဥပမာ — ဆိုင်ကယ်" />
        </Field>
        <div className="flex items-center justify-between gap-3">
          <span className="font-medium">{isActive ? "ပို့ဆောင်နေသည်" : "နားထားသည်"}</span>
          <Toggle label="Rider ပို့ဆောင်/နား" on={isActive} onChange={setIsActive} />
        </div>
        {error && <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 font-medium text-danger">{error}</p>}
        <PrimaryBtn testId="rider-save" onClick={submit}>{initial ? "ပြင်ထားတာ သိမ်းရန်" : "Rider ထည့်ရန်"}</PrimaryBtn>
      </div>
    </Sheet>
  );
}

/* ------------------------------ Settlement ------------------------------ */

function localDateValue(ts: number): string {
  return dayLabel(ts);
}

export function Settlement({ state, setState, showToast }: {
  state: AppState; setState: SetState; showToast: (m: string) => void;
}) {
  const [dateValue, setDateValue] = useState(() => localDateValue(Date.now()));
  const [commissionInput, setCommissionInput] = useState(
    state.settings.commissionPercent === null ? "" : String(state.settings.commissionPercent),
  );
  const dayTs = useMemo(() => {
    const [y, m, d] = dateValue.split("-").map(Number);
    return y && m && d ? new Date(y, m - 1, d, 12).getTime() : Date.now();
  }, [dateValue]);
  const report = useMemo(
    () => settlementForDay(state.orders, dayTs, state.settings.commissionPercent),
    [state.orders, dayTs, state.settings.commissionPercent],
  );
  const isToday = localDateValue(Date.now()) === dateValue;
  const marks = state.settlementMarks ?? {};
  function toggleMark(kind: "shop" | "rider", id: string, name: string) {
    const key = settlementMarkKey(dateValue, kind, id);
    const wasPaid = Boolean(marks[key]);
    setState((st) => (st ? { ...st, settlementMarks: toggleSettlementMark(st.settlementMarks, key) } : st));
    showToast(wasPaid ? `${name} ငွေရှင်းပြီး အမှတ်အသား ဖြုတ်ပြီးပါပြီ` : `${name} ငွေရှင်းပြီး မှတ်ထားပြီးပါပြီ ✓`);
  }
  const paidBtn = (kind: "shop" | "rider", id: string, name: string) => {
    const paid = Boolean(marks[settlementMarkKey(dateValue, kind, id)]);
    return (
      <button type="button" data-testid={`settlement-paid-${kind}-${id}`} aria-pressed={paid}
        onClick={() => toggleMark(kind, id, name)}
        className={`mt-2 min-h-[46px] w-full rounded-full text-sm font-extrabold ring-1 transition active:scale-[0.98] ${paid ? "bg-success-soft text-success ring-success/30" : "primary-grad text-primary-ink shadow-primary ring-primary/50"}`}>
        {paid ? "✓ ငွေရှင်းပြီး (နှိပ်ရင် ပြန်ဖြုတ်မယ်)" : "ငွေရှင်းပြီး မှတ်ရန်"}
      </button>
    );
  };

  function shiftDay(delta: number) {
    const d = new Date(dayTs);
    d.setDate(d.getDate() + delta);
    setDateValue(localDateValue(d.getTime()));
  }

  async function copyText() {
    const text = settlementText(report);
    try {
      await navigator.clipboard.writeText(text);
      showToast("ငွေရှင်းတမ်း ကူးပြီးပါပြီ");
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
        showToast("ငွေရှင်းတမ်း ကူးပြီးပါပြီ");
      } catch {
        showToast("ကူးလို့မရပါ — CSV ဒေါင်းလုဒ် သုံးကြည့်ပါ");
      }
      ta.remove();
    }
  }

  function downloadCsv() {
    const blob = new Blob([settlementCsv(report)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `shwe-moung-hsat-settlement-${dayLabel(dayTs)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("CSV ဒေါင်းလုဒ် စတင်ပါပြီ");
  }

  function saveCommission() {
    const raw = commissionInput.trim();
    if (raw === "") {
      setState((st) => (st ? { ...st, settings: { ...st.settings, commissionPercent: null } } : st));
      showToast("Commission မသတ်မှတ်ထားတဲ့ အခြေအနေကို ပြန်ထားပြီးပါပြီ");
      return;
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > 100) { showToast("Commission ကို ၀–၁၀၀% အတွင်း ထည့်ပေးပါ"); return; }
    setState((st) => (st ? { ...st, settings: { ...st.settings, commissionPercent: n } } : st));
    showToast(`Commission ${n}% သတ်မှတ်ပြီးပါပြီ`);
  }

  const moneyRow = (label: string, value: string, testId?: string) => (
    <div className="flex items-baseline justify-between gap-3 text-sm" key={label}>
      <span className="text-ink/65">{label}</span>
      <span className="shrink-0 font-bold" data-testid={testId}>{value}</span>
    </div>
  );

  return (
    <div className="space-y-3">
      <section className="space-y-3 card-premium rounded-[18px] p-4" aria-label="ရက်ရွေးရန်">
        <h3 className="font-extrabold">ငွေရှင်းတမ်း — ပို့ဆောင်ပြီးတဲ့နေ့အလိုက်</h3>
        <div className="flex items-stretch gap-2">
          <button type="button" data-testid="settlement-prev" onClick={() => shiftDay(-1)} aria-label="အရင်နေ့"
            className="min-h-[48px] w-12 shrink-0 rounded-2xl bg-teal font-extrabold text-primary-pale active:scale-[0.97]">‹</button>
          <input data-testid="settlement-date" type="date" value={dateValue}
            onChange={(e) => e.target.value && setDateValue(e.target.value)}
            className={inputCls} aria-label="ငွေရှင်းတမ်း ရက်" />
          <button type="button" data-testid="settlement-next" onClick={() => shiftDay(1)} aria-label="နောက်နေ့"
            className="min-h-[48px] w-12 shrink-0 rounded-2xl bg-teal font-extrabold text-primary-pale active:scale-[0.97]">›</button>
        </div>
        <button type="button" data-testid="settlement-today" onClick={() => setDateValue(localDateValue(Date.now()))}
          className={`min-h-[44px] w-full rounded-full font-bold active:scale-[0.98] ${isToday ? "primary-grad text-primary-ink shadow-primary ring-1 ring-primary/50" : "bg-teal-soft text-teal ring-1 ring-primary/30"}`}>
          ဒီနေ့ ({localDateValue(Date.now())})
        </button>
        <p className="text-sm leading-relaxed text-ink/65">
          ပို့ဆောင်ခက သီးသန့်ကော်လံနဲ့ ပြထားပါတယ် — ဘယ်သူ့ဝေစုလဲ မသတ်မှတ်ရသေးလို့
          ဆိုင်ရမယ့်ငွေထဲ ပေါင်းမထားပါ။ KBZPay/Wave က လက်ခံအတည်ပြုထားတဲ့ order စုစုပေါင်းပါ။
        </p>
      </section>

      <section className="space-y-3 card-premium rounded-[18px] p-4" aria-label="Commission သတ်မှတ်ချက်">
        <h3 className="font-extrabold">ဆိုင် Commission %</h3>
        {state.settings.commissionPercent === null ? (
          <p className="rounded-2xl bg-primary-soft px-4 py-3 text-sm font-semibold leading-relaxed text-teal ring-1 ring-primary/30" data-testid="commission-unset">
            Commission မသတ်မှတ်ရသေးပါ — ငွေရှင်းတမ်းမှာ commission မတွက်ထားပါ။ သတ်မှတ်ချင်ရင် % ထည့်ပြီး သိမ်းပါ။
          </p>
        ) : (
          <p className="text-sm text-ink/65" data-testid="commission-set">
            အခု သတ်မှတ်ထားတာ · <b className="text-teal">{state.settings.commissionPercent}%</b> (အစားအစာ တန်ဖိုးပေါ်ပဲ တွက်ပါတယ်၊ ပို့ဆောင်ခ မပါပါ)
          </p>
        )}
        <div className="flex gap-2">
          <input data-testid="commission-input" value={commissionInput} onChange={(e) => setCommissionInput(e.target.value)}
            className={inputCls} inputMode="decimal" type="number" min={0} max={100} placeholder="ဥပမာ 10" aria-label="Commission ရာခိုင်နှုန်း" />
          <button type="button" data-testid="commission-save" onClick={saveCommission}
            className="primary-grad min-h-[48px] shrink-0 rounded-2xl px-6 font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]">
            သိမ်းရန်
          </button>
        </div>
        <p className="text-sm text-ink/55">အလွတ်ထားပြီး သိမ်းရင် “မသတ်မှတ်ရသေး” ပြန်ဖြစ်ပါမယ်။ 0 ထည့်ရင် 0% အဖြစ် ပြပါမယ်။</p>
      </section>

      <section className="hero-dark rounded-[18px] p-4 text-white shadow-[0_10px_24px_-14px_rgba(7,46,44,0.6)]" aria-label="စုစုပေါင်း">
        <h3 className="font-extrabold">{dayLabel(dayTs)} · စုစုပေါင်း</h3>
        <div className="mt-3 grid grid-cols-2 gap-2 text-center sm:grid-cols-3">
          {[
            ["ပို့ပြီး order", `${report.totals.ordersDelivered} ခု`, "settlement-total-orders"],
            ["အစားအစာ", formatMMK(report.totals.itemsSubtotal), "settlement-total-subtotal"],
            ["ပို့ဆောင်ခ", formatMMK(report.totals.deliveryFees), "settlement-total-fees"],
            ["COD ကောက်ထား", formatMMK(report.totals.codCollected), "settlement-total-cod"],
            ["KBZPay", formatMMK(report.totals.kbzpayAmount), "settlement-total-kbz"],
            ["Wave", formatMMK(report.totals.waveAmount), "settlement-total-wave"],
          ].map(([label, value, testId]) => (
            <div key={label} className="rounded-[12px] bg-white/10 px-2 py-3">
              <p className="text-sm font-extrabold leading-normal text-primary-pale" data-testid={testId}>{value}</p>
              <p className="mt-0.5 text-xs font-semibold text-white/65">{label}</p>
            </div>
          ))}
        </div>
        {report.totals.commission !== null && (
          <p className="mt-3 text-sm text-white/80">
            Commission စုစုပေါင်း ({report.commissionPercent}%) · <b className="text-primary-pale">{formatMMK(report.totals.commission)}</b>
          </p>
        )}
      </section>

      <h3 className="font-extrabold">ဆိုင်အလိုက်</h3>
      {report.shops.length === 0 && (
        <EmptyState title="ဒီနေ့ ပို့ဆောင်ပြီး order မရှိပါ" body="Order ပို့ဆောင်ပြီးရင် ဆိုင်အလိုက် ငွေရှင်းတမ်း ဒီနေရာမှာ ပေါ်လာပါမယ်။" />
      )}
      {report.shops.map((shop) => (
        <article key={shop.shopId} className="card-premium space-y-1.5 rounded-[16px] p-3" data-testid={`settlement-shop-${shop.shopId}`}>
          <h4 className="font-extrabold leading-normal">{shop.shopName}</h4>
          {moneyRow("ပို့ပြီး order", `${shop.ordersDelivered} ခု`)}
          {moneyRow("အစားအစာ တန်ဖိုး", formatMMK(shop.itemsSubtotal))}
          {moneyRow("ပို့ဆောင်ခ (သီးသန့်)", formatMMK(shop.deliveryFees))}
          {moneyRow("COD ကောက်ထား", formatMMK(shop.codCollected))}
          {moneyRow("KBZPay", formatMMK(shop.kbzpayAmount))}
          {moneyRow("Wave Money", formatMMK(shop.waveAmount))}
          {shop.commission === null
            ? moneyRow("Commission", "မသတ်မှတ်ရသေး")
            : <>
                {moneyRow(`Commission (${report.commissionPercent}%)`, formatMMK(shop.commission))}
                {moneyRow("အစားအစာ − commission", formatMMK(shop.subtotalAfterCommission ?? 0))}
              </>}
          {paidBtn("shop", shop.shopId, shop.shopName)}
        </article>
      ))}

      <h3 className="font-extrabold">Rider အလိုက်</h3>
      {report.riders.length === 0 && (
        <EmptyState title="ဒီနေ့ ပို့ဆောင်ပြီး rider မရှိပါ" body="Rider ပို့ဆောင်ပြီးရင် COD အပ်ရမယ့်ငွေ ဒီနေရာမှာ ပေါ်လာပါမယ်။" />
      )}
      {report.riders.map((r) => (
        <article key={r.riderId} className="card-premium space-y-1.5 rounded-[16px] p-3" data-testid={`settlement-rider-${r.riderId}`}>
          <h4 className="font-extrabold leading-normal">{r.riderName}</h4>
          {moneyRow("ပို့ပြီး", `${r.deliveries} ခု`)}
          {moneyRow("ပို့ဆောင်ခ စုစု (သီးသန့်)", formatMMK(r.deliveryFees))}
          {moneyRow("COD အပ်ရန်", formatMMK(r.codToHandIn))}
          {paidBtn("rider", r.riderId, r.riderName)}
        </article>
      ))}

      <div className="grid grid-cols-2 gap-2">
        <button type="button" data-testid="settlement-copy" onClick={copyText}
          className="min-h-[48px] rounded-2xl bg-teal font-extrabold text-primary-pale shadow active:scale-[0.98]">
          စာသား ကူးရန်
        </button>
        <button type="button" data-testid="settlement-csv" onClick={downloadCsv}
          className="primary-grad min-h-[48px] rounded-2xl font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]">
          CSV ဒေါင်းလုဒ်
        </button>
      </div>
    </div>
  );
}
