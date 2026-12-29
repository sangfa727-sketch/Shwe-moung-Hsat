// Shop Owner management read API.
// This first slice is deliberately read-only: it exposes only records owned
// by the verified JWT subject and never accepts an owner id from the client.
import { inAuthenticatedTransaction } from "./authenticated-context.mjs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_OFFSET = 10000;
const err = (status, error) => ({ status, body: { error } });

function page(url) {
  const limit = url.searchParams.has("limit") ? Number(url.searchParams.get("limit")) : DEFAULT_LIMIT;
  const offset = url.searchParams.has("offset") ? Number(url.searchParams.get("offset")) : 0;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT
    || !Number.isInteger(offset) || offset < 0 || offset > MAX_OFFSET) return null;
  return { limit, offset };
}

function money(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : value;
}

function mapShop(r) {
  return {
    id: r.id, name: r.name, description: r.description, phone: r.phone,
    address: r.address, landmark: r.landmark, coverImageUrl: r.cover_image_url,
    wardId: r.ward_id, wardName: r.ward_name ?? "", categoryId: r.category_id,
    category: r.category_name ?? "အခြား", prepMinutes: r.prep_minutes,
    minOrderMmk: money(r.min_order_mmk), isOpen: r.is_open,
    openTime: r.open_time, closeTime: r.close_time, closedDays: r.closed_days,
    isSuspended: r.is_suspended, suspendReason: r.suspend_reason,
    approvalStatus: r.approval_status, rejectionReason: r.rejection_reason,
    appliedAt: r.applied_at, reviewedAt: r.reviewed_at,
  };
}

function mapMenuItem(r) {
  return {
    id: r.id, shopId: r.shop_id, name: r.name, description: r.description,
    price: money(r.price_mmk), category: r.category_name, photoUrl: r.photo_url,
    isAvailable: r.is_available, isPopular: r.is_popular,
    options: r.options, optionPrices: r.option_prices,
  };
}

const SHOP_SELECT = `s.id, s.owner_user_id, s.ward_id, s.category_id, s.name, s.description,
  s.phone, s.address, s.landmark, s.cover_image_url, s.prep_minutes, s.min_order_mmk,
  s.is_open, s.open_time, s.close_time, s.closed_days, s.is_suspended, s.suspend_reason,
  s.approval_status, s.rejection_reason, s.applied_at, s.reviewed_at,
  c.name AS category_name, w.name AS ward_name`;
const SHOP_JOINS = `FROM public.shops s
  LEFT JOIN public.shop_categories c ON c.id = s.category_id
  LEFT JOIN public.wards w ON w.id = s.ward_id`;

export async function handleShopManagement({ pool, user, method, url }) {
  const match = url.pathname.match(/^\/v1\/shop\/management\/shops(?:\/([^/]+))?$/);
  if (!match) return null;
  if (!user) return err(401, "Unauthorized");
  if (method !== "GET") return err(405, "Method not allowed");
  const pagination = page(url);
  if (!pagination) return err(400, "Invalid pagination");
  const shopId = match[1] ?? null;
  if (shopId && !UUID_RE.test(shopId)) return err(400, "Invalid shop id");

  try {
    return await inAuthenticatedTransaction(pool, user, async (client) => {
      const role = await client.query(
        "SELECT role FROM public.user_roles WHERE user_id = $1::uuid AND role = 'shop_owner'",
        [user.id],
      );
      if (!role.rowCount) return err(403, "Shop owner account required");

      if (!shopId) {
        const result = await client.query(
          `SELECT ${SHOP_SELECT} ${SHOP_JOINS}
           WHERE s.owner_user_id = $1::uuid
           ORDER BY s.created_at DESC, s.id
           LIMIT $2 OFFSET $3`,
          [user.id, pagination.limit, pagination.offset],
        );
        return { status: 200, body: { shops: result.rows.map(mapShop), ...pagination } };
      }

      const result = await client.query(
        `SELECT ${SHOP_SELECT} ${SHOP_JOINS}
         WHERE s.owner_user_id = $1::uuid AND s.id = $2::uuid`,
        [user.id, shopId],
      );
      if (!result.rowCount) return err(404, "Shop not found");

      const [categories, items] = await Promise.all([
        client.query(
          `SELECT name, sort_order FROM public.shop_menu_categories
           WHERE shop_id = $1::uuid ORDER BY sort_order, name`,
          [shopId],
        ),
        client.query(
          `SELECT id, shop_id, name, description, price_mmk, category_name,
                  photo_url, is_available, is_popular, options, option_prices,
                  is_archived
           FROM public.menu_items
           WHERE shop_id = $1::uuid AND is_archived = false
           ORDER BY is_popular DESC, category_name, name
           LIMIT $2 OFFSET $3`,
          [shopId, pagination.limit, pagination.offset],
        ),
      ]);
      return {
        status: 200,
        body: {
          shop: mapShop(result.rows[0]),
          menuCategories: categories.rows.map((r) => ({ name: r.name, sortOrder: r.sort_order })),
          menuItems: items.rows.map(mapMenuItem),
          ...pagination,
        },
      };
    });
  } catch {
    return err(500, "Internal server error");
  }
}
