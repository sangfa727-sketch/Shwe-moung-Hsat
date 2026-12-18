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

export interface AppState {
  cityName: string;
  wards: Ward[];
  shops: Shop[];
  items: MenuItem[];
  cart: Cart;
  selectedWardId: string;
}
