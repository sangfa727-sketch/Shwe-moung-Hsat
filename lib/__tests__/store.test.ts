import { describe, expect, it } from "vitest";
import { demoSeedState, seedState } from "../seed";
import { isValidStoredStateShape, migrateState, saveStateIfUnchanged, STATE_STORAGE_KEY } from "../store";

describe("production cutover migration", () => {
  it("preserves edited legacy records even when their demo marker remains", async () => {
    const legacy = structuredClone(demoSeedState());
    legacy.schemaVersion = 10;
    legacy.wards[0].name = "အသုံးပြုသူ ပြင်ဆင်ထားသော ရပ်ကွက်";
    legacy.shops[0].name = "အသုံးပြုသူ ပြင်ဆင်ထားသော ဆိုင်";
    legacy.items[0].price = 9900;
    legacy.orders[0].status = "delivered";
    legacy.riders[0].name = "အသုံးပြုသူ ပြင်ဆင်ထားသော Rider";

    const migrated = migrateState(legacy);

    expect(migrated.schemaVersion).toBe(11);
    expect(migrated.wards[0].name).toBe("အသုံးပြုသူ ပြင်ဆင်ထားသော ရပ်ကွက်");
    expect(migrated.shops[0].name).toBe("အသုံးပြုသူ ပြင်ဆင်ထားသော ဆိုင်");
    expect(migrated.items[0].price).toBe(9900);
    expect(migrated.orders[0].status).toBe("delivered");
    expect(migrated.riders[0].name).toBe("အသုံးပြုသူ ပြင်ဆင်ထားသော Rider");
    expect(migrated.shops).toHaveLength(4);
    expect(migrated.items).toHaveLength(9);
    expect(migrated.orders).toHaveLength(4);
    expect(migrated.riders).toHaveLength(3);
  });

  it("starts new production state without demo business or transaction records", async () => {
    const state = seedState();
    expect(state.wards).toHaveLength(0);
    expect(state.shops).toHaveLength(0);
    expect(state.items).toHaveLength(0);
    expect(state.orders).toHaveLength(0);
    expect(state.riders).toHaveLength(0);
  });
});

 
describe("persisted state shape validation", () => {
  it("accepts a complete current state", () => {
    expect(isValidStoredStateShape(seedState())).toBe(true);
  });

  it("rejects missing cart data or a non-array cart lines field", () => {
    const state = seedState();
    const { cart: _cart, ...withoutCart } = state;
    expect(isValidStoredStateShape(withoutCart)).toBe(false);
    expect(isValidStoredStateShape({
      ...state,
      cart: { ...state.cart, lines: {} },
    })).toBe(false);
  });

  it("rejects a current-version record with missing orders but preserves v1 migration compatibility", () => {
    const state = seedState();
    expect(isValidStoredStateShape({ ...state, orders: undefined })).toBe(false);
    expect(isValidStoredStateShape({ ...state, schemaVersion: 1, orders: undefined })).toBe(true);
  });

  it("rejects malformed nested records before migrations dereference them", () => {
    const state = seedState();
    const legacy = demoSeedState();
    expect(isValidStoredStateShape({ ...state, wards: [null] })).toBe(false);
    expect(isValidStoredStateShape({ ...legacy, wards: [{ ...legacy.wards[0], deliveryFee: "free" }] })).toBe(false);
    expect(isValidStoredStateShape({ ...legacy, shops: [null] })).toBe(false);
    expect(isValidStoredStateShape({ ...legacy, items: [{ ...legacy.items[0], optionPrices: [] }] })).toBe(false);
    expect(isValidStoredStateShape({ ...legacy, cart: { ...legacy.cart, lines: [null] } })).toBe(false);
    expect(isValidStoredStateShape({ ...legacy, riders: [null] })).toBe(false);
    expect(isValidStoredStateShape({ ...legacy, orders: [{ ...legacy.orders[0], history: [null] }] })).toBe(false);
    expect(isValidStoredStateShape({ ...legacy, orders: [{ ...legacy.orders[0], items: [null] }] })).toBe(false);
  });

  it("rejects malformed persisted option prices but accepts zero", () => {
    const state = demoSeedState();
    const item = state.items[0];
    const invalidPrices: unknown[] = [-1, Number.NaN, Number.POSITIVE_INFINITY, 1.5, "500"];
    for (const price of invalidPrices) {
      expect(isValidStoredStateShape({
        ...state,
        items: [{ ...item, optionPrices: { "အစပ်များ": price } }, ...state.items.slice(1)],
      })).toBe(false);
    }
    expect(isValidStoredStateShape({
      ...state,
      items: [{ ...item, optionPrices: { "အစပ်များ": 0 } }, ...state.items.slice(1)],
    })).toBe(true);
  });

  it("keeps supported v1 snapshots without orders valid when their core collections are sound", () => {
    const state = seedState();
    const { orders: _orders, ...v1 } = state;
    expect(isValidStoredStateShape({ ...v1, schemaVersion: 1 })).toBe(true);
  });
});

describe("multi-tab localStorage compare-and-set", () => {
  const testLocks = { request: async (_name: string, callback: (lock: Lock | null) => Promise<unknown>) => callback(null) } as unknown as Pick<LockManager, "request">;

  function memoryStorage(initial: string | null) {
    let value = initial;
    return {
      getItem: (key: string) => key === STATE_STORAGE_KEY ? value : null,
      setItem: (key: string, next: string) => { if (key === STATE_STORAGE_KEY) value = next; },
      current: () => value,
    };
  }

  it("persists when the stored snapshot is still the one this tab observed", async () => {
    const original = seedState();
    const expected = JSON.stringify(original);
    const storage = memoryStorage(expected);
    const next = { ...original, cityName: "Taunggyi" };

    const result = await saveStateIfUnchanged(next, expected, storage, testLocks);

    expect(result.ok).toBe(true);
    expect(storage.current()).toBe(JSON.stringify(next));
    if (result.ok) expect(result.snapshot).toBe(storage.current());
  });

  it("rejects a stale tab write and preserves the other tab's newer data", async () => {
    const original = seedState();
    const expected = JSON.stringify(original);
    const otherTabState = { ...original, cityName: "Other tab update" };
    const storage = memoryStorage(JSON.stringify(otherTabState));
    const staleTabState = { ...original, cityName: "Stale tab overwrite" };

    const result = await saveStateIfUnchanged(staleTabState, expected, storage, testLocks);

    expect(result).toEqual({ ok: false, reason: "conflict" });
    expect(storage.current()).toBe(JSON.stringify(otherTabState));
  });

  it("allows the first tab to create an initially empty store", async () => {
    const state = seedState();
    const storage = memoryStorage(null);

    const result = await saveStateIfUnchanged(state, null, storage, testLocks);

    expect(result.ok).toBe(true);
    expect(storage.current()).toBe(JSON.stringify(state));
  });

  it("reports unavailable storage instead of claiming a successful save", async () => {
    const state = seedState();
    const storage = {
      getItem: () => null,
      setItem: () => { throw new Error("quota exceeded"); },
    };

    expect(await saveStateIfUnchanged(state, null, storage, testLocks)).toEqual({
      ok: false, reason: "unavailable",
    });
  });
});
