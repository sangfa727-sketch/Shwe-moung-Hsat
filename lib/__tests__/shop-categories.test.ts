import { describe, expect, it } from "vitest";
import {
  CATEGORY_ICON_OPTIONS, addShopCategory, categoryDeleteFallback, defaultShopCategories,
  deleteShopCategory, ensureShopCategories, iconForCategoryName,
  updateShopCategory, validateCategoryName,
} from "../shop-categories";
import { seedState } from "../seed";
import { migrateState } from "../store";
import type { Shop } from "../types";

function shop(id: string, category: string): Shop {
  return {
    id, name: `ဆိုင် ${id}`, wardId: "ward-1", category, description: "",
    prepMinutes: 10, isOpen: true, approvalStatus: "approved",
  };
}

describe("admin-managed shop categories", () => {
  it("seeds the shipped categories with rich icons and colours", () => {
    const cats = defaultShopCategories();
    expect(cats.map((c) => c.name)).toEqual([
      "မြန်မာစာ", "ရှမ်းစာ", "အကင်", "လက်ဖက်ရည်ဆိုင်", "အချိုပွဲ", "အခြား",
    ]);
    expect(cats.every((c) => c.icon && c.color)).toBe(true);
    expect(seedState().shopCategories?.map((c) => c.name)).toEqual(cats.map((c) => c.name));
    expect(seedState().schemaVersion).toBe(9);
  });

  it("ensure keeps stored list and appends legacy shop categories", () => {
    const stored = [{ id: "c1", name: "မြန်မာစာ", icon: "rice", color: "cream" }];
    const out = ensureShopCategories(stored, [shop("a", "မြန်မာစာ"), shop("b", "ပင်လယ်စာ")]);
    expect(out.map((c) => c.name)).toEqual(["မြန်မာစာ", "ပင်လယ်စာ"]);
    expect(out[1].icon).toBe("seafood");
    // No stored list -> defaults, still covering legacy names.
    const fromScratch = ensureShopCategories(undefined, [shop("c", "အထူးဆိုင်")]);
    expect(fromScratch.some((c) => c.name === "အထူးဆိုင်")).toBe(true);
    expect(fromScratch.some((c) => c.name === "မြန်မာစာ")).toBe(true);
  });

  it("validates names: empty, reserved အားလုံး, duplicates", () => {
    const cats = defaultShopCategories();
    expect(validateCategoryName("  ", cats)).toBeTruthy();
    expect(validateCategoryName("အားလုံး", cats)).toBeTruthy();
    expect(validateCategoryName("မြန်မာစာ", cats)).toBeTruthy();
    expect(validateCategoryName("မြန်မာစာ", cats, "cat-burmese")).toBeNull();
    expect(validateCategoryName("ပင်လယ်စာ", cats)).toBeNull();
  });

  it("add appends a new category; duplicate add is rejected", () => {
    const cats = defaultShopCategories();
    const ok = addShopCategory(cats, { name: " ပင်လယ်စာ ", icon: "bowl", color: "sky" }, "cat-sea");
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.categories.at(-1)).toEqual({ id: "cat-sea", name: "ပင်လယ်စာ", icon: "bowl", color: "sky" });
    }
    expect(addShopCategory(cats, { name: "အကင်", icon: "grill", color: "peach" }, "x").ok).toBe(false);
  });

  it("rename rewrites shops using the old name; icon/colour edit keeps shops", () => {
    const cats = defaultShopCategories();
    const shops = [shop("a", "အကင်"), shop("b", "မြန်မာစာ")];
    const r = updateShopCategory(cats, shops, "cat-grill", { name: "အကင်ဆိုင်", icon: "grill", color: "rose" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.categories.find((c) => c.id === "cat-grill")?.name).toBe("အကင်ဆိုင်");
      expect(r.shops.find((s) => s.id === "a")?.category).toBe("အကင်ဆိုင်");
      expect(r.shops.find((s) => s.id === "b")?.category).toBe("မြန်မာစာ");
    }
    expect(updateShopCategory(cats, shops, "missing", { name: "x", icon: "bowl", color: "sand" }).ok).toBe(false);
  });

  it("delete moves shops to အခြား; deleting အခြား uses first remaining", () => {
    const cats = defaultShopCategories();
    const shops = [shop("a", "အကင်"), shop("b", "အကင်"), shop("c", "မြန်မာစာ")];
    const r = deleteShopCategory(cats, shops, "cat-grill");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.movedTo).toBe("အခြား");
      expect(r.movedCount).toBe(2);
      expect(r.shops.filter((s) => s.category === "အခြား")).toHaveLength(2);
      expect(r.categories.some((c) => c.name === "အကင်")).toBe(false);
    }
    const r2 = deleteShopCategory(cats, [shop("d", "အခြား")], "cat-other");
    expect(r2.ok).toBe(true);
    if (r2.ok) expect(r2.shops[0].category).toBe("မြန်မာစာ");
    expect(categoryDeleteFallback([cats[0]], cats[0].id)).toBeNull();
  });

  it("the last remaining category cannot be deleted", () => {
    const only = [defaultShopCategories()[0]];
    expect(deleteShopCategory(only, [shop("a", "မြန်မာစာ")], only[0].id).ok).toBe(false);
  });

  it("icon guessing matches the shipped category names", () => {
    expect(iconForCategoryName("အားလုံး")).toBe("plate");
    expect(iconForCategoryName("မြန်မာစာ")).toBe("rice");
    expect(iconForCategoryName("ရှမ်းစာ")).toBe("noodle");
    expect(iconForCategoryName("အကင်")).toBe("grill");
    expect(iconForCategoryName("လက်ဖက်ရည်ဆိုင်")).toBe("tea");
    expect(iconForCategoryName("အချိုပွဲ")).toBe("dessert");
  });

  it("migration v8 -> v9 seeds categories without losing shops", () => {
    const old = { ...seedState(), schemaVersion: 8, shopCategories: undefined };
    old.shops = [...old.shops, shop("legacy", "ပင်လယ်စာ")];
    const migrated = migrateState(structuredClone(old));
    expect(migrated.schemaVersion).toBe(9);
    expect(migrated.shopCategories?.some((c) => c.name === "မြန်မာစာ")).toBe(true);
    expect(migrated.shopCategories?.some((c) => c.name === "ပင်လယ်စာ")).toBe(true);
    expect(migrated.shops).toHaveLength(old.shops.length);
  });
});

