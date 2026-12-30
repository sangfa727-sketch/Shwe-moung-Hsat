import { neonApiRequest, neonApiUpload } from "./api-client";
import { mapNeonOrder, type NeonOrderRecord } from "./neon-orders";
import type { Order } from "./types";

export interface NeonAdminShop {
  id: string;
  ownerUserId: string;
  wardId: string;
  categoryId: string | null;
  name: string;
  description: string;
  phone: string;
  address: string;
  landmark: string;
  prepMinutes: number;
  minOrderMmk: number;
  isOpen: boolean;
  isSuspended: boolean;
  suspendReason: string | null;
  approvalStatus: "pending" | "approved" | "rejected";
  rejectionReason: string | null;
  appliedAt: string | null;
  reviewedAt: string | null;
}

export interface NeonAdminWard {
  id: string;
  name: string;
  deliveryFeeMmk: number;
  deliveryMinutes: number;
  sortOrder: number;
  isActive: boolean;
}

export interface NeonAdminCategory {
  id: string;
  name: string;
  icon: string;
  color: string;
  photoUrl: string | null;
  sortOrder: number;
  isActive: boolean;
  isVisible: boolean;
}

export interface NeonAdminRider {
  id: string;
  name: string;
  phone: string;
  vehicleNote: string | null;
  isActive: boolean;
  isOnline: boolean;
}

export interface NeonSettlementEntity {
  entityId: string;
  name: string;
  delivered: number;
  subtotalMmk: number;
  deliveryFeesMmk: number;
  paid: boolean;
  codMmk?: number;
  kbzpayMmk?: number;
  waveMmk?: number;
  codCollectedMmk?: number;
  commissionPercent?: number | null;
  commissionMmk?: number | null;
}

export interface NeonSettlementReport {
  date: string;
  commissionPercent: number | null;
  shops: NeonSettlementEntity[];
  riders: NeonSettlementEntity[];
}

interface OrderResponse { order: NeonOrderRecord }

export async function listNeonAdminRiders(): Promise<NeonAdminRider[]> {
  const result = await neonApiRequest<{ riders: NeonAdminRider[] }>("/v1/admin/riders");
  return result.riders;
}

export async function assignNeonAdminRider(orderId: string, riderId: string): Promise<Order> {
  const result = await neonApiRequest<OrderResponse>(
    `/v1/admin/orders/${encodeURIComponent(orderId)}/assign`,
    { method: "POST", body: { riderId } },
  );
  return mapNeonOrder(result.order);
}

export async function unassignNeonAdminRider(orderId: string): Promise<Order> {
  const result = await neonApiRequest<OrderResponse>(
    `/v1/admin/orders/${encodeURIComponent(orderId)}/unassign`,
    { method: "POST", body: {} },
  );
  return mapNeonOrder(result.order);
}

export async function listNeonAdminShops(status: "pending" | "approved" | "rejected" | "all" = "pending"): Promise<NeonAdminShop[]> {
  const result = await neonApiRequest<{ shops: NeonAdminShop[] }>(`/v1/admin/shops?status=${status}`);
  return result.shops;
}

export async function reviewNeonAdminShop(
  shopId: string,
  action: "approve" | "reject" | "suspend" | "reactivate",
  reason?: string,
): Promise<NeonAdminShop> {
  const result = await neonApiRequest<{ shop: NeonAdminShop }>(
    `/v1/admin/shops/${encodeURIComponent(shopId)}/${action}`,
    { method: "POST", body: reason === undefined ? {} : { reason } },
  );
  return result.shop;
}

export async function listNeonAdminWards(): Promise<NeonAdminWard[]> {
  const result = await neonApiRequest<{ wards: NeonAdminWard[] }>("/v1/admin/wards");
  return result.wards;
}

export async function createNeonAdminWard(input: Pick<NeonAdminWard, "name" | "deliveryFeeMmk" | "deliveryMinutes">): Promise<NeonAdminWard> {
  const result = await neonApiRequest<{ ward: NeonAdminWard }>("/v1/admin/wards", { method: "POST", body: input });
  return result.ward;
}

export async function updateNeonAdminWard(wardId: string, input: Partial<Omit<NeonAdminWard, "id">>): Promise<NeonAdminWard> {
  const result = await neonApiRequest<{ ward: NeonAdminWard }>(`/v1/admin/wards/${encodeURIComponent(wardId)}`, {
    method: "PATCH", body: input,
  });
  return result.ward;
}

