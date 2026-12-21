import { describe, expect, it } from "vitest";
import { demoSeedState, seedState } from "../seed";
import { migrateState, saveStateIfUnchanged, STATE_STORAGE_KEY } from "../store";

describe("production cutover migration", () => {
  it("preserves edited legacy records even when their demo marker remains", () => {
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

  it("starts new production state without demo business or transaction records", () => {
    const state = seedState();
    expect(state.wards).toHaveLength(0);
    expect(state.shops).toHaveLength(0);
    expect(state.items).toHaveLength(0);
    expect(state.orders).toHaveLength(0);
    expect(state.riders).toHaveLength(0);
  });
});

 
describe("multi-tab localStorage compare-and-set", () => {
  function memoryStorage(initial: string | null) {
    let value = initial;
    return {
      getItem: (key: string) => key === STATE_STORAGE_KEY ? value : null,
      setItem: (key: string, next: string) => { if (key === STATE_STORAGE_KEY) value = next; },
      current: () => value,
    };
  }

  it("persists when the stored snapshot is still the one this tab observed", () => {
    const original = seedState();
    const expected = JSON.stringify(original);
    const storage = memoryStorage(expected);
    const next = { ...original, cityName: "Taunggyi" };

    const result = saveStateIfUnchanged(next, expected, storage);

    expect(result.ok).toBe(true);
    expect(storage.current()).toBe(JSON.stringify(next));
    if (result.ok) expect(result.snapshot).toBe(storage.current());
  });

  it("rejects a stale tab write and preserves the other tab's newer data", () => {
    const original = seedState();
    const expected = JSON.stringify(original);
    const otherTabState = { ...original, cityName: "Other tab update" };
    const storage = memoryStorage(JSON.stringify(otherTabState));
    const staleTabState = { ...original, cityName: "Stale tab overwrite" };

    const result = saveStateIfUnchanged(staleTabState, expected, storage);

    expect(result).toEqual({ ok: false, reason: "conflict" });
    expect(storage.current()).toBe(JSON.stringify(otherTabState));
  });

  it("allows the first tab to create an initially empty store", () => {
    const state = seedState();
    const storage = memoryStorage(null);

    const result = saveStateIfUnchanged(state, null, storage);

    expect(result.ok).toBe(true);
    expect(storage.current()).toBe(JSON.stringify(state));
  });

  it("reports unavailable storage instead of claiming a successful save", () => {
    const state = seedState();
    const storage = {
      getItem: () => null,
      setItem: () => { throw new Error("quota exceeded"); },
    };

    expect(saveStateIfUnchanged(state, null, storage)).toEqual({
      ok: false, reason: "unavailable",
    });
  });
});
