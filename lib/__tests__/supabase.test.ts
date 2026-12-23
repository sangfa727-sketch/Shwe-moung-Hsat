import { describe, expect, it, vi } from "vitest";
import { isSupabaseConfigured } from "../supabase-config";
import {
  authErrorMessage, syncStateDiff,
} from "../supabase";
import {
  isAllowedTransition, itemFromRow, itemToRow, mergeRemoteSlice, orderFromRow, orderToRow,
  profileFromRow, shopFromRow, shopToRow, visibleTabs, wardFromRow, wardToRow,
  type Profile,
} from "../supabase-domain";
import { demoSeedState as seedState } from "../seed";
import type { Order } from "../types";

describe("config detection", () => {
  it("empty config = demo mode", () => {
    expect(isSupabaseConfigured({ url: "", anonKey: "" })).toBe(false);
  });
  it("valid legacy Supabase credentials never activate the retired backend", () => {
    expect(isSupabaseConfigured({
      url: "https://abcdefgh.supabase.co",
      anonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.anon-key-value",
    })).toBe(false);
  });
  it("rejects non-supabase url and short key", () => {
    expect(isSupabaseConfigured({ url: "https://example.com", anonKey: "x".repeat(30) })).toBe(false);
    expect(isSupabaseConfigured({ url: "https://abcdefgh.supabase.co", anonKey: "short" })).toBe(false);
  });
});

describe("role gating", () => {
  const profile = (role: Profile["role"]): Profile => ({
    id: "u1", role, name: "Test", phone: "", shopId: null, riderId: null,
  });
  it("demo mode shows all preview tabs", () => {
    expect(visibleTabs(false, null)).toEqual({
      home: true, cart: true, orders: true, owner: true, admin: true, rider: true,
    });
  });
  it("guest sees only home + cart", () => {
    const t = visibleTabs(true, null);
    expect(t.home && t.cart).toBe(true);
    expect(t.orders || t.owner || t.admin || t.rider).toBe(false);
  });
  it("customer has no owner/admin/rider", () => {
    const t = visibleTabs(true, profile("customer"));
    expect(t.orders).toBe(true);
    expect(t.owner || t.admin || t.rider).toBe(false);
  });
  it("shop_owner gets owner, rider gets rider, admin gets all", () => {
    expect(visibleTabs(true, profile("shop_owner")).owner).toBe(true);
    expect(visibleTabs(true, profile("shop_owner")).admin).toBe(false);
    expect(visibleTabs(true, profile("rider")).rider).toBe(true);
    expect(visibleTabs(true, profile("rider")).owner).toBe(false);
    expect(Object.values(visibleTabs(true, profile("admin"))).every(Boolean)).toBe(true);
  });
});

describe("status transition guard mirror", () => {
  it("allows the real flow", () => {
    expect(isAllowedTransition("pending", "accepted")).toBe(true);
    expect(isAllowedTransition("ready", "assigned")).toBe(true);
    expect(isAllowedTransition("assigned", "picked_up")).toBe(true);
    expect(isAllowedTransition("picked_up", "delivered")).toBe(true);
    expect(isAllowedTransition("delivery_failed", "assigned")).toBe(true);
  });
  it("blocks skips and terminal exits", () => {
    expect(isAllowedTransition("pending", "delivered")).toBe(false);
    expect(isAllowedTransition("pending", "picked_up")).toBe(false);
    expect(isAllowedTransition("delivered", "pending")).toBe(false);
    expect(isAllowedTransition("cancelled", "accepted")).toBe(false);
    expect(isAllowedTransition("rejected", "preparing")).toBe(false);
  });
});