export async function deleteNeonAdminWard(wardId: string): Promise<void> {
  await neonApiRequest(`/v1/admin/wards/${encodeURIComponent(wardId)}`, { method: "DELETE" });
}

export async function uploadNeonAdminCategoryImage(file: File): Promise<{ photoUrl: string; objectKey: string; sizeBytes: number }> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size < 1 || file.size > 5 * 1024 * 1024) {
    throw new Error("JPG, PNG သို့မဟုတ် WebP ပုံ 5 MB အောက်သာ ရွေးပါ");
  }
  return neonApiUpload("/v1/admin/categories/images", file);
}

export async function listNeonAdminCategories(): Promise<NeonAdminCategory[]> {
  const result = await neonApiRequest<{ categories: NeonAdminCategory[] }>("/v1/admin/categories");
  return result.categories;
}

export async function createNeonAdminCategory(input: Pick<NeonAdminCategory, "name"> & Partial<Omit<NeonAdminCategory, "id" | "name">>): Promise<NeonAdminCategory> {
  const result = await neonApiRequest<{ category: NeonAdminCategory }>("/v1/admin/categories", { method: "POST", body: input });
  return result.category;
}

export async function updateNeonAdminCategory(categoryId: string, input: Partial<Omit<NeonAdminCategory, "id">>): Promise<NeonAdminCategory> {
  const result = await neonApiRequest<{ category: NeonAdminCategory }>(`/v1/admin/categories/${encodeURIComponent(categoryId)}`, {
    method: "PATCH", body: input,
  });
  return result.category;
}

export async function deleteNeonAdminCategory(categoryId: string): Promise<void> {
  await neonApiRequest(`/v1/admin/categories/${encodeURIComponent(categoryId)}`, { method: "DELETE" });
}

export async function getNeonAdminSettlement(date: string): Promise<NeonSettlementReport> {
  return neonApiRequest<NeonSettlementReport>(`/v1/admin/settlement?date=${encodeURIComponent(date)}`);
}

export async function markNeonAdminSettlement(input: {
  date: string; entityKind: "shop" | "rider"; entityId: string; paid: boolean;
}): Promise<void> {
  await neonApiRequest("/v1/admin/settlement/marks", { method: "POST", body: input });
}

export interface NeonOwnerAdmin {
  id: string;
  name: string;
  email: string;
  appointedAt?: string;
  isOwner: boolean;
}

export async function listNeonOwnerAdmins(): Promise<NeonOwnerAdmin[]> {
  const result = await neonApiRequest<{ admins: NeonOwnerAdmin[] }>("/v1/owner/admins");
  return result.admins;
}

export async function appointNeonAdmin(email: string): Promise<NeonOwnerAdmin> {
  const result = await neonApiRequest<{ admin: NeonOwnerAdmin }>("/v1/owner/admins", {
    method: "POST", body: { email },
  });
  return result.admin;
}

export async function revokeNeonAdmin(adminId: string): Promise<void> {
  await neonApiRequest(`/v1/owner/admins/${encodeURIComponent(adminId)}`, { method: "DELETE" });
}

export interface NeonOwnerAuditEvent {
  id: string;
  action: "admin_appointed" | "admin_revoked";
  occurredAt: string;
  details: Record<string, unknown>;
  actorName: string;
  actorEmail: string;
  targetName: string;
  targetEmail: string;
}

export async function listNeonOwnerAudit(limit = 50, offset = 0): Promise<NeonOwnerAuditEvent[]> {
  const result = await neonApiRequest<{ events: NeonOwnerAuditEvent[] }>(
    `/v1/owner/audit?limit=${encodeURIComponent(String(limit))}&offset=${encodeURIComponent(String(offset))}`,
  );
  return result.events;
}

export interface NeonMigrationRecord {
  version: number;
  name: string;
  appliedAt: string;
  checksumPresent: boolean;
}

export interface NeonMigrationStatus {
  environment: "development" | "production" | "unknown";
  latestVersion: number;
  migrations: NeonMigrationRecord[];
}

export async function getNeonOwnerMigrationStatus(): Promise<NeonMigrationStatus> {
  return neonApiRequest<NeonMigrationStatus>("/v1/owner/migrations");
}
