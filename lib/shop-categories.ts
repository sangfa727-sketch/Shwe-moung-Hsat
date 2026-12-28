import type { MenuItem, Shop, ShopCategory } from "./types";

/**
 * Admin-managed shop categories (အမျိုးအစား).
 *
 * Shops reference a category by NAME (Shop.category), so renaming a
 * category rewrites its shops, and deleting one moves its shops to a
 * fallback category — a shop is never left pointing at a category that
 * no longer exists. Pure functions, unit-tested; the Admin UI is a thin
 * shell over these.
 */

export type CategoryIconKey =
  | "plate" | "rice" | "noodle" | "grill" | "tea" | "dessert" | "drink" | "bowl"
  | "coffee" | "pizza" | "burger" | "sushi" | "salad" | "bakery" | "fruit"
  | "seafood" | "chicken" | "soup" | "curry" | "sandwich" | "icecream"
  | "hotpot" | "egg" | "juice";

export const CATEGORY_ICON_SYMBOLS: Record<CategoryIconKey, string> = {
  plate: "🍽️", rice: "🍚", noodle: "🍜", grill: "🍢", tea: "🫖", dessert: "🍰",
  drink: "🥤", bowl: "🥣", coffee: "☕", pizza: "🍕", burger: "🍔", sushi: "🍣",
  salad: "🥗", bakery: "🥐", fruit: "🍉", seafood: "🦐", chicken: "🍗", soup: "🍲",
  curry: "🍛", sandwich: "🥪", icecream: "🍨", hotpot: "🍲", egg: "🍳", juice: "🧃",
};

/** Safe display lookup for persisted category keys, including legacy values. */
export function categoryIconSymbol(key: string | undefined): string {
  if (!key) return "🍽️";
  return Object.prototype.hasOwnProperty.call(CATEGORY_ICON_SYMBOLS, key)
    ? CATEGORY_ICON_SYMBOLS[key as CategoryIconKey]
    : "🍽️";
}

export const CATEGORY_ICON_OPTIONS: { key: CategoryIconKey; label: string }[] = [
  { key: "plate", label: "ပန်းကန်" },
  { key: "rice", label: "ထမင်းပန်းကန်" },
  { key: "noodle", label: "ခေါက်ဆွဲ" },
  { key: "grill", label: "အကင်တုတ်" },
  { key: "tea", label: "လက်ဖက်ရည်" },
  { key: "dessert", label: "အချိုပွဲ" },
  { key: "drink", label: "အချိုရည်" },
  { key: "bowl", label: "ဟင်းပန်းကန်" },
  { key: "coffee", label: "ကော်ဖီ" },
  { key: "pizza", label: "ပီဇာ" },
  { key: "burger", label: "ဘာဂါ" },
  { key: "sushi", label: "ဆူရှီ" },
  { key: "salad", label: "အသုပ်" },
  { key: "bakery", label: "မုန့်" },
  { key: "fruit", label: "သစ်သီး" },
  { key: "seafood", label: "ပင်လယ်စာ" },
  { key: "chicken", label: "ကြက်ကြော်" },
  { key: "soup", label: "ဟင်းချို" },
  { key: "curry", label: "ဟင်း" },
  { key: "sandwich", label: "ဆန်းဒဝစ်" },
  { key: "icecream", label: "ရေခဲမုန့်" },
  { key: "hotpot", label: "ဟော့ပေါ့" },
  { key: "egg", label: "မနက်စာ" },
  { key: "juice", label: "သစ်သီးဖျော်ရည်" },
];

export interface CategoryColor {
  key: string;
  label: string;
  /** Soft filled circle background (customer category row). */
  bg: string;
  /** Stronger tone for the active ring / label. */
  ink: string;
}