describe("row mapping round-trips", () => {
  it("ward/shop/item", () => {
    const ward = { id: "ward-1", name: "ရပ်ကွက် (၁)", deliveryFee: 1000, deliveryMinutes: 20, isDemo: true };
    expect(wardFromRow(wardToRow(ward))).toEqual(ward);
    const shop = {
      id: "shop-shwe", name: "ဆိုင်", wardId: "ward-1", category: "မြန်မာစာ",
      description: "d", prepMinutes: 15, isOpen: true, isDemo: true,
    };
    expect(shopFromRow(shopToRow(shop))).toEqual(shop);
    const item = {
      id: "item-1", shopId: "shop-shwe", name: "ဟင်း", price: 4500,
      category: "ထမင်းဟင်း", description: "", isAvailable: true,
      options: ["အစပ်နည်း"], photoDataUrl: "https://x.supabase.co/storage/p.jpg",
    };
    expect(itemFromRow(itemToRow(item))).toEqual(item);
  });
  it("data-url photo is not stored in the row (storage upload instead)", () => {
    const row = itemToRow({
      id: "i", shopId: "s", name: "n", price: 1, category: "c",
      description: "", isAvailable: true, photoDataUrl: "data:image/jpeg;base64,AAA",
    });
    expect(row.photo_url).toBeNull();
  });
  it("order with items, rider, COD", () => {
    const order: Order = {
      id: "o1", code: "SMH-1", customerUserId: "user-1", shopId: "shop-shwe", shopName: "ဆိုင်",
      customerName: "မောင်", phone: "09123456789", wardId: "ward-1",
      wardName: "ရပ်ကွက် (၁)", address: "a", landmark: "l", note: "",
      paymentMethod: "cod",
      items: [{ itemId: "item-1", name: "ဟင်း", option: "အစပ်နည်း", unitPrice: 4500, qty: 2 }],
      subtotal: 9000, deliveryFee: 1000, total: 10000, etaMinutes: 35,
      placedAt: 1700000000000, etaDeadline: 1700002100000,
      acceptDeadline: 1700000600000, status: "delivered",
      history: [{ status: "pending", at: 1700000000000 }],
      riderId: "rider-demo-1", riderName: "ကိုအောင်", riderPhone: "09111111111",
      assignedAt: 1700001000000, deliveredAt: 1700002000000, codCollected: 10000,
    };
    const row = orderToRow(order, "user-1");
    expect(row.customer_user_id).toBe("user-1");
    expect(row).not.toHaveProperty("customer_id");
    const back = orderFromRow(row, [{
      order_id: "o1", item_id: "item-1", name: "ဟင်း", option: "အစပ်နည်း",
      unit_price: 4500, qty: 2,
    }]);
    expect(back).toEqual(order);
  });
  it("profile", () => {
    expect(profileFromRow({
      id: "u", role: "rider", name: "n", phone: "09", shop_id: null, rider_id: "r1",
    })).toEqual({ id: "u", role: "rider", name: "n", phone: "09", shopId: null, riderId: "r1" });
  });
});

describe("mergeRemoteSlice keeps cart + selected ward", () => {
  it("preserves local-only fields", () => {
    const local = seedState();
    local.cart = { shopId: "shop-shwe", lines: [{ itemId: "item-pork", qty: 1 }] };
    local.selectedWardId = "ward-2";
    const merged = mergeRemoteSlice(local, {
      cityName: "မိုင်းဆတ်", wards: local.wards, shops: [], items: [],
      orders: [], riders: [], settings: { acceptTimeoutMinutes: 5, commissionPercent: 10 },
    });
    expect(merged.cart.lines).toHaveLength(1);
    expect(merged.selectedWardId).toBe("ward-2");
    expect(merged.settings.commissionPercent).toBe(10);
  });
});

describe("syncStateDiff with mocked client", () => {
  function mockClient() {
    const calls: { table: string; op: string; payload: unknown }[] = [];
    const from = (table: string) => ({
      upsert: (payload: unknown) => { calls.push({ table, op: "upsert", payload }); return Promise.resolve({ error: null }); },
      insert: (payload: unknown) => { calls.push({ table, op: "insert", payload }); return Promise.resolve({ error: null }); },
      update: (payload: unknown) => {
        calls.push({ table, op: "update", payload });
        return { eq: () => Promise.resolve({ error: null }) };
      },
      delete: () => ({ in: () => { calls.push({ table, op: "delete", payload: null }); return Promise.resolve({ error: null }); } }),
    });
    return { calls, client: { from } as never };
  }
  const profile: Profile = {
    id: "user-1", role: "customer", name: "n", phone: "", shopId: null, riderId: null,
  };

  it("new order inserts order + items with customer_user_id", async () => {
    const { calls, client } = mockClient();
    const prev = seedState();
    const order: Order = {
      ...prev.orders[0], id: "order-new", code: "SMH-NEW", status: "pending",
    };
    const next = { ...prev, orders: [order, ...prev.orders] };
    await syncStateDiff(client, prev, next, { profile });
    const orderInsert = calls.find((c) => c.table === "orders" && c.op === "insert");
    expect(orderInsert).toBeTruthy();
    expect((orderInsert!.payload as Record<string, unknown>).customer_user_id).toBe("user-1");
    expect(orderInsert!.payload).not.toHaveProperty("customer_id");
    expect(calls.some((c) => c.table === "order_items" && c.op === "insert")).toBe(true);
  });

  it("status change updates only that order; no-op diff writes nothing", async () => {
    const { calls, client } = mockClient();
    const prev = seedState();
    await syncStateDiff(client, prev, prev, { profile });
    expect(calls).toHaveLength(0);
    const changed = {
      ...prev,
      orders: prev.orders.map((o, i) => (i === 0 ? { ...o, status: "accepted" as const } : o)),
    };
    await syncStateDiff(client, prev, changed, { profile });
    expect(calls).toEqual([
      expect.objectContaining({ table: "orders", op: "update" }),
    ]);
  });
});

describe("auth error messages are Burmese", () => {
  it("maps common errors", () => {
    expect(authErrorMessage({ message: "Invalid login credentials" })).toContain("မှားနေပါတယ်");
    expect(authErrorMessage({ message: "User already registered" })).toContain("ရှိပြီးသား");
    expect(authErrorMessage({ message: "Failed to fetch" })).toContain("အင်တာနက်");
  });
});
