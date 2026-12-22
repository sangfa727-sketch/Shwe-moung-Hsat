"use client";
import React, { useEffect, useState } from "react";
import type { AppState, SavedAddress, Shop } from "@/lib/types";
import { formatMMK, isShopOpenNow } from "@/lib/logic";
import {
  defaultAddress, deleteAddress, ensureCustomer, isAddressWardValid, isFavourite,
  recentlyOrderedShops, setDefaultAddress, shopClosedLabel,
  toggleFavourite, upsertAddress,
} from "@/lib/customer-logic";
import { isShopApproved } from "@/lib/shop-registration";
import { isValidMyanmarPhone, normalizePhone } from "@/lib/order-logic";
import { Chip, ConfirmDialog, EmptyState, Field, PrimaryBtn, Sheet, inputCls } from "./ui";

type SetState = React.Dispatch<React.SetStateAction<AppState | null>>;

export function FavouriteButton({ active, onToggle, testId, shopName }: {
  active: boolean; onToggle: () => void; testId?: string; shopName: string;
}) {
  return (
    <button type="button" data-testid={testId} aria-pressed={active}
      aria-label={active ? `${shopName} ကို အကြိုက်ဆုံးက ဖယ်ရန်` : `${shopName} ကို အကြိုက်ဆုံး ထည့်ရန်`}
      onClick={(e) => { e.stopPropagation(); onToggle(); }}
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition active:scale-90 ${
        active ? "bg-danger-soft text-danger ring-1 ring-danger/30" : "glass-chip text-ink/45"
      }`}>
      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden
        fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
        <path d="M12 20.5C7 16.5 3.5 13.2 3.5 9.6 3.5 6.9 5.6 5 8 5c1.6 0 3.1.9 4 2.2C12.9 5.9 14.4 5 16 5c2.4 0 4.5 1.9 4.5 4.6 0 3.6-3.5 6.9-8.5 10.9z" />
      </svg>
    </button>
  );
}

export function toggleFavouriteInState(
  setState: SetState, shop: Shop, showToast: (m: string) => void, authEnabled = false,
) {
  let added = false;
  setState((s) => {
    if (!s) return s;
    const customer = ensureCustomer(s.customer);
    added = !isFavourite(customer, shop.id);
    return { ...s, customer: toggleFavourite(customer, shop.id) };
  });
  showToast(authEnabled
    ? (added ? `${shop.name} ကို အကြိုက်ဆုံးအဖြစ် လက်ရှိ Session အတွင်း ယာယီထည့်ထားပါတယ်` : `${shop.name} ကို လက်ရှိ Session အတွင်းမှ ဖယ်ရှားပြီးပါပြီ`)
    : (added ? `${shop.name} ကို အကြိုက်ဆုံး ထည့်ပြီးပါပြီ` : `${shop.name} ကို အကြိုက်ဆုံးက ဖယ်ပြီးပါပြီ`));
}

/* ------------------------- Address manager ------------------------- */

export function AddressManager({ state, setState, showToast, authEnabled }: {
  state: AppState; setState: SetState; showToast: (m: string) => void; authEnabled: boolean;
}) {
  const customer = ensureCustomer(state.customer);
  const [editing, setEditing] = useState<SavedAddress | "new" | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [wardId, setWardId] = useState(state.selectedWardId);
  const [address, setAddress] = useState("");
  const [landmark, setLandmark] = useState("");
  const [makeDefault, setMakeDefault] = useState(false);
  const [error, setError] = useState("");

  function openEditor(target: SavedAddress | "new") {
    setEditing(target);
    setError("");
    if (target === "new") {
      setLabel(""); setWardId(state.selectedWardId); setAddress(""); setLandmark("");
      setMakeDefault(customer.addresses.length === 0);
    } else {
      setLabel(target.label); setWardId(target.wardId); setAddress(target.address);
      setLandmark(target.landmark); setMakeDefault(target.isDefault);
    }
  }

  function save() {
    if (!address.trim()) { setError("လိပ်စာ ထည့်ပေးပါ"); return; }
    if (!isAddressWardValid(wardId, state.wards)) { setError("မှန်ကန်သော ရပ်ကွက်တစ်ခု ရွေးပေးပါ"); return; }
    setState((s) => (s ? {
      ...s,
      customer: upsertAddress(ensureCustomer(s.customer), {
        id: editing !== "new" && editing ? editing.id : undefined,
        label, wardId, address, landmark, isDefault: makeDefault,
      }),
    } : s));
    setEditing(null);
    showToast(authEnabled ? "လိပ်စာကို လက်ရှိ Session အတွင်း ယာယီထည့်ထားပါတယ်" : "လိပ်စာ သိမ်းပြီးပါပြီ");
  }

  return (
    <section className="space-y-2" aria-label="သိမ်းထားသော လိပ်စာများ">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[15px] font-extrabold tracking-tight">သိမ်းထားသော လိပ်စာများ</h3>
        <button type="button" data-testid="address-add" onClick={() => openEditor("new")}
          className="min-h-[44px] rounded-full bg-teal px-4 text-sm font-extrabold text-primary-pale shadow active:scale-[0.98]">
          + လိပ်စာ ထည့်ရန်
        </button>
      </div>
      {(authEnabled || customer.addresses.length === 0) && (
        <p className="rounded-2xl bg-white/70 px-4 py-3 text-sm leading-relaxed text-ink/65 ring-1 ring-primary/20">
          {authEnabled
            ? "ဒီလိပ်စာကို လက်ရှိအသုံးပြုနေတဲ့ Session အတွင်းသာ ယာယီသိမ်းထားပါတယ်။ Server သိမ်းဆည်းမှု မရသေးတဲ့အတွက် ထွက်လိုက်ခြင်း သို့မဟုတ် စာမျက်နှာပြန်ဖွင့်ခြင်းနောက်မှာ ပျောက်သွားနိုင်ပါတယ်။"
            : "လိပ်စာ သိမ်းထားရင် နောက်တစ်ခါ order တင်တဲ့အခါ အလိုအလျောက် ဖြည့်ပေးပါမယ်။"}
        </p>
      )}
      {customer.addresses.map((a) => {
        const ward = state.wards.find((w) => w.id === a.wardId);
        return (
          <article key={a.id} data-testid={`address-${a.id}`} className="card-premium rounded-[16px] p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-extrabold leading-normal">
                  {a.label}
                  {a.isDefault && (
                    <span className="ml-2 rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-extrabold text-primary ring-1 ring-primary/30">အဓိက</span>
                  )}
                </p>
                <p className="mt-0.5 text-sm leading-relaxed text-ink/65">
                  {a.address}{a.landmark ? ` (${a.landmark})` : ""} · {ward?.name ?? "ရပ်ကွက် မရှိတော့ပါ — ပြင်ရန်လိုအပ်"}
                  {ward ? ` · ပို့ခ ${formatMMK(ward.deliveryFee)}` : ""}
                </p>
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {!a.isDefault && (
                <button type="button" data-testid={`address-default-${a.id}`}
                  onClick={() => { setState((s) => (s ? { ...s, customer: setDefaultAddress(ensureCustomer(s.customer), a.id) } : s)); showToast(`${a.label} ကို အဓိက လိပ်စာ လုပ်ပြီးပါပြီ`); }}
                  className="min-h-[44px] rounded-full bg-white/85 px-3.5 text-[13px] font-bold text-teal ring-1 ring-primary/30 active:scale-[0.98]">
                  အဓိက လုပ်ရန်
                </button>
              )}
              <button type="button" data-testid={`address-edit-${a.id}`} onClick={() => openEditor(a)}
                className="min-h-[44px] rounded-full bg-white/85 px-3.5 text-[13px] font-bold text-teal ring-1 ring-primary/30 active:scale-[0.98]">
                ပြင်ရန်
              </button>
              <button type="button" data-testid={`address-delete-${a.id}`} onClick={() => setDeleteId(a.id)}
                className="min-h-[44px] rounded-full px-3.5 text-[13px] font-bold text-danger active:bg-danger-soft">
                ဖျက်ရန်
              </button>
            </div>
          </article>
        );
      })}

      {editing && (
        <Sheet title={editing === "new" ? "လိပ်စာ အသစ်" : "လိပ်စာ ပြင်ရန်"} onClose={() => setEditing(null)}>
          <div className="space-y-3">
            <Field label="အမည် (ဥပမာ — အိမ်၊ အလုပ်)">
              <input data-testid="addr-label" value={label} onChange={(e) => setLabel(e.target.value)} className={inputCls} placeholder="အိမ်" />
            </Field>
            <div>
              <span className="mb-1.5 block text-sm font-semibold tracking-wide text-ink/75">ရပ်ကွက်</span>
              <div className="flex flex-wrap gap-2">
                {state.wards.map((w) => (
                  <Chip key={w.id} testId={`addr-ward-${w.id}`} active={w.id === wardId} onClick={() => setWardId(w.id)}>
                    {w.name} · {formatMMK(w.deliveryFee)}
                  </Chip>
                ))}
              </div>
            </div>
            <Field label="လိပ်စာ">
              <input data-testid="addr-address" value={address} onChange={(e) => setAddress(e.target.value)} className={inputCls} placeholder="လမ်း၊ အိမ်နံပါတ်" />
            </Field>
            <Field label="အနီးအနား အမှတ်အသား (မထည့်လည်းရ)">
              <input data-testid="addr-landmark" value={landmark} onChange={(e) => setLandmark(e.target.value)} className={inputCls} placeholder="ဥပမာ — ဈေးအနီး" />
            </Field>
            <button type="button" data-testid="addr-default-toggle" aria-pressed={makeDefault}
              onClick={() => setMakeDefault(!makeDefault)}
              className="flex min-h-[48px] w-full items-center justify-between rounded-2xl bg-white/80 px-4 font-semibold ring-1 ring-primary/25 active:scale-[0.99]">
              အဓိက လိပ်စာ လုပ်မယ်
              <span className={`flex h-7 w-7 items-center justify-center rounded-full font-extrabold ${makeDefault ? "primary-grad text-primary-ink" : "bg-black/10 text-transparent"}`} aria-hidden>✓</span>
            </button>
            {error && <p role="alert" className="text-sm font-semibold text-danger">{error}</p>}
            <PrimaryBtn testId="addr-save" onClick={save}>သိမ်းမယ်</PrimaryBtn>
          </div>
        </Sheet>
      )}

      {deleteId && (
        <ConfirmDialog title="လိပ်စာ ဖျက်မလား?" body="သိမ်းထားတဲ့ ဒီလိပ်စာ ပျောက်သွားပါမယ်။" confirmLabel="ဖျက်မယ်"
          onCancel={() => setDeleteId(null)}
          onConfirm={() => {
            setState((s) => (s ? { ...s, customer: deleteAddress(ensureCustomer(s.customer), deleteId) } : s));
            setDeleteId(null);
            showToast(authEnabled ? "လိပ်စာကို လက်ရှိ Session မှ ဖယ်ရှားပြီးပါပြီ" : "လိပ်စာ ဖျက်ပြီးပါပြီ");
          }} />
      )}
    </section>
  );
}

/* --------------------------- Profile view --------------------------- */

export function CustomerProfileView({ state, setState, showToast, connected, authEnabled, serverProfile, onSaveProfile, onSubmitRoleRequest, onSignOut, onOpenShop, onBrowseOrders }: {
  state: AppState; setState: SetState; showToast: (m: string) => void;
  connected: boolean; authEnabled: boolean;
  serverProfile?: {
    name: string; phone: string; roles?: readonly string[];
    roleRequest?: { requested_role: "shop_owner" | "rider"; status: "pending" | "approved" | "rejected" } | null;
  } | null;
  onSaveProfile?: (input: { name: string; phone: string }) => Promise<void>;
  onSubmitRoleRequest?: (input: { role: "shop_owner" | "rider"; name: string; phone: string; shopName?: string; vehicleNote?: string }) => Promise<void>;
  onSignOut?: () => void; onOpenShop: (id: string) => void; onBrowseOrders: () => void;
}) {
  const customer = ensureCustomer(state.customer);
  const [name, setName] = useState(authEnabled && serverProfile ? serverProfile.name : customer.name);
  const [phone, setPhone] = useState(authEnabled && serverProfile ? serverProfile.phone : customer.phone);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!authEnabled || !serverProfile) return;
    setName(serverProfile.name);
    setPhone(serverProfile.phone);
    setError("");
  }, [authEnabled, serverProfile?.name, serverProfile?.phone]);
  const [saving, setSaving] = useState(false);
  const [requestRole, setRequestRole] = useState<"shop_owner" | "rider">("shop_owner");
  const [requestShopName, setRequestShopName] = useState("");
  const [requestVehicleNote, setRequestVehicleNote] = useState("");
  const [requestError, setRequestError] = useState("");
  const [requestSaving, setRequestSaving] = useState(false);
  const assignedRoles = serverProfile?.roles ?? ["customer"];
  const canRetryRoleRequest = authEnabled && !!onSubmitRoleRequest
    && serverProfile?.roleRequest?.status !== "pending"
    && !assignedRoles.includes(requestRole);
  useEffect(() => {
    if (assignedRoles.includes(requestRole)) {
      setRequestRole(assignedRoles.includes("shop_owner") ? "rider" : "shop_owner");
    }
  }, [serverProfile?.roles, requestRole]);
  const favourites = customer.favouriteShopIds
    .map((id) => state.shops.find((s) => s.id === id))
    .filter((s): s is Shop => !!s && isShopApproved(s));
  const recent = recentlyOrderedShops(state.orders, state.shops);
  const def = defaultAddress(customer);

  async function retryRoleRequest() {
    if (requestSaving || !onSubmitRoleRequest) return;
    if (!name.trim() || !isValidMyanmarPhone(phone)) {
      setRequestError("အရင်ဆုံး နာမည်နှင့် မှန်ကန်သော မြန်မာဖုန်းနံပါတ်ကို သိမ်းပေးပါ");
      return;
    }
    if (requestRole === "shop_owner" && !requestShopName.trim()) {
      setRequestError("ဆိုင်အမည် ထည့်ပေးပါ");
      return;
    }
    setRequestError("");
    setRequestSaving(true);
    try {
      await onSubmitRoleRequest({
        role: requestRole,
        name: name.trim(),
        phone: normalizePhone(phone),
        ...(requestRole === "shop_owner" ? { shopName: requestShopName.trim() } : { vehicleNote: requestVehicleNote.trim() }),
      });
      setRequestError("");
      showToast("လျှောက်လွှာကို ပြန်လည်တင်ပြီးပါပြီ။ Admin အတည်ပြုချက်ကို စောင့်ဆိုင်းပါ");
    } catch {
      setRequestError("လျှောက်လွှာ မတင်နိုင်ပါ — အင်တာနက်နှင့် အချက်အလက်များကို စစ်ပြီး ပြန်ကြိုးစားပါ");
    } finally {
      setRequestSaving(false);
    }
  }

  async function saveProfile() {
    if (saving) return;
    if (!name.trim() || name.trim().length > 120) {
      setError("နာမည်ကို ဖြည့်ပါ (အများဆုံး ၁၂၀ လုံး)");
      return;
    }
    if ((authEnabled || phone.trim()) && !isValidMyanmarPhone(phone)) {
      setError("ဖုန်းနံပါတ် မှန်အောင် ထည့်ပေးပါ (ဥပမာ 09123456789)");
      return;
    }
    setError("");
    setSaving(true);
    const normalizedPhone = phone.trim() ? normalizePhone(phone) : "";
    try {
      if (onSaveProfile) await onSaveProfile({ name: name.trim(), phone: normalizedPhone });
      // Neon profile data is server-owned; do not copy PII into shared device-local state.
      if (!authEnabled) {
        setState((s) => (s ? {
          ...s,
          customer: { ...ensureCustomer(s.customer), name: name.trim(), phone: normalizedPhone },
        } : s));
      }
      showToast("ကိုယ်ရေး အချက်အလက် သိမ်းပြီးပါပြီ");
    } catch {
      setError("ကိုယ်ရေးအချက်အလက် သိမ်းမရပါ — အင်တာနက်ချိတ်ဆက်မှုကို စစ်ပြီး ပြန်ကြိုးစားပါ");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rise space-y-4">
      <h2 className="flex items-center gap-2 text-[16px] font-extrabold tracking-tight">
        <span className="primary-grad h-5 w-1 rounded-full" aria-hidden />ကိုယ်ရေး
      </h2>
      <p className="rounded-2xl bg-teal px-4 py-3 text-sm leading-relaxed text-white/85" data-testid="profile-mode-note">
        {authEnabled
          ? "Neon အကောင့်နဲ့ ချိတ်ထားပါတယ်။ နာမည်နဲ့ ဖုန်းကို Server မှာ သိမ်းထားပါတယ်။ အကြိုက်ဆုံးဆိုင်နဲ့ လိပ်စာတွေကို Server မှာ မသိမ်းရသေးတဲ့အတွက် လက်ရှိ Session အတွင်းသာ ယာယီရှိနေပြီး ထွက်လိုက်ခြင်း သို့မဟုတ် စာမျက်နှာပြန်ဖွင့်ခြင်းနောက်မှာ ပျောက်သွားနိုင်ပါတယ်။"
          : connected
            ? "အကောင့်နဲ့ ချိတ်ထားပါတယ်။ အကြိုက်ဆုံး ဆိုင်နဲ့ လိပ်စာတွေက ဒီစက်ထဲမှာ သိမ်းထားပါတယ်။"
            : "နမူနာ demo အခြေအနေပါ — အကြိုက်ဆုံး ဆိုင်၊ လိပ်စာနဲ့ ကိုယ်ရေး အချက်အလက်တွေက ဒီစက်ထဲမှာပဲ သိမ်းထားပါတယ်။"}
      </p>

      <section className="card-premium space-y-3 rounded-[18px] p-4" aria-label="နာမည်နှင့် ဖုန်း">
        <Field label="နာမည်">
          <input data-testid="profile-name" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} placeholder="သင့်နာမည်" autoComplete="name" maxLength={120} />
        </Field>
        <Field label="ဖုန်းနံပါတ်">
          <input data-testid="profile-phone" value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} placeholder="09123456789" inputMode="tel" autoComplete="tel" />
        </Field>
        {error && <p role="alert" className="text-sm font-semibold text-danger">{error}</p>}
        <PrimaryBtn testId="profile-save" onClick={() => void saveProfile()}>{saving ? "သိမ်းဆည်းနေသည်…" : "သိမ်းမယ်"}</PrimaryBtn>
        {def && (
          <p className="text-sm text-ink/60">အဓိက လိပ်စာ · <b className="text-ink">{def.label}</b> — {def.address}</p>
        )}
      </section>

      {canRetryRoleRequest && (
        <section className="card-premium space-y-3 rounded-[18px] p-4" aria-label="Shop Owner သို့မဟုတ် Rider လျှောက်လွှာ" data-testid="role-request-recovery">
          <div>
            <h3 className="font-extrabold">Shop Owner / Rider လျှောက်လွှာ</h3>
            <p className="mt-1 text-sm leading-relaxed text-ink/60">အကောင့်ဖွင့်ပြီးနောက် လျှောက်လွှာ မတင်နိုင်ခဲ့ပါက ဒီနေရာမှ ပြန်လည်တင်နိုင်ပါတယ်။ အကောင့်ဝင်ပြီးမှသာ လုပ်ဆောင်နိုင်ပြီး အတည်ပြုချက်မရမချင်း လုပ်ပိုင်ခွင့် မရပါ။</p>
          </div>
          <Field label="လျှောက်ထားလိုသော အမျိုးအစား">
            <select data-testid="role-recovery-type" value={requestRole} onChange={(e) => setRequestRole(e.target.value as typeof requestRole)} className={inputCls}>
              <option value="shop_owner" disabled={assignedRoles.includes("shop_owner")}>Shop Owner — ဆိုင်ရှင်</option>
              <option value="rider" disabled={assignedRoles.includes("rider")}>Rider — ပို့ဆောင်သူ</option>
            </select>
          </Field>
          {requestRole === "shop_owner" ? (
            <Field label="ဆိုင်အမည်">
              <input data-testid="role-recovery-shop-name" value={requestShopName} onChange={(e) => setRequestShopName(e.target.value)} className={inputCls} maxLength={160} placeholder="ဆိုင်အမည် ထည့်ပါ" />
            </Field>
          ) : (
            <Field label="ယာဉ်အမျိုးအစား / မှတ်ချက် (မဖြစ်မနေ မဟုတ်ပါ)">
              <input data-testid="role-recovery-vehicle-note" value={requestVehicleNote} onChange={(e) => setRequestVehicleNote(e.target.value)} className={inputCls} maxLength={160} placeholder="ဥပမာ - ဆိုင်ကယ်" />
            </Field>
          )}
          {requestError && <p role="alert" data-testid="role-recovery-error" className="text-sm font-semibold text-danger">{requestError}</p>}
          <PrimaryBtn testId="role-recovery-submit" disabled={requestSaving} onClick={() => void retryRoleRequest()}>{requestSaving ? "တင်နေသည်…" : "လျှောက်လွှာ တင်ရန်"}</PrimaryBtn>
        </section>
      )}

      <AddressManager state={state} setState={setState} showToast={showToast} authEnabled={authEnabled} />

      <section className="space-y-2" aria-label="အကြိုက်ဆုံး ဆိုင်များ">
        <h3 className="text-[15px] font-extrabold tracking-tight">♥ အကြိုက်ဆုံး ဆိုင်များ</h3>
        {favourites.length === 0 && (
          <EmptyState title="အကြိုက်ဆုံး ဆိုင် မရှိသေးပါ" body="ဆိုင်စာရင်းမှာ ♥ ကို နှိပ်ပြီး အကြိုက်ဆုံး ဆိုင် သိမ်းထားလို့ရပါတယ်။" />
        )}
        {favourites.map((shop) => {
          const closed = shopClosedLabel(shop);
          return (
            <div key={shop.id} className="card-premium flex items-center gap-2 rounded-[16px] p-3">
              <button type="button" data-testid={`fav-shop-${shop.id}`} onClick={() => onOpenShop(shop.id)}
                className="min-h-[44px] min-w-0 flex-1 text-left active:scale-[0.99]">
                <span className="block truncate font-extrabold leading-normal">{shop.name}</span>
                <span className="block text-[13px] font-semibold text-ink/55">
                  {shop.category} · {isShopOpenNow(shop) ? "ဖွင့်ထားသည်" : closed ?? "ပိတ်ထားသည်"}
                </span>
              </button>
              <FavouriteButton active shopName={shop.name} testId={`fav-toggle-${shop.id}`}
                onToggle={() => toggleFavouriteInState(setState, shop, showToast)} />
            </div>
          );
        })}
      </section>

      {recent.length > 0 && (
        <section className="space-y-2" aria-label="မကြာသေးခင်က မှာခဲ့သော ဆိုင်များ">
          <h3 className="text-[15px] font-extrabold tracking-tight">မကြာသေးခင်က မှာခဲ့သော ဆိုင်များ</h3>
          <div className="flex flex-wrap gap-2">
            {recent.map((shop) => (
              <Chip key={shop.id} testId={`recent-shop-${shop.id}`} onClick={() => onOpenShop(shop.id)}>
                {shop.name}
              </Chip>
            ))}
          </div>
        </section>
      )}

      <PrimaryBtn testId="profile-orders" onClick={onBrowseOrders}>မှာထားသော Order များ ကြည့်ရန်</PrimaryBtn>
      {onSignOut && (
        <button type="button" data-testid="profile-sign-out" onClick={onSignOut}
          className="min-h-[46px] w-full rounded-full bg-danger-soft px-5 text-sm font-extrabold text-danger ring-1 ring-danger/25 transition active:scale-[0.98]">
          အကောင့်ထွက်ရန်
        </button>
      )}
    </div>
  );
}