export const CATEGORY_COLOR_OPTIONS: CategoryColor[] = [
  { key: "turmeric", label: "နနွင်း", bg: "#fbe3a1", ink: "#9a6508" },
  { key: "cream", label: "ခရင်မ်", bg: "#fdf0d3", ink: "#a06a10" },
  { key: "mint", label: "ပူဒီနာ", bg: "#cdeadd", ink: "#0f5e5c" },
  { key: "peach", label: "မက်မွန်", bg: "#fbd9c2", ink: "#a34d0c" },
  { key: "leaf", label: "အစိမ်း", bg: "#d9ecc8", ink: "#3d6b1e" },
  { key: "rose", label: "ပန်းရောင်", bg: "#f8d7dc", ink: "#9c2b3e" },
  { key: "sky", label: "အပြာ", bg: "#d3e6f5", ink: "#1d5a86" },
  { key: "sand", label: "သဲရောင်", bg: "#eee3cf", ink: "#6e5a33" },
];

export function categoryColor(key: string | undefined): CategoryColor {
  return CATEGORY_COLOR_OPTIONS.find((c) => c.key === key) ?? CATEGORY_COLOR_OPTIONS[0];
}

export const ALL_CATEGORY_NAME = "အားလုံး";
export const FALLBACK_CATEGORY_NAME = "အခြား";

/** The categories the app shipped with — now the seed for admin CRUD. */
export function defaultShopCategories(): ShopCategory[] {
  return [
    { id: "cat-burmese", name: "မြန်မာစာ", icon: "rice", color: "cream" },
    { id: "cat-shan", name: "ရှမ်းစာ", icon: "noodle", color: "mint" },
    { id: "cat-grill", name: "အကင်", icon: "grill", color: "peach" },
    { id: "cat-tea", name: "လက်ဖက်ရည်ဆိုင်", icon: "tea", color: "leaf" },
    { id: "cat-dessert", name: "အချိုပွဲ", icon: "dessert", color: "rose" },
    { id: "cat-other", name: FALLBACK_CATEGORY_NAME, icon: "bowl", color: "sand" },
  ];
}

/**
 * The category list to render/use: the stored admin list when present,
 * otherwise the defaults — plus any category name a shop already uses
 * that is missing from the list (legacy data), appended so those shops
 * stay reachable and selectable. Never mutates its inputs.
 */
export function ensureShopCategories(
  stored: ShopCategory[] | undefined,
  shops: Pick<Shop, "category">[],
  items: MenuItem[] = [],
): ShopCategory[] {
  const base = Array.isArray(stored) && stored.length > 0
    ? stored.map((c) => ({ ...c }))
    : defaultShopCategories();
  const names = new Set(base.map((c) => c.name));
  for (const shop of shops) {
    const name = (shop.category || "").trim();
    if (name && name !== ALL_CATEGORY_NAME && !names.has(name)) {
      names.add(name);
      base.push({ id: `cat-legacy-${name}`, name, icon: iconForCategoryName(name), color: "sand" });
    }
  }
  // One shared list: a category an owner put on a menu item is the same
  // category Admin manages and customers tap — legacy item categories
  // join the list here instead of living in a disconnected per-shop list.
  for (const item of items) {
    const name = (item.category || "အခြား").trim();
    if (name && name !== ALL_CATEGORY_NAME && !names.has(name)) {
      names.add(name);
      base.push({ id: `cat-legacy-${name}`, name, icon: iconForCategoryName(name), color: "sand" });
    }
  }
  return base;
}

/**
 * Owner creates a category while adding a menu item: it joins the one
 * shared Admin-managed list immediately (Admin then owns its icon,
 * colour, photo, rename and delete). Existing name = no duplicate.
 */
export function ensureSharedCategory(
  categories: ShopCategory[],
  rawName: string,
  newId: string,
): { categories: ShopCategory[]; category: ShopCategory | null; created: boolean } {
  const name = rawName.trim();
  if (!name || name === ALL_CATEGORY_NAME) {
    return { categories, category: null, created: false };
  }
  const existing = categories.find((c) => c.name === name);
  if (existing) return { categories, category: existing, created: false };
  const category: ShopCategory = {
    id: newId, name, icon: iconForCategoryName(name), color: "turmeric",
  };
  return { categories: [...categories, category], category, created: true };
}

/** Shared-list order, narrowed to categories this shop's menu uses. */
export function categoryNamesForShop(
  categories: ShopCategory[],
  items: MenuItem[],
  shopId: string,
): string[] {
  const used: string[] = [];
  for (const i of items) {
    if (i.shopId !== shopId) continue;
    const name = (i.category || "အခြား").trim();
    if (name && !used.includes(name)) used.push(name);
  }
  const ordered = categories.map((c) => c.name).filter((n) => used.includes(n));
  return [...ordered, ...used.filter((n) => !ordered.includes(n))];
}

