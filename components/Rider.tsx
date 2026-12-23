"use client";
import React, { useEffect, useMemo, useState } from "react";
import type { AppState, Order, Rider } from "@/lib/types";
import { formatMMK, uid } from "@/lib/logic";
import { PAYMENT_LABELS, STATUS_LABELS, findUniqueOrder, isOverdue, isValidMyanmarPhone, normalizePhone, mutateOrder } from "@/lib/order-logic";
import {
  FAIL_REASONS, addRiderNote, allItemsPicked, amountToCollect, assignRider, changeDue, dayLabel, hasPickupEvidence,
  deliverOrder, deliveredTiming, failDelivery, findRiderOrder, isRiderOnline, mapsSearchUrl,
  pickedCount, pickedItemKey, pickupOrder, mutateRiderOrder, riderActiveDeliveries, riderDailySummaryText,
  riderDaySummary, riderEarningsByDay, riderQueue, riderStats, settlementCsv,
  settlementForDay, settlementText, togglePickedItem,
} from "@/lib/rider-logic";
import { Chip, ConfirmDialog, EmptyState, Field, PrimaryBtn, Sheet, Toggle, copyToClipboard, inputCls } from "./ui";
import { findUniqueRider, settlementMarkKey, toggleSettlementMark } from "@/lib/admin-logic";
import { formatClock, useNow } from "./Orders";

type SetState = React.Dispatch<React.SetStateAction<AppState | null>>;

function applyOrder(
  setState: SetState,
  order: Order,
  update: (current: Order, currentState: AppState) => Order | null,
) {
  setState((st) => {
    if (!st) return st;
    const result = mutateOrder(st.orders, order.id, order.shopId, (current) => update(current, st));
    return result.ok ? { ...st, orders: result.orders } : st;
  });
}

function applyRiderOrder(
  setState: SetState, order: Order, riderId: string,
  update: (current: Order) => Order | null,
) {
  setState((st) => {
    if (!st || st.currentRiderId !== riderId || !findUniqueRider(st.riders, riderId)) return st;
    const result = mutateRiderOrder(st.orders, riderId, order.id, order.shopId, update);
    return result.ok ? { ...st, orders: result.orders } : st;
  });
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="flex items-center gap-2 text-[16px] font-extrabold tracking-tight">
      <span className="primary-grad h-5 w-1 rounded-full" aria-hidden />{children}
    </h2>
  );
}

function onlineLabel(r: Rider): string {
  if (!r.isActive) return "နားထားသည်";
  return r.isOnline === false ? "Offline" : "Online";
}

/* ------------------------------ Rider view ------------------------------ */

type RiderTab = "queue" | "earnings" | "profile";

