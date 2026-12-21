import type { AppState } from "./types";
import { demoOrders, demoOrdersM3, demoRiders, seedState } from "./seed";
import { DEMO_OWNER_ID, DEMO_OWNER_NAME } from "./shop-registration";
import { ensureShopCategories } from "./shop-categories";

/**
 * Legacy device-local data layer (Milestones 1-3).
 *
 * Authentication, user profiles, and role requests now use Neon. This
 * repository still stores the operational/demo AppState in localStorage;
 * it is not a Neon-backed, cross-device, or multi-tenant data repository.
 * Do not treat local records as authoritative server data or as an
 * authorization boundary. Operational Neon APIs and tenant-scoped RLS
 * must be implemented before these records can be moved to production use.
 *
 * Migrations are additive and versioned (schemaVersion) so existing
 * on-device shops, menu, cart, and orders are preserved.
 */
const KEY = "shwe-moung-hsat-m1-v1";
export const CURRENT_SCHEMA_VERSION = 11;