/** Customer circle filter: shop category OR any menu-item category. */
export function shopMatchesCategory(
  shop: Shop,
  items: MenuItem[],
  category: string,
): boolean {
  if (category === ALL_CATEGORY_NAME) return true;
  if (shop.category === category) return true;
  return items.some(
    (i) => i.shopId === shop.id && (i.category || "အခြား").trim() === category,
  );
}

/** Best-guess icon for a category name (legacy shops / quick adds). */
export function iconForCategoryName(name: string): CategoryIconKey {
  if (name === ALL_CATEGORY_NAME) return "plate";
  if (name.includes("ရှမ်း") || name.includes("ခေါက်ဆွဲ") || name.includes("တိုဟူး")) return "noodle";
  if (name.includes("အကင်")) return "grill";
  if (name.includes("လက်ဖက်")) return "tea";
  if (name.includes("ကော်ဖီ")) return "coffee";
  if (name.includes("ပီဇာ")) return "pizza";
  if (name.includes("ဘာဂါ")) return "burger";
  if (name.includes("ဆူရှီ")) return "sushi";
  if (name.includes("အသုပ်")) return "salad";
  if (name.includes("ပင်လယ်စာ") || name.includes("ပုစွန်") || name.includes("ငါး")) return "seafood";
  if (name.includes("ကြက်ကြော်")) return "chicken";
  if (name.includes("ဟင်းချို")) return "soup";
  if (name.includes("ဟော့ပေါ့")) return "hotpot";
  if (name.includes("ရေခဲမုန့်")) return "icecream";
  if (name.includes("ဆန်းဒဝစ်")) return "sandwich";
  if (name.includes("သစ်သီး") && name.includes("ဖျော်ရည်")) return "juice";
  if (name.includes("သစ်သီး")) return "fruit";
  if (name.includes("မနက်စာ") || name.includes("ကြက်ဥ")) return "egg";
  if (name.includes("အချိုရည်") || name.includes("ဖျော်ရည်")) return "drink";
  if (name.includes("မုန့်") && !name.includes("အချိုပွဲ")) return "bakery";
  if (name.includes("အချိုပွဲ") || name.includes("မုန့်")) return "dessert";
  if (name.includes("ဟင်း")) return "curry";
  if (name.includes("မြန်မာ") || name.includes("ထမင်း")) return "rice";
  return "bowl";
}

export function validateCategoryName(
  name: string,
  categories: ShopCategory[],
  excludeId?: string,
): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "အမျိုးအစား နာမည် ထည့်ပေးပါ";
  if (trimmed === ALL_CATEGORY_NAME) return "“အားလုံး” ဆိုတဲ့ နာမည် သုံးလို့မရပါ";
  if (categories.some((c) => c.id !== excludeId && c.name === trimmed)) {
    return "ဒီနာမည်နဲ့ အမျိုးအစား ရှိပြီးသားပါ";
  }
  return null;
}

export interface CategoryDraft {
  name: string;
  icon: CategoryIconKey;
  color: string;
  /** Uploaded circle photo; undefined/empty means use the icon. */
  photoDataUrl?: string;
}

export function addShopCategory(
  categories: ShopCategory[],
  draft: CategoryDraft,
  id: string,
): { ok: true; categories: ShopCategory[] } | { ok: false; error: string } {
  const error = validateCategoryName(draft.name, categories);
  if (error) return { ok: false, error };
  return {
    ok: true,
    categories: [...categories, {
      id, name: draft.name.trim(), icon: draft.icon, color: draft.color,
      ...(draft.photoDataUrl ? { photoDataUrl: draft.photoDataUrl } : {}),
    }],
  };
}

