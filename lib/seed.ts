import type { AppState, Order, Rider } from "./types";
import { orderCode } from "./order-logic";
import { DEMO_OWNER_ID, DEMO_OWNER_NAME } from "./shop-registration";
import { defaultShopCategories, ensureShopCategories } from "./shop-categories";

/**
 * Clearly-labelled demo data so Milestone 1 is phone-testable before real
 * shops join. Everything here is editable/deletable in-app (Admin + Owner).
 * City is မိုင်းဆတ် (Mong Hsat); app brand is Big Big (formerly ရွှေမိုင်းဆတ်).
 */
export function demoSeedState(): AppState {
  const wards = [
    { id: "ward-1", name: "ရပ်ကွက် (၁)", deliveryFee: 1000, deliveryMinutes: 20, isDemo: true },
    { id: "ward-2", name: "ရပ်ကွက် (၂)", deliveryFee: 1500, deliveryMinutes: 30, isDemo: true },
    { id: "ward-3", name: "ရပ်ကွက် (၃)", deliveryFee: 2000, deliveryMinutes: 40, isDemo: true },
  ];
  const shops = [
    { id: "shop-shwe", name: "ရွှေတောင် စားသောက်ဆိုင်", wardId: "ward-1", category: "မြန်မာစာ", description: "နမူနာဆိုင် — ထမင်းဟင်း၊ ကြက်သားဟင်း", prepMinutes: 15, isOpen: true, isDemo: true, ownerId: DEMO_OWNER_ID, ownerName: DEMO_OWNER_NAME, approvalStatus: "approved" as const },
    { id: "shop-shan", name: "ရှမ်းတောင်တန်း ရှမ်းခေါက်ဆွဲ", wardId: "ward-2", category: "ရှမ်းစာ", description: "နမူနာဆိုင် — ရှမ်းခေါက်ဆွဲ၊ တိုဟူးနွေး", prepMinutes: 10, isOpen: true, isDemo: true, ownerId: "owner-demo-shan", ownerName: "နမူနာ ဆိုင်ရှင် (ရှမ်းဆိုင်)", approvalStatus: "approved" as const },
    { id: "shop-grill", name: "ညဈေး အကင်ဆိုင်", wardId: "ward-1", category: "အကင်", description: "နမူနာဆိုင် — ကြက်ကင်၊ ဝက်ကင်", prepMinutes: 25, isOpen: true, isDemo: true, ownerId: "owner-demo-grill", ownerName: "နမူနာ ဆိုင်ရှင် (အကင်ဆိုင်)", approvalStatus: "approved" as const },
    { id: "shop-tea", name: "မနက်ခင်း လက်ဖက်ရည်ဆိုင်", wardId: "ward-3", category: "လက်ဖက်ရည်ဆိုင်", description: "နမူနာဆိုင် — လက်ဖက်ရည်၊ မုန့်ဟင်းခါး", prepMinutes: 10, isOpen: false, isDemo: true, ownerId: "owner-demo-tea", ownerName: "နမူနာ ဆိုင်ရှင် (လက်ဖက်ရည်ဆိုင်)", approvalStatus: "approved" as const },
  ];
  const items = [
    { id: "item-rice-chicken", shopId: "shop-shwe", name: "ကြက်သားဟင်း + ထမင်း", price: 4500, category: "ထမင်းဟင်း", description: "ကြက်သားဆီပြန်၊ ထမင်းဖြူ", isAvailable: true, options: ["အစပ်နည်း", "အစပ်ပုံမှန်", "အစပ်များ"], isDemo: true },
    { id: "item-pork", shopId: "shop-shwe", name: "ဝက်သားဟင်း + ထမင်း", price: 5000, category: "ထမင်းဟင်း", description: "ဝက်သားအချိုချက်", isAvailable: true, isDemo: true },
    { id: "item-salad", shopId: "shop-shwe", name: "လက်ဖက်သုပ်", price: 2500, category: "အသုပ်", description: "လက်ဖက်၊ ပဲကြော်၊ ခရမ်းချဉ်သီး", isAvailable: false, isDemo: true },
    { id: "item-shan-noodle", shopId: "shop-shan", name: "ရှမ်းခေါက်ဆွဲ (ကြက်)", price: 3500, category: "ခေါက်ဆွဲ", description: "ကြက်သားနဲ့ ရှမ်းခေါက်ဆွဲ", isAvailable: true, options: ["အရည်နဲ့", "အရည်မပါ"], isDemo: true },
    { id: "item-tohu", shopId: "shop-shan", name: "တိုဟူးနွေး", price: 3000, category: "ခေါက်ဆွဲ", description: "တိုဟူးနွေး ပူပူလေး", isAvailable: true, isDemo: true },
    { id: "item-grill-chicken", shopId: "shop-grill", name: "ကြက်တောင်ပံကင် (၅ ချောင်း)", price: 6000, category: "အကင်", description: "မီးကင် ကြက်တောင်ပံ", isAvailable: true, isDemo: true },
    { id: "item-grill-pork", shopId: "shop-grill", name: "ဝက်သားကင်", price: 7000, category: "အကင်", description: "ဝက်သုံးထပ်သားကင်", isAvailable: true, isDemo: true },
    { id: "item-tea", shopId: "shop-tea", name: "လက်ဖက်ရည်", price: 1500, category: "အချိုရည်", description: "နို့ဆီ လက်ဖက်ရည်", isAvailable: true, isDemo: true },
    { id: "item-mohinga", shopId: "shop-tea", name: "မုန့်ဟင်းခါး", price: 3000, category: "မုန့်ဟင်းခါး", description: "ငါးခူ မုန့်ဟင်းခါး", isAvailable: true, isDemo: true },
  ];
  return {
    schemaVersion: 10,
    cityName: "မိုင်းဆတ်",
    wards,
    shops,
    items,
    cart: { shopId: null, lines: [] },
    selectedWardId: "ward-1",
    orders: demoOrders(),
    riders: demoRiders(),
    currentRiderId: null,
    currentOwnerId: DEMO_OWNER_ID,
    currentOwnerName: DEMO_OWNER_NAME,
    // Commission rate deliberately unset — model not decided yet.
    settings: { acceptTimeoutMinutes: 10, commissionPercent: null },
    settlementMarks: {},
    customer: { name: "", phone: "", addresses: [], favouriteShopIds: [] },
    shopCategories: ensureShopCategories(defaultShopCategories(), shops, items),
  };
}

