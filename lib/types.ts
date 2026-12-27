export interface Ward {
  id: string;
  name: string;
  deliveryFee: number; // MMK
  deliveryMinutes: number;
  isDemo?: boolean;
}

/** Shop registration state: owner applies, admin approves.
 *  Undefined (demo/legacy/admin-added) counts as approved. */
export type ShopApprovalStatus = "pending" | "approved" | "rejected";

export interface Shop {
  id: string;
  name: string;
  wardId: string;
  category: string;
  description: string;
  prepMinutes: number;
  /** Manual open/closed switch (owner toggle). Opening hours below can
   *  only close the shop further; they never force it open. */
  isOpen: boolean;
  isDemo?: boolean;
  /* --- Section 1 (shop owner): all optional, migration-safe --- */
  phone?: string;
  address?: string;
  landmark?: string;
  /** "HH:MM" 24h local. Both set = opening-hours window applies.
   *  closeTime <= openTime means past midnight (e.g. 17:00–02:00). */
  openTime?: string;
  closeTime?: string;
  /** Weekdays the shop never opens: 0 = Sunday … 6 = Saturday. */
  closedDays?: number[];
  /** Minimum food subtotal (MMK) to place an order; 0/undefined = none. */
  minOrder?: number;
  coverPhotoDataUrl?: string; // on-device photo; storage URL later
  /* --- Section 2 (admin): platform suspension --- */
  /** Admin suspended this shop: ordering blocked regardless of the
   *  owner's open toggle/hours, labelled ယာယီရပ်ထားသည် to customers. */
  isSuspended?: boolean;
  suspendReason?: string;
  /** Owner-ordered menu category names (items reference by name). */
  menuCategories?: string[];
  /* --- Shop registration: owner applies, admin approves --- */
  /** Owning account id. One owner may own many shops (branches);
   *  each shop is applied for / approved separately. */
  ownerId?: string;
  ownerName?: string;
  /** Only "approved" shops are visible to customers. */
  approvalStatus?: ShopApprovalStatus;
  /** Admin's rejection reason, shown to the owner. */
  rejectionReason?: string;
  appliedAt?: number;
  reviewedAt?: number;
}

/** Admin-managed shop category (အမျိုးအစား). Shops reference it by
 *  name (Shop.category); icon/color drive the customer category row. */
export interface ShopCategory {
  id: string;
  name: string;
  /** Icon key from lib/shop-categories CATEGORY_ICON_OPTIONS. */
  icon: string;
  /** Colour key from lib/shop-categories CATEGORY_COLOR_OPTIONS. */
  color: string;

  /** Optional admin-uploaded photo shown inside the category circle.
   *  On-device data URL for now; storage URL later. When absent the
   *  chosen filled icon is shown instead. */
  photoDataUrl?: string;
}

export interface MenuItem {
  id: string;
  shopId: string;
  name: string;
  price: number; // MMK
  category: string;
  description: string;
  photoDataUrl?: string; // on-device photo (M1); Supabase Storage URL later
  isAvailable: boolean;
  options?: string[]; // e.g. spice levels / sizes (customer picks one)
  /** Extra MMK added to price when that option is chosen (Section 1).
   *  Missing entry = +0. Keys must be names in `options`. */
  optionPrices?: Record<string, number>;
  /** Owner-flagged best seller: badged + listed first in its category. */
  isPopular?: boolean;
  isDemo?: boolean;
}

export interface CartLine {
  itemId: string;
  option?: string;
  qty: number;
  /** Section 4: per-item note for the shop (e.g. အစပ်လျှော့). Lines with
   *  different notes stay separate so the kitchen sees each one. */
  note?: string;
}

export interface Cart {
  shopId: string | null;
  lines: CartLine[];
}

export type OrderStatus =
  | "pending"         // placed, waiting for shop to accept
  | "accepted"        // shop accepted
  | "preparing"       // shop is preparing
  | "ready"           // ready for pickup, no rider assigned yet
  | "assigned"        // ready + rider assigned, heading to / waiting at shop
  | "picked_up"       // rider picked up, on the way to customer
  | "delivered"       // handed to customer
  | "delivery_failed" // rider could not deliver; needs admin attention
  | "rejected"        // shop rejected
  | "cancelled";      // customer/admin cancelled, or auto-cancelled on timeout

/** Own-staff rider managed by admin (Milestone 3). */
export interface Rider {
  id: string;
  name: string;
  phone: string;
  vehicleNote: string; // e.g. ဆိုင်ကယ် — optional free text
  isActive: boolean;
  /** Section 3: rider's own online/offline switch. Admin can only assign
   *  when isActive AND online. Undefined (old data) = online. */
  isOnline?: boolean;
  isDemo?: boolean;
}

