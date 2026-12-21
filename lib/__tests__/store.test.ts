import { describe, expect, it } from "vitest";
import { demoSeedState, seedState } from "../seed";
import { migrateState } from "../store";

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