export function RiderView({ state, setState, showToast, lockedRiderId, neonReadOnly = false }: {
  state: AppState; setState: SetState; showToast: (m: string) => void;
  /** Neon identity is live, but delivery operations are not yet backed by Neon APIs. */
  neonReadOnly?: boolean;
  /** Connected mode: အကောင့်နဲ့ ချိတ်ထားတဲ့ rider — ပြောင်းလို့မရ။ */
  lockedRiderId?: string | null;
}) {
  const now = useNow();
  const [detailId, setDetailId] = useState<string | null>(null);
  const [tab, setTab] = useState<RiderTab>("queue");
  const [offlineConfirm, setOfflineConfirm] = useState(false);
  const rider = state.currentRiderId ? findUniqueRider(state.riders, state.currentRiderId) ?? null : null;
  const selectableRiders = state.riders.filter((candidate) =>
    findUniqueRider(state.riders, candidate.id) === candidate);
  const ambiguousRiderCount = state.riders.length - selectableRiders.length;
  const detail = detailId && rider ? findRiderOrder(state.orders, rider.id, detailId) ?? null : null;

  // Do not expose local demo riders or local-only delivery/settlement mutations to Neon users.
  if (neonReadOnly) {
    return (
      <section role="status" data-testid="neon-rider-workflows-locked" className="card-premium rounded-[18px] p-5 space-y-3">
        <h2 className="text-lg font-extrabold text-ink">Rider App — Backend မချိတ်ဆက်ရသေးပါ</h2>
        <p className="text-sm leading-6 text-ink/70">
          Rider အကောင့်အတည်ပြုခြင်း၊ Rider identity ချိတ်ဆက်ခြင်း၊ Order assignment၊ Delivery status နှင့် Settlement API များ မပြီးစီးသေးပါ။
          လက်ရှိစက်ထဲရှိ နမူနာ Rider/Order များသည် အစစ်အမှန် ပို့ဆောင်ရေးတာဝန်များ မဟုတ်ပါ။
        </p>
        <p className="text-sm font-bold text-ink">
          Rider record ကို Neon user နှင့် လုံခြုံစွာချိတ်ဆက်ပြီး API authorization ပြည့်စုံမှသာ လုပ်ငန်းဆောင်တာများကို ဖွင့်ပေးပါမည်။
        </p>
      </section>
    );
  }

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
        {ambiguousRiderCount > 0 && (
          <p role="alert" data-testid="rider-ambiguous-identities"
            className="rounded-2xl bg-danger-soft px-4 py-3 text-sm font-semibold leading-relaxed text-danger ring-1 ring-danger/25">
            Rider ID ထပ်နေသော မှတ်တမ်း {ambiguousRiderCount} ခုကို လုံခြုံရေးအတွက် ရွေးချယ်ခွင့်မှ ဖယ်ထားပါတယ်။ Admin က ပြန်စစ်ပေးရန် လိုအပ်ပါတယ်။
          </p>
        )}
        {selectableRiders.length === 0 && state.riders.length > 0 && (
          <EmptyState title="အသုံးပြုနိုင်သော Rider မရှိပါ" body="Rider ID များ ထပ်နေသောကြောင့် Admin စစ်ဆေးပြီးမှ ဆက်လုပ်နိုင်ပါမယ်။" />
        )}
        {selectableRiders.map((r) => (
          <button
            key={r.id} type="button" data-testid={`rider-pick-${r.id}`} disabled={!r.isActive}
            onClick={() => setState((st) => (st ? { ...st, currentRiderId: r.id } : st))}
            className="card-premium block w-full rounded-[18px] p-4 text-left transition active:scale-[0.995] disabled:opacity-55"
          >
            <span className="flex items-center justify-between gap-3">
              <span className="min-w-0">
                <span className="block text-[17px] font-extrabold leading-normal">
                  {r.name}
                  {r.isDemo && <span className="ml-2 rounded-full bg-primary-soft px-2 py-0.5 text-xs font-bold text-primary ring-1 ring-primary/30">နမူနာ</span>}
                </span>
                <span className="mt-0.5 block text-sm text-ink/60">
                  {r.phone}{r.vehicleNote ? ` · ${r.vehicleNote}` : ""}
                </span>
              </span>
              <span className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-extrabold ${isRiderOnline(r) ? "bg-success-soft text-success ring-1 ring-success/30" : "bg-black/10 text-ink/55"}`}>
                {onlineLabel(r)}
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

  const queue = riderQueue(state.orders, rider.id, now);
  const stats = riderStats(state.orders, rider.id, now, 1);
  const online = isRiderOnline(rider);
  const readyToPickup = queue.pickup.filter((o) => o.status === "assigned");

  const riderId = rider.id;
  function setOnline(v: boolean) {
    setState((st) => {
      if (!st) return st;
      const latestRider = findUniqueRider(st.riders, riderId);
      if (!latestRider) return st;
      return {
        ...st,
        riders: st.riders.map((candidate) => candidate === latestRider
          ? { ...candidate, isOnline: v }
          : candidate),
      };
    });
    showToast(v ? "Online ဖြစ်ပြီးပါပြီ — Admin က order ပေးလို့ရပါပြီ" : "Offline ဖြစ်ပြီးပါပြီ — order အသစ် မရတော့ပါ");
  }

  return (
    <div className="rise space-y-3">
      <div className="hero-dark overflow-hidden rounded-[20px] p-4 text-white shadow-[0_10px_24px_-14px_rgba(7,46,44,0.6)]">
        <p className="text-xs font-extrabold uppercase tracking-[0.22em] text-primary-pale/80">{lockedRiderId ? "Rider · ကိုယ့်အကောင့်" : "Rider · ဒီစက်မှာပဲ ရွေးပြထားသည်"}</p>
        <div className="mt-1 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[21px] font-extrabold leading-normal">{rider.name}</h2>
            <p className="mt-0.5 text-sm text-white/70">{rider.phone}{rider.vehicleNote ? ` · ${rider.vehicleNote}` : ""}</p>
          </div>
          <span className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-extrabold ${online ? "bg-success text-white" : "bg-white/15 text-white/75"}`} data-testid="rider-online-state">
            {online ? "● Online" : "○ Offline"}
          </span>
        </div>

        <button
          type="button" data-testid="rider-online-toggle" aria-pressed={online}
          onClick={() => {
            if (online && queue.pickup.length + queue.delivering.length + queue.custodyAttention.length > 0) { setOfflineConfirm(true); return; }
            setOnline(!online);
          }}
          className={`mt-3 min-h-[56px] w-full rounded-full text-[16px] font-extrabold transition active:scale-[0.98] ${online ? "bg-white/12 text-white ring-1 ring-white/35" : "primary-grad text-primary-ink shadow-primary ring-1 ring-primary/50"}`}
        >
          {online ? "Offline လုပ်ရန် (order အသစ် မယူတော့ပါ)" : "Online လုပ်ရန် (order လက်ခံမယ်)"}
        </button>

        {!stats.isComplete && (
          <p role="alert" data-testid="rider-header-summary-incomplete"
            className="mt-3 rounded-xl bg-danger/20 px-3 py-2 text-xs font-semibold leading-relaxed text-white">
            ဒီနေ့ စာရင်းမပြည့်စုံပါ။ ငွေကြေးနှင့် ပို့ဆောင်မှု အချက်အလက်များကို စစ်ဆေးနေစဉ် ဖျောက်ထားသည်။
            {stats.issues.slice(0, 2).join(" · ")}
          </p>
        )}
        <div className="mt-3 grid grid-cols-4 gap-2 text-center">
          {[
            ["ဒီနေ့ ပို့ပြီး", stats.isComplete ? `${stats.deliveries} ခု` : "—"],
            ["COD အပ်ရန်", stats.isComplete ? formatMMK(stats.codCollected) : "—"],
            ["ပို့ဆောင်ခ", stats.isComplete ? formatMMK(stats.deliveryFees) : "—"],
            ["အချိန်မှန်", !stats.isComplete || stats.onTimePercent === null ? "—" : `${stats.onTimePercent}%`],
          ].map(([label, value]) => (
            <div key={label} className="rounded-[12px] bg-white/10 px-1.5 py-3">
              <p className="text-[15px] font-extrabold leading-normal text-primary-pale">{value}</p>
              <p className="mt-0.5 text-[11px] font-semibold text-white/65">{label}</p>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs leading-relaxed text-white/55">
          ပို့ဆောင်ခ ဘယ်သူ့ဝေစုလဲ မသတ်မှတ်ရသေးလို့ စုစုပေါင်းကိုပဲ ပြထားပါတယ်။
        </p>
      </div>

      {readyToPickup.length > 0 && tab === "queue" && (
        <button
          type="button" data-testid="rider-alert"
          onClick={() => setDetailId(readyToPickup[0].id)}
          className="flex min-h-[58px] w-full items-center justify-between gap-3 rounded-[18px] bg-danger px-4 text-left font-extrabold text-white shadow-lg active:scale-[0.99]"
        >
          <span>🔔 ဆိုင်မှာ သွားယူရန် အသင့်ဖြစ် {readyToPickup.length} ခု</span>
          <span aria-hidden>›</span>
        </button>
      )}

      <div className="glass-chip grid grid-cols-3 gap-1 rounded-full p-1" role="tablist" aria-label="Rider အပိုင်းများ">
        {([["queue", "ပို့ရန်"], ["earnings", "ဝင်ငွေ"], ["profile", "ကိုယ်ရေး"]] as [RiderTab, string][]).map(([key, label]) => (
          <button
            key={key} type="button" role="tab" aria-selected={tab === key} data-testid={`rider-tab-${key}`}
            onClick={() => setTab(key)}
            className={`min-h-[48px] rounded-full text-[15px] font-extrabold transition active:scale-[0.98] ${tab === key ? "primary-grad text-primary-ink shadow-primary" : "text-ink/65"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "queue" && (
        <RiderQueueList queue={queue} now={now} onOpen={setDetailId} />
      )}
      {tab === "earnings" && (
        <RiderEarnings state={state} rider={rider} now={now} showToast={showToast} onOpen={setDetailId} />
      )}
      {tab === "profile" && (
        <RiderProfile
          state={state} setState={setState} rider={rider} showToast={showToast}
          locked={Boolean(lockedRiderId)} online={online}
          onToggleOnline={() => (online && queue.pickup.length + queue.delivering.length + queue.custodyAttention.length > 0 ? setOfflineConfirm(true) : setOnline(!online))}
        />
      )}

      {offlineConfirm && (
        <ConfirmDialog
          title="Offline လုပ်မလား?"
          body={`ပို့ရန်/ဖြေရှင်းရန် ${queue.pickup.length + queue.delivering.length + queue.custodyAttention.length} ခု ရှိနေပါတယ်။ Offline လုပ်ရင် order အသစ် မရတော့ပေမယ့် လက်ရှိ order တွေကို ဆက်ပို့ရပါမယ်။`}
          confirmLabel="Offline လုပ်မယ်"
          onCancel={() => setOfflineConfirm(false)}
          onConfirm={() => { setOfflineConfirm(false); setOnline(false); }}
        />
      )}
    </div>
  );
}

function QueueCard({ order, now, onOpen }: { order: Order; now: number; onOpen: (id: string) => void }) {
  const overdue = isOverdue(order, now);
  const collect = amountToCollect(order);
  const minsLeft = Math.round((order.etaDeadline - now) / 60_000);
  return (
    <button
      type="button" data-testid={`rider-delivery-${order.id}`}
      onClick={() => onOpen(order.id)}
      className={`card-premium block w-full rounded-[18px] p-4 text-left transition active:scale-[0.995] ${overdue ? "ring-2 ring-danger/60" : ""}`}
    >
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-[17px] font-extrabold leading-normal">
            {order.shopName} → {order.wardName}
            {order.isDemo && <span className="ml-2 rounded-full bg-primary-soft px-2 py-0.5 text-xs font-bold text-primary ring-1 ring-primary/30">နမူနာ</span>}
          </span>
          <span className="mt-0.5 block text-sm font-semibold text-ink/55">{order.code} · {order.customerName} · ပစ္စည်း {order.items.reduce((a, i) => a + i.qty, 0)} ခု</span>
        </span>
        <span className="shrink-0 rounded-full bg-teal px-3 py-1.5 text-xs font-extrabold text-primary-pale ring-1 ring-primary/40">
          {STATUS_LABELS[order.status]}
        </span>
      </span>
      <span className="mt-3 flex items-end justify-between gap-3">
        <span className={`text-[15px] font-extrabold ${overdue ? "text-danger" : "text-teal"}`}>
          {formatClock(order.etaDeadline)} အတွင်း
          <span className="block text-[13px] font-bold">
            {overdue ? `အချိန် ${Math.abs(minsLeft)} မိနစ် ကျော်နေသည်` : `နောက် ${minsLeft} မိနစ်`}
          </span>
        </span>
        <span className="text-right">
          {collect > 0 ? (
            <>
              <span className="block text-[19px] font-extrabold leading-tight text-danger">{formatMMK(collect)}</span>
              <span className="text-[12px] font-bold text-ink/55">COD ကောက်ရန်</span>
            </>
          ) : (
            <span className="text-[14px] font-extrabold text-success">{PAYMENT_LABELS[order.paymentMethod]} · ကောက်စရာမရှိ</span>
          )}
        </span>
      </span>
    </button>
  );
}

function RiderQueueList({ queue, now, onOpen }: {
  queue: ReturnType<typeof riderQueue>; now: number; onOpen: (id: string) => void;
}) {
  // Ward sub-groups inside the pickup list (no fake distance/GPS).
  const wards: { ward: string; orders: Order[] }[] = [];
  for (const o of queue.pickup) {
    const g = wards.find((w) => w.ward === o.wardName);
    if (g) g.orders.push(o); else wards.push({ ward: o.wardName, orders: [o] });
  }
  return (
    <div className="space-y-3">
      {queue.ambiguousOrderCount > 0 && (
        <p data-testid="rider-queue-ambiguous-orders" className="rounded-[14px] bg-danger-soft px-4 py-3 text-sm font-semibold leading-relaxed text-danger" role="alert">
          Order ID ထပ်နေသော မှတ်တမ်း {queue.ambiguousOrderCount} ခုကို လုံခြုံရေးအတွက် Queue မှ ဖယ်ထားသည်။ Order များကို မဖွင့်နိုင်သေးပါ။ Admin ထံ အသိပေးပြီး Shop အလိုက် Order ID များကို စစ်ဆေးပါ။
        </p>
      )}
      <h3 className="text-[17px] font-extrabold">သွားယူရန် ({queue.pickup.length})</h3>
      {queue.pickup.length === 0 && (
        <EmptyState title="သွားယူရန် order မရှိပါ" body="Admin က order ပေးလာရင် ဒီနေရာမှာ ရောက်ရမည့်အချိန် အစဉ်လိုက် ပေါ်လာပါမယ်။" />
      )}
      {wards.map((g) => (
        <div key={g.ward} className="space-y-2">
          {wards.length > 1 && <p className="px-1 text-sm font-extrabold text-teal">📍 {g.ward} ({g.orders.length})</p>}
          {g.orders.map((o) => <QueueCard key={o.id} order={o} now={now} onOpen={onOpen} />)}
        </div>
      ))}

      {queue.custodyAttention.length > 0 && (
        <>
          <h3 className="text-[17px] font-extrabold text-danger">Custody မဖြေရှင်းရသေး ({queue.custodyAttention.length})</h3>
          <p className="rounded-[14px] bg-danger-soft px-4 py-3 text-sm font-semibold leading-relaxed text-danger" role="alert">
            Pickup ပြီးနောက် ပို့မရခဲ့သော order ဖြစ်သည်။ Admin ၏ အတည်ပြုညွှန်ကြားချက်မရမချင်း အစားအစာကို အခြားသူထံ မလွှဲပါနှင့်၊ မပယ်ဖျက်ပါနှင့်။
          </p>
          {queue.custodyAttention.map((o) => <QueueCard key={o.id} order={o} now={now} onOpen={onOpen} />)}
        </>
      )}

      <h3 className="text-[17px] font-extrabold">ပို့နေဆဲ ({queue.delivering.length})</h3>
      {queue.delivering.length === 0 && (
        <p className="rounded-[16px] bg-white/60 px-4 py-3 text-sm font-semibold text-ink/60 ring-1 ring-primary/15">ပို့နေဆဲ order မရှိပါ</p>
      )}
      {queue.delivering.map((o) => <QueueCard key={o.id} order={o} now={now} onOpen={onOpen} />)}

      {queue.doneToday.length > 0 && (
        <>
          <h3 className="text-[17px] font-extrabold">ဒီနေ့ ပြီးဆုံး ({queue.doneToday.length})</h3>
          {queue.doneToday.map((order) => {
            const t = deliveredTiming(order);
            return (
              <button key={order.id} type="button" data-testid={`rider-done-${order.id}`} onClick={() => onOpen(order.id)}
                className="card-premium block w-full rounded-[16px] px-4 py-3 text-left text-sm active:scale-[0.995]">
                <span className="font-bold">{order.code}</span> · {order.shopName} → {order.wardName}
                <span className="mt-0.5 block text-ink/60">
                  ပို့ပြီး {order.deliveredAt ? formatClock(order.deliveredAt) : ""} · COD {formatMMK(order.codCollected ?? 0)}
                  {t && <span className={t.onTime ? " font-bold text-success" : " font-bold text-danger"}> · {t.onTime ? "အချိန်မှန် ✓" : `${t.minutes} မိနစ် နောက်ကျ`}</span>}
                </span>
              </button>
            );
          })}
        </>
      )}
    </div>
  );
}

function ChangeCalculator({ total, given, setGiven }: {
  total: number; given: string; setGiven: (v: string) => void;
}) {
  const givenNum = Number(given);
  const valid = given.trim() !== "" && Number.isFinite(givenNum) && givenNum >= 0;
  const { change, shortBy } = valid ? changeDue(total, givenNum) : { change: 0, shortBy: 0 };
  return (
    <div className="rounded-2xl bg-white/70 px-4 py-3 ring-1 ring-primary/20">
      <p className="font-extrabold">အကြွေ တွက်ရန်</p>
      <div className="mt-2 flex gap-2">
        <input
          data-testid="rider-change-given" value={given} onChange={(e) => setGiven(e.target.value)}
          className={inputCls} inputMode="numeric" type="number" min={0}
          placeholder="Customer ပေးတဲ့ ငွေ" aria-label="Customer ပေးတဲ့ ငွေ"
        />
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {[5000, 10000, 20000, 50000].map((n) => (
          <Chip key={n} testId={`rider-change-chip-${n}`} active={givenNum === n} onClick={() => setGiven(String(n))}>
            {formatMMK(n)}
          </Chip>
        ))}
      </div>
      {valid && (
        <p className={`mt-2 text-[17px] font-extrabold ${shortBy > 0 ? "text-danger" : "text-success"}`} data-testid="rider-change-result" role="status">
          {shortBy > 0 ? `ငွေ ${formatMMK(shortBy)} လိုနေသေးသည်` : `အကြွေ ပြန်ပေးရန် ${formatMMK(change)}`}
        </p>
      )}
    </div>
  );
}

function RiderOrderDetail({ state, setState, showToast, order, rider, now, onBack }: {
  state: AppState; setState: SetState; showToast: (m: string) => void;
  order: Order; rider: Rider; now: number; onBack: () => void;
}) {
  const [sheet, setSheet] = useState<"deliver" | "fail" | "pickup-warn" | null>(null);
  const [codInput, setCodInput] = useState(String(order.total));
  const [codNote, setCodNote] = useState("");
  const [failReason, setFailReason] = useState("");
  const [error, setError] = useState("");
  const [given, setGiven] = useState("");
  const [noteInput, setNoteInput] = useState("");
  const shop = state.shops.find((s) => s.id === order.shopId);
  const shopWard = shop ? state.wards.find((w) => w.id === shop.wardId) : undefined;
  const collect = amountToCollect(order);
  const overdue = isOverdue(order, now);
  const checked = pickedCount(order);
  const step = order.status === "delivered" ? 3 : order.status === "picked_up" ? 2 : 1;

  // Close confirmation sheets only after the latest order state makes the action unavailable.
  // If a concurrent mutation rejects the action, the current status is unchanged and the sheet stays open.
  useEffect(() => {
    const stillEligible = sheet === "pickup-warn"
      ? order.status === "assigned"
      : sheet === "deliver"
        ? order.status === "picked_up"
        : sheet === "fail"
          ? order.status === "assigned" || order.status === "picked_up"
          : true;
    if (!stillEligible) setSheet(null);
  }, [sheet, order.status]);

  function doPickup() {
    const r = pickupOrder(order);
    if (!r.ok) { showToast("အခု ယူလို့မရသေးပါ — ဆိုင် အသင့်ဖြစ်မှ ယူပါ"); return; }
    applyRiderOrder(setState, order, rider.id, (current) => {
      const latest = pickupOrder(current);
      return latest.ok ? latest.order : null;
    });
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
    applyRiderOrder(setState, order, rider.id, (current) => {
      const latest = deliverOrder(current, {
        codCollected: current.paymentMethod === "cod" ? Number(codInput) : 0,
        codNote,
      });
      return latest.ok ? latest.order : null;
    });
  }

  function doFail() {
    const r = failDelivery(order, failReason);
    if (!r.ok) { setError("အကြောင်းရင်း ရွေးပေးပါ သို့မဟုတ် ရေးပေးပါ"); return; }
    applyRiderOrder(setState, order, rider.id, (current) => {
      const latest = failDelivery(current, failReason);
      return latest.ok ? latest.order : null;
    });
  }

  async function copyAddress() {
    const text = `${order.customerName} · ${order.phone}\n${order.wardName} — ${order.address}${order.landmark ? ` (${order.landmark})` : ""}`;
    showToast(await copyToClipboard(text) ? "လိပ်စာ ကူးပြီးပါပြီ" : "ကူးလို့မရပါ");
  }

  function addNote(text: string) {
    if (!text.trim()) return;
    applyRiderOrder(setState, order, rider.id, (current) => addRiderNote(current, text));
    setNoteInput("");
  }

  return (
    <div className="rise space-y-3">
      <button type="button" data-testid="rider-back" onClick={onBack}
        className="min-h-[48px] rounded-full bg-teal px-5 font-bold text-primary-pale shadow active:scale-[0.98]">
        ‹ ပို့ရန်စာရင်းသို့
      </button>

      <section className={`card-premium rounded-[20px] p-4 ${overdue ? "ring-2 ring-danger/60" : ""}`} data-testid={`rider-detail-${order.id}`}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[17px] font-extrabold leading-normal">{order.code}</h2>
            <p className={`mt-0.5 text-[15px] font-extrabold ${overdue ? "text-danger" : "text-teal"}`}>
              ရောက်ရမည့်အချိန် {formatClock(order.etaDeadline)} အတွင်း{overdue ? " · အချိန်ကျော်နေသည်" : ""}
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-teal px-3 py-1.5 text-xs font-extrabold text-primary-pale ring-1 ring-primary/40">
            {STATUS_LABELS[order.status]}
          </span>
        </div>

        <ol className="mt-4 grid grid-cols-3 gap-1.5 text-center" aria-label="ပို့ဆောင်မှု အဆင့်များ">
          {["ဆိုင်မှာ ယူရန်", "ပို့နေဆဲ", "ပို့ပြီး"].map((label, i) => (
            <li key={label} className={`rounded-full px-2 py-2 text-[13px] font-extrabold ${step > i ? "primary-grad text-primary-ink shadow-primary" : "bg-black/8 text-ink/50"}`}>
              {step > i ? "✓ " : `${i + 1}. `}{label}
            </li>
          ))}
        </ol>

        <div className="mt-4 space-y-3 text-[15px] leading-relaxed">
          <div className="rounded-2xl bg-white/70 px-4 py-3 ring-1 ring-primary/20">
            <p className="text-[16px] font-extrabold">၁။ ဆိုင်မှာ ယူရန်</p>
            <p className="mt-0.5 text-ink/80">
              <b>{order.shopName}</b>{shopWard ? ` · ${shopWard.name}` : ""}
              {shop?.address ? <span className="block">{shop.address}{shop.landmark ? ` (${shop.landmark})` : ""}</span> : null}
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {shop?.phone ? (
                <a href={`tel:${shop.phone}`} data-testid="rider-call-shop"
                  className="flex min-h-[50px] items-center justify-center rounded-full bg-teal px-3 font-extrabold text-primary-pale active:scale-[0.98]">
                  ဆိုင်ကို ဖုန်းခေါ်ရန်
                </a>
              ) : <span className="flex min-h-[50px] items-center justify-center rounded-full bg-black/8 px-3 text-sm font-bold text-ink/50">ဆိုင်ဖုန်း မရှိပါ</span>}
              <a href={mapsSearchUrl([order.shopName, shop?.address, shopWard?.name, state.cityName])}
                target="_blank" rel="noreferrer" data-testid="rider-maps-shop"
                className="flex min-h-[50px] items-center justify-center rounded-full bg-white px-3 font-extrabold text-teal ring-1 ring-teal/35 active:scale-[0.98]">
                မြေပုံမှာ ရှာရန် ↗
              </a>
            </div>

            <p className="mt-3 font-extrabold">ပစ္စည်း စစ်ရန် ({checked}/{order.items.length})</p>
            <div className="mt-1.5 space-y-1.5">
              {order.items.map((item, idx) => {
                const key = pickedItemKey(item, idx);
                const on = (order.pickedItemKeys ?? []).includes(key);
                return (
                  <button
                    key={key} type="button" data-testid={`rider-check-${idx}`} aria-pressed={on}
                    onClick={() => applyRiderOrder(setState, order, rider.id, (current) => togglePickedItem(current, key))}
                    className={`flex min-h-[54px] w-full items-center gap-3 rounded-2xl px-3 text-left ring-1 transition active:scale-[0.99] ${on ? "bg-success-soft ring-success/35" : "bg-white ring-primary/20"}`}
                  >
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[16px] font-extrabold ${on ? "bg-success text-white" : "bg-black/10 text-ink/45"}`} aria-hidden>
                      {on ? "✓" : idx + 1}
                    </span>
                    <span className={`min-w-0 flex-1 font-bold ${on ? "text-ink/55 line-through" : ""}`}>
                      {item.name}{item.option ? ` (${item.option})` : ""} × {item.qty}
                    </span>
                    <span className="shrink-0 font-semibold text-ink/60">{formatMMK(item.unitPrice * item.qty)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-2xl bg-white/70 px-4 py-3 ring-1 ring-primary/20">
            <p className="text-[16px] font-extrabold">၂။ Customer ဆီ ပို့ရန်</p>
            <p className="mt-0.5 text-ink/80"><b>{order.customerName}</b> · {order.wardName}</p>
            <p className="text-[16px] font-semibold text-ink/85">{order.address}{order.landmark ? ` (${order.landmark})` : ""}</p>
            {order.note && <p className="mt-1 rounded-xl bg-primary-soft px-3 py-2 font-semibold text-teal">မှတ်ချက်: {order.note}</p>}
            <a
              href={`tel:${order.phone}`} data-testid="rider-call-customer"
              className="primary-grad mt-3 flex min-h-[56px] items-center justify-center rounded-full px-5 text-[16px] font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 active:scale-[0.98]"
            >
              📞 ဖုန်းခေါ်ရန် · {order.phone}
            </a>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button type="button" data-testid="rider-copy-address" onClick={copyAddress}
                className="min-h-[50px] rounded-full bg-white font-extrabold text-teal ring-1 ring-teal/35 active:scale-[0.98]">
                လိပ်စာ ကူးရန်
              </button>
              <a href={mapsSearchUrl([order.address, order.landmark, order.wardName, state.cityName])}
                target="_blank" rel="noreferrer" data-testid="rider-maps-customer"
                className="flex min-h-[50px] items-center justify-center rounded-full bg-white px-3 font-extrabold text-teal ring-1 ring-teal/35 active:scale-[0.98]">
                မြေပုံမှာ ရှာရန် ↗
              </a>
            </div>
            <p className="mt-1.5 text-xs text-ink/50">မြေပုံခလုတ်က လိပ်စာစာသားနဲ့ Google Maps မှာ ရှာပေးတာပါ — GPS tracking မဟုတ်ပါ။</p>
          </div>

          <div className={`rounded-2xl px-4 py-3 ring-1 ${collect > 0 ? "bg-danger-soft ring-danger/25" : "bg-success-soft ring-success/25"}`}>
            {collect > 0 ? (
              <p className="text-[19px] font-extrabold text-danger">ကောက်ရန် (COD) · {formatMMK(collect)}</p>
            ) : (
              <p className="text-[16px] font-extrabold text-success">
                ကောက်စရာ မရှိပါ — {PAYMENT_LABELS[order.paymentMethod]} နဲ့ ကြိုချေထားပြီးသား (လက်ခံအတည်ပြုပုံစံ)
              </p>
            )}
            <p className="mt-0.5 text-ink/65">
              အစားအစာ {formatMMK(order.subtotal)} + ပို့ဆောင်ခ {formatMMK(order.deliveryFee)} = {formatMMK(order.total)}
            </p>
          </div>

          {collect > 0 && order.status !== "delivered" && (
            <ChangeCalculator total={order.total} given={given} setGiven={setGiven} />
          )}

          <div className="rounded-2xl bg-white/70 px-4 py-3 ring-1 ring-primary/20">
            <p className="font-extrabold">ဆက်သွယ်မှု မှတ်တမ်း</p>
            {(order.riderNotes ?? []).length === 0 && (
              <p className="mt-1 text-sm text-ink/55">မှတ်တမ်း မရှိသေးပါ</p>
            )}
            {(order.riderNotes ?? []).map((n, i) => (
              <p key={i} className="mt-1 text-sm text-ink/75" data-testid={`rider-note-${i}`}>
                <b>{formatClock(n.at)}</b> · {n.text}
              </p>
            ))}
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              <Chip testId="rider-unreachable" onClick={() => addNote("Customer ဖုန်းမကိုင်ပါ")}>ဖုန်းမကိုင် မှတ်ရန်</Chip>
              <Chip testId="rider-arrived-note" onClick={() => addNote("လိပ်စာရှေ့ ရောက်ပြီ")}>ရောက်ပြီ မှတ်ရန်</Chip>
            </div>
            <div className="mt-2 flex gap-2">
              <input data-testid="rider-note-input" value={noteInput} onChange={(e) => setNoteInput(e.target.value)}
                className={inputCls} placeholder="အခြား မှတ်ချက် ရေးရန်" aria-label="Rider မှတ်ချက်" />
              <button type="button" data-testid="rider-note-add" onClick={() => addNote(noteInput)}
                className="min-h-[50px] shrink-0 rounded-2xl bg-teal px-5 font-extrabold text-primary-pale active:scale-[0.98]">
                မှတ်ရန်
              </button>
            </div>
          </div>
        </div>
      </section>

      {(order.status === "accepted" || order.status === "preparing") && (
        <p className="rounded-2xl bg-primary-soft px-4 py-3 text-sm font-semibold leading-relaxed text-teal ring-1 ring-primary/30" role="status">
          ဆိုင် ပြင်ဆင်နေဆဲပါ။ အသင့်ဖြစ်ပြီဆိုမှ “ယူပြီ” နှိပ်လို့ရပါမယ် — ဆိုင်ဆီ ကြိုသွားထားလို့ရပါတယ်။
        </p>
      )}
      {order.status === "delivery_failed" && (
        <p className="rounded-2xl bg-danger-soft px-4 py-3 font-semibold leading-relaxed text-danger ring-1 ring-danger/25" role="status">
          ပို့လို့မရခဲ့ — {order.deliveryFailReason ?? ""}။ {hasPickupEvidence(order)
            ? "Pickup ပြီးထားသဖြင့် အစားအစာကို မလွှဲမပြောင်းဘဲ ထိန်းထားပြီး Admin ၏ ညွှန်ကြားချက်ကို စောင့်ပါ။"
            : "Admin ဆုံးဖြတ်ချက်ကို စောင့်ပါ။"}
        </p>
      )}
      {order.status === "delivered" && (
        <p className="rounded-2xl bg-success-soft px-4 py-3 font-semibold leading-relaxed text-success ring-1 ring-success/25" role="status">
          ပို့ဆောင်ပြီး {order.deliveredAt ? formatClock(order.deliveredAt) : ""} · COD ကောက်ထား {formatMMK(order.codCollected ?? 0)}
          {order.codNote ? ` · ${order.codNote}` : ""}
        </p>
      )}

      <div className="space-y-2">
        {order.status === "assigned" && (
          <button type="button" data-testid="rider-pickup"
            onClick={() => (allItemsPicked(order) ? doPickup() : setSheet("pickup-warn"))}
            className="primary-grad min-h-[64px] w-full rounded-full px-5 text-[17px] font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 transition active:scale-[0.98]">
            ဆိုင်က ယူပြီ — ပို့ဆောင်မယ်
          </button>
        )}
        {order.status === "picked_up" && (
          <button type="button" data-testid="rider-delivered"
            onClick={() => { setError(""); setCodInput(String(order.total)); setSheet("deliver"); }}
            className="primary-grad min-h-[64px] w-full rounded-full px-5 text-[17px] font-extrabold text-primary-ink shadow-primary ring-1 ring-primary/50 transition active:scale-[0.98]">
            ပို့ဆောင်ပြီးပြီ
          </button>
        )}
        {(order.status === "assigned" || order.status === "picked_up") && (
          <button
            type="button" data-testid="rider-fail"
            onClick={() => { setError(""); setFailReason(""); setSheet("fail"); }}
            className="min-h-[54px] w-full rounded-full bg-danger-soft font-extrabold text-danger ring-1 ring-danger/25 active:scale-[0.98]"
          >
            ပို့လို့မရပါ
          </button>
        )}
      </div>

      {sheet === "pickup-warn" && (
        <Sheet title="ပစ္စည်း အကုန် စစ်ပြီးပြီလား?" onClose={() => setSheet(null)}>
          <div className="space-y-3">
            <p className="leading-relaxed text-ink/80" data-testid="rider-pickup-warn-text">
              ပစ္စည်း {order.items.length} မျိုးထဲက <b>{checked} မျိုး</b>ပဲ စစ်ထားပါတယ်။
              ကျန်တာ ဆိုင်မှာ ပါမပါ သေချာစစ်ပြီးမှ ယူပါ။
            </p>
            <PrimaryBtn testId="rider-pickup-confirm" onClick={doPickup}>စစ်ပြီးပြီ — ယူမယ်</PrimaryBtn>
            <button type="button" onClick={() => setSheet(null)}
              className="glass-chip min-h-[50px] w-full rounded-full font-bold active:scale-[0.98]">
              ပြန်စစ်မယ်
            </button>
          </div>
        </Sheet>
      )}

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
                <ChangeCalculator total={order.total} given={given} setGiven={setGiven} />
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
              className="min-h-[54px] w-full rounded-full bg-danger font-extrabold text-white shadow active:scale-[0.98]">
              ပို့လို့မရကြောင်း မှတ်မယ်
            </button>
          </div>
        </Sheet>
      )}
      <p className="text-center text-xs text-ink/50">Rider: {rider.name}</p>
    </div>
  );
}

function RiderEarnings({ state, rider, now, showToast, onOpen }: {
  state: AppState; rider: Rider; now: number; showToast: (m: string) => void; onOpen: (id: string) => void;
}) {
  const today = riderStats(state.orders, rider.id, now, 1);
  const week = riderStats(state.orders, rider.id, now, 7);
  const byDay = riderEarningsByDay(state.orders, rider.id, now, 7);
  const maxFees = Math.max(1, ...byDay.map((d) => d.deliveryFees));
  const handedIn = Boolean(state.settlementMarks?.[settlementMarkKey(dayLabel(now), "rider", rider.id)]);
  const history = state.orders
    .filter((o) => o.riderId === rider.id && o.status === "delivered" && o.deliveredAt !== undefined &&
      o.deliveredAt >= now - 7 * 24 * 60 * 60 * 1000)
    .sort((a, b) => (b.deliveredAt ?? 0) - (a.deliveredAt ?? 0));

  async function copySummary() {
    const text = riderDailySummaryText(rider.name, today, now, handedIn);
    showToast(await copyToClipboard(text) ? "နေ့စဉ်အကျဉ်း ကူးပြီးပါပြီ" : "ကူးလို့မရပါ");
  }

  const statCard = (title: string, s: typeof today, testId: string) => (
    <section className="card-premium rounded-[18px] p-4" data-testid={testId}>
      <h3 className="text-[16px] font-extrabold">{title}</h3>
      {!s.isComplete && <div role="alert" data-testid={`${testId}-incomplete`} className="mt-3 rounded-xl bg-danger-soft p-3 text-sm font-semibold text-danger">
        စာရင်းမပြည့်စုံပါ။ ငွေကြေးပမာဏများကို ဖျောက်ထားသည်။ {s.issues.slice(0, 3).join(" · ")}
      </div>}
      <div className="mt-3 grid grid-cols-2 gap-2 text-center">
        {[
          ["ပို့ပြီး", s.isComplete ? `${s.deliveries} ခု` : "—"],
          ["အချိန်မှန်", !s.isComplete || s.onTimePercent === null ? "—" : `${s.onTimePercent}%`],
          ["COD အပ်ရန်", s.isComplete ? formatMMK(s.codCollected) : "—"],
          ["ပို့ဆောင်ခ စုစု", s.isComplete ? formatMMK(s.deliveryFees) : "—"],
        ].map(([label, value]) => (
          <div key={label} className="rounded-[12px] bg-white/65 px-2 py-3 ring-1 ring-primary/15">
            <p className="text-[16px] font-extrabold leading-normal">{value}</p>
            <p className="mt-0.5 text-xs font-semibold text-ink/55">{label}</p>
          </div>
        ))}
      </div>
    </section>
  );

  return (
    <div className="space-y-3">
      {statCard("ဒီနေ့", today, "rider-earnings-today")}
      {today.isComplete ? <p className={`rounded-[16px] px-4 py-3 font-bold ring-1 ${handedIn ? "bg-success-soft text-success ring-success/30" : "bg-primary-soft text-teal ring-primary/30"}`} data-testid="rider-cod-handed">
        {handedIn ? "✓ ဒီနေ့ COD ငွေ Admin ကို အပ်ပြီး မှတ်ထားပါတယ်" : `ဒီနေ့ COD ${formatMMK(today.codCollected)} Admin ကို အပ်ရန် ကျန်ပါတယ်`}
      </p> : <p role="alert" data-testid="rider-cod-handed-incomplete" className="rounded-[16px] bg-danger-soft px-4 py-3 font-bold text-danger">
        COD အပ်ငွေစာရင်း မပြည့်စုံပါ။ Admin ထံ မအပ်မီ Order များကို စစ်ဆေးပါ။
      </p>}
      {statCard("နောက်ဆုံး ၇ ရက်", week, "rider-earnings-week")}

      <section className="card-premium rounded-[18px] p-4" aria-label="၇ ရက် ပို့ဆောင်ခ">
        <h3 className="font-extrabold">ရက်အလိုက် ပို့ဆောင်ခ</h3>
        {!byDay.every((d) => d.isComplete) ? <p role="alert" className="mt-3 rounded-xl bg-danger-soft p-3 text-sm font-semibold text-danger">ရက်အလိုက် ငွေစာရင်း မပြည့်စုံပါ။ Chart ကို မပြထားပါ။</p> : <div className="mt-3 flex items-end gap-1.5" aria-hidden>
          {byDay.map((d) => (
            <div key={d.dayTs} className="flex flex-1 flex-col items-center gap-1">
              <span className="text-[10px] font-bold text-ink/55">{d.deliveries || ""}</span>
              <div className="primary-grad w-full rounded-t-md" style={{ height: `${Math.max(6, (d.deliveryFees / maxFees) * 64)}px` }} />
              <span className="text-[10px] font-semibold text-ink/50">{new Date(d.dayTs).getDate()}</span>
            </div>
          ))}
        </div>}
        <p className="mt-2 text-xs text-ink/55">ပို့ဆောင်ခ ဝေစု မသတ်မှတ်ရသေးလို့ စုစုပေါင်းကိုပဲ ပြထားပါတယ် — ကိုယ်ရမယ့်ငွေလို့ မဆိုလိုပါ။</p>
      </section>

      <button type="button" data-testid="rider-copy-summary" onClick={copySummary}
        className="min-h-[54px] w-full rounded-full bg-teal font-extrabold text-primary-pale shadow active:scale-[0.98]">
        နေ့စဉ်အကျဉ်း ကူးရန်
      </button>

      <h3 className="text-[17px] font-extrabold">ပို့ဆောင်မှု မှတ်တမ်း (၇ ရက်)</h3>
      {history.length === 0 && <EmptyState title="မှတ်တမ်း မရှိသေးပါ" body="ပို့ဆောင်ပြီးတဲ့ order တွေ ဒီနေရာမှာ ပေါ်လာပါမယ်။" />}
      {history.map((order) => {
        const t = deliveredTiming(order);
        return (
          <button key={order.id} type="button" data-testid={`rider-history-${order.id}`} onClick={() => onOpen(order.id)}
            className="card-premium block w-full rounded-[16px] px-4 py-3 text-left text-sm active:scale-[0.995]">
            <span className="font-bold">{order.code}</span> · {order.shopName} → {order.wardName}
            <span className="mt-0.5 block text-ink/60">
              {order.deliveredAt ? `${dayLabel(order.deliveredAt)} ${formatClock(order.deliveredAt)}` : ""} · COD {formatMMK(order.codCollected ?? 0)} · ပို့ခ {formatMMK(order.deliveryFee)}
              {t && <span className={t.onTime ? " font-bold text-success" : " font-bold text-danger"}> · {t.onTime ? "အချိန်မှန် ✓" : `${t.minutes} မိနစ် နောက်ကျ`}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function RiderProfile({ state, setState, rider, showToast, locked, online, onToggleOnline }: {
  state: AppState; setState: SetState; rider: Rider; showToast: (m: string) => void;
  locked: boolean; online: boolean; onToggleOnline: () => void;
}) {
  const [name, setName] = useState(rider.name);
  const [phone, setPhone] = useState(rider.phone);
  const [vehicle, setVehicle] = useState(rider.vehicleNote);
  const [error, setError] = useState("");
  void state;

  function save() {
    if (!name.trim()) { setError("နာမည် ထည့်ပေးပါ"); return; }
    if (!isValidMyanmarPhone(phone)) { setError("ဖုန်းနံပါတ် မှန်အောင် ထည့်ပေးပါ (ဥပမာ 09123456789)"); return; }
    const cleanPhone = normalizePhone(phone);
    setState((st) => {
      if (!st) return st;
      const latestRider = findUniqueRider(st.riders, rider.id);
      if (!latestRider) return st;
      return {
        ...st,
        riders: st.riders.map((candidate) => candidate === latestRider
          ? { ...candidate, name: name.trim(), phone: cleanPhone, vehicleNote: vehicle.trim() }
          : candidate),
        // Keep the name/phone customers see on live orders in sync only after
        // the canonical Rider identity has been revalidated as unique.
        orders: st.orders.map((o) => (o.riderId === rider.id && o.status !== "delivered"
          ? { ...o, riderName: name.trim(), riderPhone: cleanPhone } : o)),
      };
    });
    setError("");
    showToast("ကိုယ်ရေးအချက်အလက် သိမ်းပြီးပါပြီ");
  }

  return (
    <div className="space-y-3">
      <section className="card-premium space-y-3 rounded-[18px] p-4">
        <h3 className="text-[16px] font-extrabold">ကိုယ်ရေးအချက်အလက်</h3>
        <Field label="နာမည်">
          <input data-testid="rider-profile-name" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
        </Field>
        <Field label="ဖုန်းနံပါတ်">
          <input data-testid="rider-profile-phone" value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} inputMode="tel" />
        </Field>
        <Field label="ယာဉ် မှတ်ချက်">
          <input data-testid="rider-profile-vehicle" value={vehicle} onChange={(e) => setVehicle(e.target.value)} className={inputCls} placeholder="ဥပမာ — ဆိုင်ကယ်" />
        </Field>
        {error && <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 font-medium text-danger">{error}</p>}
        <PrimaryBtn testId="rider-profile-save" onClick={save}>သိမ်းရန်</PrimaryBtn>
      </section>

      <section className="card-premium rounded-[18px] p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="font-extrabold">{online ? "Online" : "Offline"}</h3>
            <p className="mt-0.5 text-sm text-ink/60">
              {online ? "Admin က order အသစ် ပေးလို့ရပါတယ်" : "Order အသစ် မရပါ — Admin မြင်ရပါတယ်"}
            </p>
          </div>
          <Toggle label="Online / Offline" testId="rider-profile-online" on={online} onChange={() => onToggleOnline()} />
        </div>
        {!rider.isActive && (
          <p className="mt-2 rounded-xl bg-danger-soft px-3 py-2 text-sm font-semibold text-danger">
            Admin က နားထားပါတယ် — Online လုပ်ထားလည်း order မရပါ။
          </p>
        )}
      </section>

      {!locked && (
        <button type="button" data-testid="rider-change"
          onClick={() => setState((st) => (st ? { ...st, currentRiderId: null } : st))}
          className="min-h-[52px] w-full rounded-full bg-white/75 font-extrabold text-teal ring-1 ring-teal/30 active:scale-[0.98]">
          Rider ပြောင်းရန် (ဒီစက်မှာပဲ ရွေးပြထားသည်)
        </button>
      )}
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
      const matches = st.riders.filter((candidate) => candidate.id === rider.id);
      if (matches.length > 1) return st;
      return {
        ...st,
        riders: matches.length === 1
          ? st.riders.map((candidate) => candidate === matches[0] ? rider : candidate)
          : [...st.riders, rider],
      };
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
      {state.riders.map((rider, index) => {
        const unique = findUniqueRider(state.riders, rider.id) === rider;
        const active = riderActiveDeliveries(state.orders, rider.id);
        const summary = riderDaySummary(state.orders, rider.id, now);
        return (
          <article key={`${rider.id}:${index}`} className="card-premium rounded-[16px] p-3" data-testid={`admin-rider-${rider.id}-${index}`}>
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
                <p className={`mt-1 text-sm font-bold ${isRiderOnline(rider) ? "text-success" : "text-ink/50"}`} data-testid={`admin-rider-status-${rider.id}`}>
                  {!rider.isActive ? "နားထားသည် (Admin)" : rider.isOnline === false ? "Offline (rider ကိုယ်တိုင်)" : "Online · ပို့ဆောင်နေသည်"}
                </p>
              </div>
              {unique ? (
                <Toggle
                  label={`${rider.name} ပို့ဆောင်/နား`} on={rider.isActive}
                  onChange={(v) => {
                    upsertRider({ ...rider, isActive: v });
                    showToast(v ? `${rider.name} ပြန်ပို့ဆောင်ပါပြီ` : `${rider.name} နားထားပြီးပါပြီ`);
                  }}
                />
              ) : (
                <span className="rounded-full bg-danger-soft px-3 py-2 text-xs font-bold text-danger">ID ထပ်နေသည်</span>
              )}
            </div>
            {!summary.isComplete && <p role="alert" data-testid={`admin-rider-summary-incomplete-${rider.id}`} className="mt-2 text-xs font-semibold text-danger">Order ငွေစာရင်း စစ်ဆေးရန်လိုသည်။</p>}
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              {[
                ["ပို့နေဆဲ", `${active.length} ခု`],
                ["ဒီနေ့ ပို့ပြီး", summary.isComplete ? `${summary.deliveries} ခု` : "စာရင်းမပြည့်"],
                ["COD အပ်ရန်", summary.isComplete ? formatMMK(summary.codCollected) : "—"],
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
            {unique ? (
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
            ) : (
              <p role="alert" className="mt-3 rounded-xl bg-danger-soft px-3 py-2 text-sm font-semibold text-danger">
                Rider ID တူညီသော မှတ်တမ်းများရှိနေသောကြောင့် ပြင်ဆင်ခြင်း၊ ရပ်နားခြင်းနှင့် ဖျက်ခြင်းကို ပိတ်ထားပါတယ်။ Admin စစ်ဆေးရန်လိုပါတယ်။
              </p>
            )}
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
            const target = findUniqueRider(state.riders, deleteId);
            if (!target) {
              setDeleteId(null);
              showToast("Rider ID မထူးခြားတော့ပါ — Admin ပြန်စစ်ရန်လိုပါတယ်");
              return;
            }
            setState((st) => {
              if (!st) return st;
              const latest = findUniqueRider(st.riders, deleteId);
              if (!latest) return st;
              return {
                ...st,
                riders: st.riders.filter((candidate) => candidate !== latest),
                currentRiderId: st.currentRiderId === deleteId ? null : st.currentRiderId,
              };
            });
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
  const waitingCandidates = state.orders.filter((o) => o.status === "ready" && !o.riderId);
  const waiting = waitingCandidates.filter((o) => findUniqueOrder(state.orders, o.id, o.shopId) === o);
  const onlineRiders = state.riders.filter(isRiderOnline);
  const activeRiders = onlineRiders.filter((r) => findUniqueRider(state.riders, r.id) === r);
  const ambiguousWaitingCount = waitingCandidates.length - waiting.length;
  const ambiguousOnlineRiderCount = onlineRiders.length - activeRiders.length;
  if (waiting.length === 0) {
    return (
      <section className="card-premium rounded-[16px] p-3.5" data-testid="assign-board">
        <h3 className="font-extrabold">Rider ပေးရန် စောင့်နေတဲ့ order</h3>
        {ambiguousWaitingCount > 0 ? (
          <p role="alert" className="mt-1 text-sm font-semibold text-danger">
            Order ID ထပ်နေသော Order {ambiguousWaitingCount} ခုကို လုံခြုံရေးအတွက် ခန့်အပ်မှုမှ ပိတ်ထားပါတယ်။ Admin စစ်ဆေးရန်လိုအပ်ပါတယ်။
          </p>
        ) : (
          <p className="mt-1 text-sm font-semibold text-success">✓ အသင့်ဖြစ်ပြီး rider မပေးရသေးတာ မရှိပါ</p>
        )}
      </section>
    );
  }
  return (
    <section className="card-premium space-y-2.5 rounded-[16px] p-3.5" data-testid="assign-board" aria-label="Rider ပေးရန်">
      <h3 className="font-extrabold text-danger">Rider ပေးရန် စောင့်နေသည် ({waiting.length})</h3>
      {(ambiguousWaitingCount > 0 || ambiguousOnlineRiderCount > 0) && (
        <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-sm font-semibold text-danger">
          {ambiguousWaitingCount > 0 ? `Order ID မရှင်းလင်းသော ${ambiguousWaitingCount} ခု` : ""}
          {ambiguousWaitingCount > 0 && ambiguousOnlineRiderCount > 0 ? " · " : ""}
          {ambiguousOnlineRiderCount > 0 ? `Rider ID မရှင်းလင်းသော ${ambiguousOnlineRiderCount} ခု` : ""}
          {" "}ကို ခန့်အပ်မှုမှ ပိတ်ထားပါတယ်။ Admin စစ်ဆေးရန်လိုအပ်ပါတယ်။
        </p>
      )}
      {waiting.map((order) => (
        <div key={`${order.shopId}:${order.id}`} className="rounded-[12px] bg-white/70 px-3 py-2.5 ring-1 ring-danger/20">
          <p className="text-sm font-extrabold">
            {order.code} · {order.shopName}
            <span className="block text-[13px] font-semibold text-ink/60">
              {order.wardName} · ရောက်ရမည် {formatClock(order.etaDeadline)} အတွင်း
              {now > order.etaDeadline ? " · အချိန်ကျော်နေသည်" : ""}
            </span>
          </p>
          {activeRiders.length === 0 ? (
            <p className="mt-1.5 text-sm text-ink/65">Online rider မရှိပါ — အောက်မှာ rider ထည့်/ဖွင့်ပေးပါ၊ rider ကိုယ်တိုင် Online လုပ်ဖို့လည်း လိုပါတယ်။</p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {activeRiders.map((r) => (
                <Chip key={r.id} testId={`board-assign-${order.shopId}-${order.id}-${r.id}`}
                  onClick={() => {
                    applyOrder(setState, order, (current, currentState) => {
                      const latestRider = findUniqueRider(currentState.riders, r.id);
                      if (!latestRider) return null;
                      const result = assignRider(current, latestRider);
                      return result.ok ? result.order : null;
                    });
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
      vehicleNote: vehicle.trim(), isActive, isOnline: initial?.isOnline ?? true, isDemo: initial?.isDemo,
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
    a.download = `bigbig-settlement-${dayLabel(dayTs)}.csv`;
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

      {!report.isComplete && (
        <section role="alert" aria-live="assertive" data-testid="settlement-incomplete"
          className="space-y-2 rounded-[18px] border border-danger/40 bg-danger-soft p-4 text-danger">
          <h3 className="font-extrabold">ငွေရှင်းတမ်း စာရင်းမပြည့်စုံပါ</h3>
          <p className="text-sm leading-relaxed">မှားယွင်းသော သို့မဟုတ် မပြည့်စုံသော Order မှတ်တမ်းရှိနေသောကြောင့် ငွေကြေးပမာဏများကို မတွက်ပြထားပါ။ မူရင်း Order မှတ်တမ်းကို စစ်ဆေးပြင်ဆင်ပြီးမှ ငွေရှင်းပါ။</p>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {report.issues.slice(0, 20).map((issue, index) => (
              <li key={`${issue.orderId}-${index}`}>{issue.orderId ? `${issue.orderId}: ` : "Report: "}{issue.reason}</li>
            ))}
          </ul>
          {report.issues.length > 20 && <p className="text-sm font-semibold">အခြား {report.issues.length - 20} ခု ထပ်မံတွေ့ရှိထားပါသည်။</p>}
        </section>
      )}
      {report.isComplete && (<>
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
      </>)}
    </div>
  );
}
