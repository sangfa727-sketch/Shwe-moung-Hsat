import { describe, expect, it } from "vitest";
import type { Shop } from "../types";
import { isShopOpenNow, shopOpenState } from "../logic";
import { migrateState } from "../store";
import { seedState } from "../seed";
import {
  adminCreatedShop, applyForShop, approveShop,
  customerVisibleShops, isShopApproved, pendingApplications,
  reapplyShop, rejectShop, shopsForOwner,
} from "../shop-registration";

const draft: Shop = {
  id: "shop-new", name: "ဆိုင်သစ်", wardId: "ward-1", category: "မြန်မာစာ",
  description: "", prepMinutes: 15, isOpen: true, phone: "09123456789",
};
const owner = { id: "owner-1", name: "ကိုမောင်" };

describe("shop registration: owner applies, admin approves", () => {
  it("application starts pending and is hidden from customers", () => {
    const applied = applyForShop(draft, owner, 1000);
    expect(applied.approvalStatus).toBe("pending");
    expect(applied.ownerId).toBe("owner-1");
    expect(applied.appliedAt).toBe(1000);
    expect(isShopApproved(applied)).toBe(false);
    expect(customerVisibleShops([applied])).toEqual([]);
    expect(shopOpenState(applied)).toEqual({ open: false, reason: "not-approved" });
    expect(isShopOpenNow(applied)).toBe(false);
  });

  it("approval makes the shop customer-visible and orderable", () => {
    const approved = approveShop(applyForShop(draft, owner, 1000), 2000);
    expect(approved.approvalStatus).toBe("approved");
    expect(approved.reviewedAt).toBe(2000);
    expect(customerVisibleShops([approved])).toEqual([approved]);
    expect(isShopOpenNow(approved)).toBe(true);
  });

  it("rejection needs a reason, stays hidden, and can re-apply", () => {
    const applied = applyForShop(draft, owner, 1000);
    expect(rejectShop(applied, "  ")).toBeNull();
    const rejected = rejectShop(applied, "လိပ်စာ မပြည့်စုံပါ", 2000)!;
    expect(rejected.approvalStatus).toBe("rejected");
    expect(rejected.rejectionReason).toBe("လိပ်စာ မပြည့်စုံပါ");
    expect(customerVisibleShops([rejected])).toEqual([]);
    const again = reapplyShop(rejected, 3000);
    expect(again.approvalStatus).toBe("pending");
    expect(again.rejectionReason).toBeUndefined();
    expect(again.appliedAt).toBe(3000);
  });

  it("admin-created shops are approved immediately", () => {
    const created = adminCreatedShop(draft, 1000);
    expect(created.approvalStatus).toBe("approved");
    expect(isShopApproved(created)).toBe(true);
  });

  it("legacy/demo shops without a status count as approved", () => {
    expect(isShopApproved(draft)).toBe(true);
    expect(customerVisibleShops([draft])).toEqual([draft]);
  });

  it("one owner owns many shops; other owners' shops are not visible", () => {
    const mine1 = approveShop(applyForShop(draft, owner));
    const mine2 = applyForShop({ ...draft, id: "shop-branch" }, owner);
    const theirs = applyForShop({ ...draft, id: "shop-other" }, { id: "owner-2", name: "မသီတာ" });
    const all = [mine1, mine2, theirs];
    expect(shopsForOwner(all, "owner-1").map((s) => s.id)).toEqual(["shop-new", "shop-branch"]);
    expect(shopsForOwner(all, "owner-2").map((s) => s.id)).toEqual(["shop-other"]);
    // Connected-mode profile link still resolves its shop.
    expect(shopsForOwner(all, "nobody", "shop-other").map((s) => s.id)).toEqual(["shop-other"]);
  });

  it("pending queue is oldest first and excludes decided shops", () => {
    const a = applyForShop({ ...draft, id: "a" }, owner, 3000);
    const b = applyForShop({ ...draft, id: "b" }, owner, 1000);
    const c = approveShop(applyForShop({ ...draft, id: "c" }, owner, 2000));
    expect(pendingApplications([a, b, c]).map((s) => s.id)).toEqual(["b", "a"]);
  });

  it("starts with empty production data instead of seeded demo shops", () => {
    const seed = seedState();
    expect(seed.wards).toEqual([]);
    expect(seed.shops).toEqual([]);
    expect(seed.items).toEqual([]);
    expect(seed.orders).toEqual([]);
    expect(seed.riders).toEqual([]);
    expect(seed.currentOwnerId).toBe("");
  });

  it("preserves tagged legacy fixtures and user-created records", () => {
    const base = seedState();
    const legacy = {
      ...base,
      schemaVersion: 10,
      wards: [
        { id: "ward-demo", name: "Demo Ward", deliveryFee: 0, deliveryMinutes: 0, isDemo: true },
        { id: "ward-real", name: "Real Ward", deliveryFee: 1000, deliveryMinutes: 20 },
      ],
      shops: [
        { id: "shop-demo", name: "Demo Shop", wardId: "ward-demo", isDemo: true },
        { id: "shop-real", name: "Real Shop", wardId: "ward-real", isDemo: false, ownerId: "owner-demo", ownerName: "Demo Owner" },
      ],
      items: [
        { id: "item-demo", shopId: "shop-demo", name: "Demo Item", isDemo: true },
        { id: "item-real", shopId: "shop-real", name: "Real Item", isDemo: false },
      ],
      orders: [{ id: "order-demo", isDemo: true }, { id: "order-real", isDemo: false }],
      riders: [{ id: "rider-demo", isDemo: true }, { id: "rider-real", isDemo: false }],
      selectedWardId: "ward-demo",
      currentOwnerId: "owner-demo",
      currentOwnerName: "Demo Owner",
    } as unknown as ReturnType<typeof seedState>;
    const migrated = migrateState(legacy);
    expect(migrated.schemaVersion).toBe(11);
    expect(migrated.shops.map((s) => s.id)).toEqual(["shop-demo", "shop-real"]);
    expect(migrated.items.map((i) => i.id)).toEqual(["item-demo", "item-real"]);
    expect(migrated.orders.map((o) => o.id)).toEqual(["order-demo", "order-real"]);
    expect(migrated.riders.map((r) => r.id)).toEqual(["rider-demo", "rider-real"]);
    expect(migrated.wards.map((w) => w.id)).toEqual(["ward-demo", "ward-real"]);
    expect(migrated.selectedWardId).toBe("ward-demo");
    expect(migrated.currentOwnerId).toBe("owner-demo");
    expect(migrated.currentOwnerName).toBe("ယခင်စက်တွင်းပိုင်ရှင်");
    expect(migrated.shops.find((s) => s.id === "shop-real")?.ownerName).toBe("ယခင်စက်တွင်းပိုင်ရှင်");
  });

  it("does not replace another active owner while relabelling legacy shops", () => {
    const base = seedState();
    const legacy = {
      ...base,
      schemaVersion: 10,
      wards: [{ id: "ward-real", name: "Real Ward", deliveryFee: 1000, deliveryMinutes: 20 }],
      shops: [
        { id: "shop-legacy", name: "Legacy Shop", wardId: "ward-real", isDemo: false, ownerId: "owner-demo", ownerName: "Demo Owner" },
      ],
      items: [], orders: [], riders: [],
      selectedWardId: "ward-real",
      currentOwnerId: "owner-active",
      currentOwnerName: "Active Owner",
    } as unknown as ReturnType<typeof seedState>;
    const migrated = migrateState(legacy);
    expect(migrated.currentOwnerId).toBe("owner-active");
    expect(migrated.currentOwnerName).toBe("Active Owner");
    expect(migrated.shops[0].ownerId).toBe("owner-demo");
    expect(migrated.shops[0].ownerName).toBe("ယခင်စက်တွင်းပိုင်ရှင်");
  });
});