describe("expanded category icons and uploaded circle photos", () => {
  it("offers a large filled-icon set with unique keys", () => {
    expect(CATEGORY_ICON_OPTIONS.length).toBeGreaterThanOrEqual(24);
    expect(new Set(CATEGORY_ICON_OPTIONS.map((o) => o.key)).size).toBe(CATEGORY_ICON_OPTIONS.length);
    for (const key of ["coffee", "pizza", "burger", "sushi", "salad", "bakery", "fruit", "seafood", "chicken", "soup", "curry", "sandwich", "icecream", "hotpot", "egg", "juice"]) {
      expect(CATEGORY_ICON_OPTIONS.some((o) => o.key === key)).toBe(true);
    }
  });

  it("guesses the new icons from category names", () => {
    expect(iconForCategoryName("ကော်ဖီဆိုင်")).toBe("coffee");
    expect(iconForCategoryName("ပီဇာ")).toBe("pizza");
    expect(iconForCategoryName("ပင်လယ်စာ")).toBe("seafood");
    expect(iconForCategoryName("အသုပ်ဆိုင်")).toBe("salad");
    expect(iconForCategoryName("သစ်သီးဖျော်ရည်")).toBe("juice");
  });

  it("stores an uploaded photo on add, replaces it on edit, and removes it back to the icon", () => {
    const cats = defaultShopCategories();
    const added = addShopCategory(cats, {
      name: "ပင်လယ်စာ", icon: "seafood", color: "sky", photoDataUrl: "data:image/jpeg;base64,AAA",
    }, "cat-sea");
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.categories.at(-1)?.photoDataUrl).toBe("data:image/jpeg;base64,AAA");

    const replaced = updateShopCategory(added.categories, [], "cat-sea", {
      name: "ပင်လယ်စာ", icon: "seafood", color: "sky", photoDataUrl: "data:image/jpeg;base64,BBB",
    });
    expect(replaced.ok).toBe(true);
    if (!replaced.ok) return;
    expect(replaced.categories.find((c) => c.id === "cat-sea")?.photoDataUrl).toBe("data:image/jpeg;base64,BBB");

    const removed = updateShopCategory(replaced.categories, [], "cat-sea", {
      name: "ပင်လယ်စာ", icon: "seafood", color: "sky", photoDataUrl: undefined,
    });
    expect(removed.ok).toBe(true);
    if (removed.ok) {
      expect(removed.categories.find((c) => c.id === "cat-sea")?.photoDataUrl).toBeUndefined();
    }
  });
});
