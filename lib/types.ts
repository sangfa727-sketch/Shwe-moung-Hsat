export interface Ward {
  id: string;
  name: string;
  deliveryFee: number; // MMK
  deliveryMinutes: number;
  isDemo?: boolean;
}

export interface Shop {
  id: string;
  name: string;
  wardId: string;
  category: string;
  description: string;
  prepMinutes: number;
  isOpen: boolean;
  isDemo?: boolean;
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
  options?: string[]; // e.g. spice levels
  isDemo?: boolean;
}

export interface CartLine {
  itemId: string;
  option?: string;
  qty: number;
}

export interface Cart {
  shopId: string | null;
  lines: CartLine[];
}

export type OrderStatus =
  | "pending"     // placed, waiting for shop to accept
  | "accepted"    // shop accepted
  | "preparing"   // shop is preparing
  | "ready"       // ready for pickup (rider delivery is Milestone 3)
  | "rejected"    // shop rejected
  | "cancelled";  // customer cancelled, or auto-cancelled on accept timeout

export type PaymentMethod = "cod" | "kbzpay" | "wave";

export interface OrderItem {
  itemId: string;
  name: string;       // snapshot at order time
  option?: string;
  unitPrice: number;  // MMK snapshot
  qty: number;
}

export interface OrderStatusEvent {
  status: OrderStatus;
  at: number; // epoch ms
  reason?: string;
}

export interface Order {
  id: string;
  code: string;
  shopId: string;
  shopName: string; // snapshot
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
}

export interface AppSettings {
  /** Minutes a shop has to accept before the order auto-cancels. */
  acceptTimeoutMinutes: number;
}

export interface AppState {
  cityName: string;
  wards: Ward[];
  shops: Shop[];
  items: MenuItem[];
  cart: Cart;
  selectedWardId: string;
  orders: Order[];
  settings: AppSettings;
}
