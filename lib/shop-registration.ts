import type { Shop, ShopApprovalStatus } from "./types";

/**
 * Shop registration (owner applies → admin approves).
 *
 * One owner account may own many shops (branches); each shop is applied
 * for and approved separately. Only approved shops are visible to
 * customers. Shops created before this feature (demo/legacy data, or
 * added directly by admin) have no approvalStatus and count as approved,
 * so existing on-device data keeps working unchanged.
 *
 * Demo mode has no real auth yet, so the on-device owner identity is a
 * single labelled demo owner; when accounts connect, ownerId becomes
 * the account id and the same rules apply server-side.
 */
export const DEMO_OWNER_ID = "owner-demo";
export const DEMO_OWNER_NAME = "နမူနာ ဆိုင်ရှင်";

export function approvalStatusOf(shop: Shop): ShopApprovalStatus {
  return shop.approvalStatus ?? "approved";
}

export function isShopApproved(shop: Shop): boolean {
  return approvalStatusOf(shop) === "approved";
}

/** Customer-facing visibility: approved shops only, never pending/rejected. */
export function customerVisibleShops(shops: Shop[]): Shop[] {
  return shops.filter(isShopApproved);
}

/**
 * Shops one owner may manage. An owner sees only their own shops —
 * never another owner's. `ownShopId` keeps the connected-mode profile
 * link (profile.shopId) working alongside ownerId.
 */
export function shopsForOwner(
  shops: Shop[],
  ownerId: string,
  ownShopId?: string | null,
): Shop[] {
  return shops.filter(
    (s) => s.ownerId === ownerId || (ownShopId != null && s.id === ownShopId),
  );
}

/** Applications waiting for admin review, oldest first. */
export function pendingApplications(shops: Shop[]): Shop[] {
  return shops
    .filter((s) => approvalStatusOf(s) === "pending")
    .sort((a, b) => (a.appliedAt ?? 0) - (b.appliedAt ?? 0));
}

/** Owner submits a new shop: pending until admin approves. */
export function applyForShop(
  draft: Shop,
  owner: { id: string; name: string },
  now = Date.now(),
): Shop {
  return {
    ...draft,
    ownerId: owner.id,
    ownerName: owner.name,
    approvalStatus: "pending",
    rejectionReason: undefined,
    appliedAt: now,
    reviewedAt: undefined,
    isSuspended: false,
    suspendReason: undefined,
  };
}

/** Admin adds a shop directly: approved immediately, no queue. */
export function adminCreatedShop(draft: Shop, now = Date.now()): Shop {
  return {
    ...draft,
    approvalStatus: "approved",
    rejectionReason: undefined,
    reviewedAt: now,
  };
}

export function approveShop(shop: Shop, now = Date.now()): Shop {
  return {
    ...shop,
    approvalStatus: "approved",
    rejectionReason: undefined,
    reviewedAt: now,
  };
}

/** Reject with a reason the owner can see; empty reason = no change. */
export function rejectShop(shop: Shop, reason: string, now = Date.now()): Shop | null {
  const clean = reason.trim();
  if (!clean) return null;
  return {
    ...shop,
    approvalStatus: "rejected",
    rejectionReason: clean,
    reviewedAt: now,
  };
}

/** Owner fixes a rejected application and sends it back to the queue. */
export function reapplyShop(shop: Shop, now = Date.now()): Shop {
  return {
    ...shop,
    approvalStatus: "pending",
    rejectionReason: undefined,
    appliedAt: now,
    reviewedAt: undefined,
  };
}

export const APPROVAL_LABEL: Record<ShopApprovalStatus, string> = {
  pending: "Admin အတည်ပြုရန် စောင့်ဆိုင်းဆဲ",
  approved: "အတည်ပြုပြီး",
  rejected: "ပယ်ချထားသည်",
};