/** Production starts empty; demo fixtures are never loaded for real users. */
export function seedState(): AppState {
  const wards: AppState["wards"] = [];
  const shops: AppState["shops"] = [];
  const items: AppState["items"] = [];
  return {
    schemaVersion: 11,
    cityName: "မိုင်းဆတ်",
    wards,
    shops,
    items,
    cart: { shopId: null, lines: [] },
    selectedWardId: "",
    orders: [],
    riders: [],
    currentRiderId: null,
    currentOwnerId: "",
    currentOwnerName: "",
    settings: { acceptTimeoutMinutes: 10, commissionPercent: null },
    settlementMarks: {},
    customer: { name: "", phone: "", addresses: [], favouriteShopIds: [] },
    shopCategories: ensureShopCategories(defaultShopCategories(), shops, items),
  };
}

/** Clearly-labelled demo riders (own staff), editable in Admin. */
export function demoRiders(): Rider[] {
  return [
    { id: "rider-demo-1", name: "နမူနာ Rider ကိုအောင်", phone: "09111111111", vehicleNote: "ဆိုင်ကယ်", isActive: true, isOnline: true, isDemo: true },
    { id: "rider-demo-2", name: "နမူနာ Rider မသီတာ", phone: "09222222222", vehicleNote: "ဆိုင်ကယ်", isActive: true, isOnline: true, isDemo: true },
    { id: "rider-demo-3", name: "နမူနာ Rider ကိုဇော်", phone: "09333333333", vehicleNote: "စက်ဘီး", isActive: false, isOnline: false, isDemo: true },
  ];
}

/**
 * Clearly-labelled demo orders so every flow is testable at once:
 * pending, preparing, ready-without-rider (admin assigns), and
 * rider-assigned (rider picks up). Times are relative to first load so
 * none is already timed out / overdue.
 */