export type PaymentMethod = "cod" | "kbzpay" | "wave";

export interface OrderItem {
  itemId: string;
  name: string;       // snapshot at order time
  option?: string;
  unitPrice: number;  // MMK snapshot
  qty: number;
  note?: string; // per-item note snapshot (Section 4)
}

export interface OrderStatusEvent {
  // "unassigned" is a history-only event (rider removed before pickup);
  // every other value is an OrderStatus the order entered (or, for an
  // early assignment while preparing, will enter once ready).
  status: OrderStatus | "unassigned";
  at: number; // epoch ms
  reason?: string;
}

export interface Order {
  id: string;
  code: string;
  shopId: string;
  shopName: string; // snapshot
  /** Server-provided shop contact/location snapshots for assigned riders. */
  shopPhone?: string;
  shopAddress?: string;
  shopLandmark?: string;
  customerName: string;
  phone: string;
  wardId: string;
  wardName: string; // snapshot
  address: string;
  landmark: string;
  note: string;
  paymentMethod: PaymentMethod;
  items: OrderItem[];
  subtotal: number;
  deliveryFee: number;
  total: number; // amount due (manual payment confirmation, no gateway)
  etaMinutes: number;
  placedAt: number;
  etaDeadline: number;    // placedAt + etaMinutes — the time promise
  acceptDeadline: number; // shop must accept before this or auto-cancel
  status: OrderStatus;
  history: OrderStatusEvent[];
  endReason?: string; // reject / cancel reason shown to customer
  isDemo?: boolean;
  /* --- Milestone 3: rider delivery (all optional for M1/M2 data) --- */
  riderId?: string;
  riderName?: string;  // snapshot at assignment time
  riderPhone?: string; // snapshot at assignment time
  assignedAt?: number;
  readyAt?: number;
  pickedUpAt?: number;
  deliveredAt?: number;
  /** Extra prep minutes the owner added when accepting (+5/+10/+15);
   *  etaDeadline/etaMinutes already include it (Section 1). */
  prepExtraMinutes?: number;
  /** Cash actually collected on delivery (COD only; 0 for KBZPay/Wave). */
  codCollected?: number;
  codNote?: string; // required when codCollected differs from total
  deliveryFailReason?: string;
  failedAt?: number;
  /* --- Section 3 (rider): pickup checklist + contact log --- */
  /** Keys of order items the rider ticked off at pickup (persisted). */
  pickedItemKeys?: string[];
  /** Rider contact notes with timestamps (e.g. customer unreachable). */
  riderNotes?: { at: number; text: string }[];
}

export interface AppSettings {
  /** Minutes a shop has to accept before the order auto-cancels. */
  acceptTimeoutMinutes: number;
  /**
   * Shop commission percent for settlement. null = not set yet (the
   * commission / delivery-fee ownership model is not decided); the
   * settlement report then shows no commission instead of inventing one.
   * An explicit 0 is a real setting and is shown as 0%.
   */
  commissionPercent: number | null;
}

/** Section 4: a customer-saved delivery address. */
export interface SavedAddress {
  id: string;
  label: string; // e.g. အိမ် / အလုပ်
  wardId: string;
  address: string;
  landmark: string;
  isDefault: boolean;
}

/** Section 4: on-device customer profile (favourites + addresses).
 *  In connected mode this becomes the account profile + address book. */
export interface CustomerProfile {
  name: string;
  phone: string;
  addresses: SavedAddress[];
  favouriteShopIds: string[];
}

export interface AppState {
  /** Store schema version for migration-safe upgrades (M3 = 3). */
  schemaVersion: number;
  cityName: string;
  wards: Ward[];
  shops: Shop[];
  items: MenuItem[];
  cart: Cart;
  selectedWardId: string;
  orders: Order[];
  riders: Rider[];
  /** On-device rider role preview selection (no real auth yet). */
  currentRiderId: string | null;
  /** On-device shop-owner identity (demo owner until accounts connect). */
  currentOwnerId?: string;
  currentOwnerName?: string;
  settings: AppSettings;
  /** Section 2: settlement paid marks, key = `YYYY-MM-DD|shop|<id>` or
   *  `YYYY-MM-DD|rider|<id>` → when admin marked it settled/paid. */
  settlementMarks?: Record<string, { paidAt: number }>;
  /** Section 4: customer profile / saved addresses / favourites. */
  customer?: CustomerProfile;
  /** Admin-managed shop categories (add/edit/delete in Admin). */
  shopCategories?: ShopCategory[];
}
