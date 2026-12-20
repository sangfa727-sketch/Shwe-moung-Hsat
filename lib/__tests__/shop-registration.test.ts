import { describe, expect, it } from "vitest";
import type { Shop } from "../types";
import { isShopOpenNow, shopOpenState } from "../logic";
import { migrateState } from "../store";
import { seedState } from "../seed";
import {
  adminCreatedShop, applyForShop, approveShop,
  customerVisibleShops, isShopApproved, pendingApplications,
  reapplyShop, rejectShop,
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

  it("migrates old schema versions to the current empty-data schema", () => {
    const legacy = seedState();
    legacy.schemaVersion = 10;
    const migrated = migrateState(legacy);
    expect(migrated.schemaVersion).toBe(11);
    expect(migrated.shops).toEqual([]);
    expect(migrated.items).toEqual([]);
    expect(migrated.orders).toEqual([]);
    expect(migrated.riders).toEqual([]);
  });
});
