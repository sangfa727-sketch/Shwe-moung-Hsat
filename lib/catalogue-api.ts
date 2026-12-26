import type { MenuItem, Shop, Ward } from "./types";

/**
 * Slice 2 frontend wiring: customer catalogue (wards/shops/menu) reads
 * from the Neon Function catalogue API when configured and reachable.
 * Any absence/failure/empty result falls back to the clearly labelled
 * on-device demo catalogue — demo data is never presented as real.
 */
export const NEON_API_URL =
  typeof process !== "undefined" ? process.env.NEXT_PUBLIC_NEON_API_URL : undefined;

export interface Catalogue {
  source: "api" | "demo";
  wards: Ward[];
  shops: Shop[];
  items: MenuItem[];
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const time = (v: unknown): string | undefined => {
  const s = str(v);
  return /^\d{2}:\d{2}/.test(s) ? s.slice(0, 5) : undefined;
};

export function mapApiWard(raw: unknown): Ward | null {
  const r = raw as Record<string, unknown>;
  if (!r || !str(r.id) || !str(r.name)) return null;
  return {
    id: str(r.id),
    name: str(r.name),
    deliveryFee: num(r.deliveryFeeMmk),
    deliveryMinutes: num(r.deliveryMinutes),
  };
}

export function mapApiShop(raw: unknown): Shop | null {
  const r = raw as Record<string, unknown>;
  if (!r || !str(r.id) || !str(r.name) || !str(r.wardId)) return null;
  return {
    id: str(r.id),
    name: str(r.name),
    wardId: str(r.wardId),
    category: str(r.categoryName) || "အခြား",
    description: str(r.description),
    prepMinutes: num(r.prepMinutes),
    isOpen: r.isOpen === true,
    phone: str(r.phone) || undefined,
    address: str(r.address) || undefined,
    landmark: str(r.landmark) || undefined,
    openTime: time(r.openTime),
    closeTime: time(r.closeTime),
    closedDays: Array.isArray(r.closedDays)
      ? r.closedDays.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6)
      : [],
    minOrder: num(r.minOrderMmk),
    coverPhotoDataUrl: str(r.coverImageUrl) || undefined,
    approvalStatus: "approved", // API only exposes approved, non-suspended shops
  };
}

export function mapApiMenuItem(raw: unknown): MenuItem | null {
  const r = raw as Record<string, unknown>;
  if (!r || !str(r.id) || !str(r.shopId) || !str(r.name)) return null;
  const options = Array.isArray(r.options)
    ? r.options.filter((o): o is string => typeof o === "string" && o.length > 0)
    : [];
  const optionPrices: Record<string, number> = {};
  if (r.optionPrices && typeof r.optionPrices === "object") {
    for (const [k, v] of Object.entries(r.optionPrices as Record<string, unknown>)) {
      if (options.includes(k)) optionPrices[k] = num(v);
    }
  }
  return {
    id: str(r.id),
    shopId: str(r.shopId),
    name: str(r.name),
    price: num(r.priceMmk),
    category: str(r.categoryName) || "အခြား",
    description: str(r.description),
    photoDataUrl: str(r.photoUrl) || undefined,
    isAvailable: r.isAvailable === true,
    options: options.length ? options : undefined,
    optionPrices: Object.keys(optionPrices).length ? optionPrices : undefined,
    isPopular: r.isPopular === true,
  };
}

type FetchFn = (url: string) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;

/** Fetch + map the full catalogue; null = caller uses labelled demo data. */
export async function fetchApiCatalogue(
  baseUrl: string | undefined,
  fetchFn: FetchFn = (url) => fetch(url),
): Promise<Omit<Catalogue, "source"> | null> {
  const base = (baseUrl || "").replace(/\/+$/, "");
  if (!base) return null;
  try {
    const get = async (path: string) => {
      const res = await fetchFn(`${base}${path}`);
      if (!res.ok) throw new Error(path);
      return (await res.json()) as Record<string, unknown>;
    };
    const [wardBody, shopBody] = await Promise.all([
      get("/v1/catalogue/wards?limit=100"),
      get("/v1/catalogue/shops?limit=100"),
    ]);
    const wards = (Array.isArray(wardBody.wards) ? wardBody.wards : [])
      .map(mapApiWard).filter((w): w is Ward => w !== null);
    const shops = (Array.isArray(shopBody.shops) ? shopBody.shops : [])
      .map(mapApiShop).filter((s): s is Shop => s !== null);
    // Empty catalogue = backend not seeded/deployed yet: keep demo labelled.
    if (!wards.length || !shops.length) return null;
    const menus = await Promise.all(
      shops.map((s) => get(`/v1/catalogue/shops/${encodeURIComponent(s.id)}/menu?limit=100`)),
    );
    const items = menus.flatMap((body) =>
      (Array.isArray(body.menuItems) ? body.menuItems : [])
        .map(mapApiMenuItem).filter((i): i is MenuItem => i !== null),
    );
    return { wards, shops, items };
  } catch {
    return null;
  }
}

/** Pure fallback choice, unit-tested: API only when it really returned data. */
export function chooseCatalogue(
  api: Omit<Catalogue, "source"> | null,
  demo: Omit<Catalogue, "source">,
): Catalogue {
  if (api && api.wards.length && api.shops.length) return { source: "api", ...api };
  return { source: "demo", ...demo };
}