/** Edit a category; a rename rewrites every shop using the old name. */
export function updateShopCategory(
  categories: ShopCategory[],
  shops: Shop[],
  id: string,
  draft: CategoryDraft,
  items: MenuItem[] = [],
): { ok: true; categories: ShopCategory[]; shops: Shop[]; items: MenuItem[] } | { ok: false; error: string } {
  const existing = categories.find((c) => c.id === id);
  if (!existing) return { ok: false, error: "အမျိုးအစား မတွေ့တော့ပါ" };
  const error = validateCategoryName(draft.name, categories, id);
  if (error) return { ok: false, error };
  const name = draft.name.trim();
  return {
    ok: true,
    categories: categories.map((c) => (c.id === id
      ? { ...c, name, icon: draft.icon, color: draft.color, photoDataUrl: draft.photoDataUrl || undefined }
      : c)),
    shops: name === existing.name
      ? shops
      : shops.map((s) => (s.category === existing.name ? { ...s, category: name } : s)),
    // Rename follows menu items too — one list, no disconnected names.
    items: name === existing.name
      ? items
      : items.map((i) =>
          (i.category || "အခြား").trim() === existing.name ? { ...i, category: name } : i),
  };
}

/** Where shops land when their category is deleted. */
export function categoryDeleteFallback(
  categories: ShopCategory[],
  deleteId: string,
): ShopCategory | null {
  const remaining = categories.filter((c) => c.id !== deleteId);
  if (remaining.length === 0) return null;
  return remaining.find((c) => c.name === FALLBACK_CATEGORY_NAME) ?? remaining[0];
}

/**
 * Delete a category. Its shops move to the fallback category
 * (“အခြား” when present, otherwise the first remaining one) so no
 * shop is ever orphaned. The last remaining category cannot go.
 */
export function deleteShopCategory(
  categories: ShopCategory[],
  shops: Shop[],
  id: string,
  items: MenuItem[] = [],
): { ok: true; categories: ShopCategory[]; shops: Shop[]; items: MenuItem[]; movedTo: string; movedCount: number; movedItemCount: number }
  | { ok: false; error: string } {
  const existing = categories.find((c) => c.id === id);
  if (!existing) return { ok: false, error: "အမျိုးအစား မတွေ့တော့ပါ" };
  const fallback = categoryDeleteFallback(categories, id);
  if (!fallback) return { ok: false, error: "နောက်ဆုံး အမျိုးအစားတစ်ခုကို ဖျက်လို့မရပါ" };
  const movedCount = shops.filter((s) => s.category === existing.name).length;
  const movedItemCount = items.filter(
    (i) => (i.category || "အခြား").trim() === existing.name,
  ).length;
  return {
    ok: true,
    categories: categories.filter((c) => c.id !== id),
    shops: shops.map((s) => (s.category === existing.name ? { ...s, category: fallback.name } : s)),
    items: items.map((i) =>
      (i.category || "အခြား").trim() === existing.name ? { ...i, category: fallback.name } : i),
    movedTo: fallback.name,
    movedCount,
    movedItemCount,
  };
}

export function shopCountForCategory(shops: Pick<Shop, "category">[], name: string): number {
  return shops.filter((s) => s.category === name).length;
}

export function itemCountForCategory(items: MenuItem[], name: string): number {
  return items.filter((i) => (i.category || "အခြား").trim() === name).length;
}


/** Safe initial form values for editing a stored Admin category. */
export function categoryEditorInitialValues(category: Pick<ShopCategory, "name" | "icon" | "color">) {
  return {
    name: category.name,
    icon: CATEGORY_ICON_OPTIONS.some((option) => option.key === category.icon)
      ? category.icon as CategoryIconKey : iconForCategoryName(category.name),
    color: CATEGORY_COLOR_OPTIONS.some((option) => option.key === category.color)
      ? category.color : "sand",
  };
}

/** Normalize the category editor form before sending a create/update request. */
export function categoryEditorPayload(name: string, selectedIcon: string, selectedColor: string) {
  const normalizedName = name.trim();
  return {
    name: normalizedName,
    icon: CATEGORY_ICON_OPTIONS.some((option) => option.key === selectedIcon)
      ? selectedIcon as CategoryIconKey : iconForCategoryName(normalizedName),
    color: CATEGORY_COLOR_OPTIONS.some((option) => option.key === selectedColor)
      ? selectedColor : "sand",
  };
}
