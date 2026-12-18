import type { AppState } from "./types";

/**
 * Clearly-labelled demo data so Milestone 1 is phone-testable before real
 * shops join. Everything here is editable/deletable in-app (Admin + Owner).
 * City name is intentionally a placeholder: it is not decided yet.
 */
export function seedState(): AppState {
  const wards = [
    { id: "ward-1", name: "ရပ်ကွက် (၁)", deliveryFee: 1000, deliveryMinutes: 20, isDemo: true },
    { id: "ward-2", name: "ရပ်ကွက် (၂)", deliveryFee: 1500, deliveryMinutes: 30, isDemo: true },
    { id: "ward-3", name: "ရပ်ကွက် (၃)", deliveryFee: 2000, deliveryMinutes: 40, isDemo: true },
  ];
  const shops = [
    { id: "shop-shwe", name: "ရွှေမောင် စားသောက်ဆိုင်", wardId: "ward-1", category: "မြန်မာစာ", description: "နမူနာဆိုင် — ထမင်းဟင်း၊ ကြက်သားဟင်း", prepMinutes: 15, isOpen: true, isDemo: true },
    { id: "shop-shan", name: "ရှမ်းတောင်တန်း ရှမ်းခေါက်ဆွဲ", wardId: "ward-2", category: "ရှမ်းစာ", description: "နမူနာဆိုင် — ရှမ်းခေါက်ဆွဲ၊ တိုဟူးနွေး", prepMinutes: 10, isOpen: true, isDemo: true },
    { id: "shop-grill", name: "ညဈေး အကင်ဆိုင်", wardId: "ward-1", category: "အကင်", description: "နမူနာဆိုင် — ကြက်ကင်၊ ဝက်ကင်", prepMinutes: 25, isOpen: true, isDemo: true },
    { id: "shop-tea", name: "မနက်ခင်း လက်ဖက်ရည်ဆိုင်", wardId: "ward-3", category: "လက်ဖက်ရည်ဆိုင်", description: "နမူနာဆိုင် — လက်ဖက်ရည်၊ မုန့်ဟင်းခါး", prepMinutes: 10, isOpen: false, isDemo: true },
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
    cityName: "မြို့အမည် မသတ်မှတ်ရသေး",
    wards,
    shops,
    items,
    cart: { shopId: null, lines: [] },
    selectedWardId: "ward-1",
  };
}