export function demoOrders(now = Date.now()): Order[] {
  const min = 60_000;
  const preparing: Order = {
    id: "order-demo-preparing",
    code: orderCode(now, 1),
    shopId: "shop-shwe",
    shopName: "ရွှေတောင် စားသောက်ဆိုင်",
    customerName: "နမူနာ customer",
    phone: "09123456789",
    wardId: "ward-1",
    wardName: "ရပ်ကွက် (၁)",
    address: "နမူနာ လိပ်စာ — လမ်းမ၊ အိမ်နံပါတ် ၁",
    landmark: "ဈေးအနီး",
    note: "",
    paymentMethod: "cod",
    items: [
      { itemId: "item-rice-chicken", name: "ကြက်သားဟင်း + ထမင်း", option: "အစပ်ပုံမှန်", unitPrice: 4500, qty: 2 },
    ],
    subtotal: 9000,
    deliveryFee: 1000,
    total: 10000,
    etaMinutes: 35,
    placedAt: now - 8 * min,
    etaDeadline: now + 27 * min,
    acceptDeadline: now + 2 * min,
    status: "preparing",
    history: [
      { status: "pending", at: now - 8 * min },
      { status: "accepted", at: now - 6 * min },
      { status: "preparing", at: now - 5 * min },
    ],
    isDemo: true,
  };
  const pending: Order = {
    id: "order-demo-pending",
    code: orderCode(now, 2),
    shopId: "shop-shan",
    shopName: "ရှမ်းတောင်တန်း ရှမ်းခေါက်ဆွဲ",
    customerName: "နမူနာ customer",
    phone: "09987654321",
    wardId: "ward-2",
    wardName: "ရပ်ကွက် (၂)",
    address: "နမူနာ လိပ်စာ — ရပ်ကွက်ရုံးရှေ့",
    landmark: "",
    note: "အစပ် လျှော့ပေးပါ",
    paymentMethod: "kbzpay",
    items: [
      { itemId: "item-tohu", name: "တိုဟူးနွေး", unitPrice: 3000, qty: 1 },
      { itemId: "item-shan-noodle", name: "ရှမ်းခေါက်ဆွဲ (ကြက်)", option: "အရည်နဲ့", unitPrice: 3500, qty: 1 },
    ],
    subtotal: 6500,
    deliveryFee: 1500,
    total: 8000,
    etaMinutes: 40,
    placedAt: now - 2 * min,
    etaDeadline: now + 38 * min,
    acceptDeadline: now + 8 * min,
    status: "pending",
    history: [{ status: "pending", at: now - 2 * min }],
    isDemo: true,
  };
  const ready: Order = {
    id: "order-demo-ready",
    code: orderCode(now, 3),
    shopId: "shop-grill",
    shopName: "ညဈေး အကင်ဆိုင်",
    customerName: "နမူနာ customer",
    phone: "09444444444",
    wardId: "ward-1",
    wardName: "ရပ်ကွက် (၁)",
    address: "နမူနာ လိပ်စာ — ညဈေးအနီး အိမ်နံပါတ် ၅",
    landmark: "ညဈေး ဝင်ပေါက်",
    note: "",
    paymentMethod: "cod",
    items: [
      { itemId: "item-grill-chicken", name: "ကြက်တောင်ပံကင် (၅ ချောင်း)", unitPrice: 6000, qty: 1 },
    ],
    subtotal: 6000,
    deliveryFee: 1000,
    total: 7000,
    etaMinutes: 45,
    placedAt: now - 20 * min,
    etaDeadline: now + 25 * min,
    acceptDeadline: now - 10 * min,
    status: "ready",
    readyAt: now - 2 * min,
    history: [
      { status: "pending", at: now - 20 * min },
      { status: "accepted", at: now - 18 * min },
      { status: "preparing", at: now - 17 * min },
      { status: "ready", at: now - 2 * min },
    ],
    isDemo: true,
  };
  const assigned: Order = {
    id: "order-demo-assigned",
    code: orderCode(now, 4),
    shopId: "shop-shwe",
    shopName: "ရွှေတောင် စားသောက်ဆိုင်",
    customerName: "နမူနာ customer",
    phone: "09555555555",
    wardId: "ward-2",
    wardName: "ရပ်ကွက် (၂)",
    address: "နမူနာ လိပ်စာ — ကျောင်းလမ်း အိမ်နံပါတ် ၉",
    landmark: "ကျောင်းရှေ့",
    note: "ဂိတ်မှာ ဖုန်းခေါ်ပေးပါ",
    paymentMethod: "cod",
    items: [
      { itemId: "item-pork", name: "ဝက်သားဟင်း + ထမင်း", unitPrice: 5000, qty: 1 },
    ],
    subtotal: 5000,
    deliveryFee: 1500,
    total: 6500,
    etaMinutes: 45,
    placedAt: now - 18 * min,
    etaDeadline: now + 27 * min,
    acceptDeadline: now - 8 * min,
    status: "assigned",
    readyAt: now - 3 * min,
    riderId: "rider-demo-1",
    riderName: "နမူနာ Rider ကိုအောင်",
    riderPhone: "09111111111",
    assignedAt: now - 3 * min,
    history: [
      { status: "pending", at: now - 18 * min },
      { status: "accepted", at: now - 16 * min },
      { status: "preparing", at: now - 15 * min },
      { status: "ready", at: now - 3 * min },
      { status: "assigned", at: now - 3 * min, reason: "နမူနာ Rider ကိုအောင်" },
    ],
    isDemo: true,
  };
  return [pending, preparing, ready, assigned];
}

/** Demo orders added by the M3 migration to existing M1/M2 devices. */
export function demoOrdersM3(now = Date.now()): Order[] {
  return demoOrders(now).filter((o) => o.id === "order-demo-ready" || o.id === "order-demo-assigned");
}
