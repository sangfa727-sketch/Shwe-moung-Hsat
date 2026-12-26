// Public customer catalogue read API (Slice 2).
// GET only, no auth: wards, approved shops, and a visible shop's menu.
// Only approved, non-suspended shops are ever exposed; pending/rejected/
// suspended shops and archived menu items never leave the database.
// All values are bound parameters; limits are bounded before querying.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const CATALOGUE_MAX_LIMIT = 100;
export const CATALOGUE_DEFAULT_LIMIT = 50;
export const CATALOGUE_MAX_OFFSET = 10_000;

export function parsePagination(searchParams) {
  const rawLimit = searchParams.get("limit");
  const rawOffset = searchParams.get("offset");
  const limit = rawLimit === null ? CATALOGUE_DEFAULT_LIMIT : Number(rawLimit);
  const offset = rawOffset === null ? 0 : Number(rawOffset);
  if (!Number.isInteger(limit) || limit < 1 || limit > CATALOGUE_MAX_LIMIT) return null;
  if (!Number.isInteger(offset) || offset < 0 || offset > CATALOGUE_MAX_OFFSET) return null;
  return { limit, offset };
}

function money(value) {
  // pg returns bigint as string; MMK amounts fit safely in a JS number.
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : value;
}

function mapWard(row) {
  return {
    id: row.id,
    name: row.name,
    deliveryFeeMmk: money(row.delivery_fee_mmk),
    deliveryMinutes: row.delivery_minutes,
    sortOrder: row.sort_order,
  };
}

function mapShop(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    phone: row.phone,
    address: row.address,
    landmark: row.landmark,
    coverImageUrl: row.cover_image_url,
    wardId: row.ward_id,
    wardName: row.ward_name,
    categoryId: row.category_id,
    categoryName: row.category_name,
    prepMinutes: row.prep_minutes,
    minOrderMmk: money(row.min_order_mmk),
    isOpen: row.is_open,
    openTime: row.open_time,
    closeTime: row.close_time,
    closedDays: row.closed_days,
  };
}

function mapMenuItem(row) {
  return {
    id: row.id,
    shopId: row.shop_id,
    name: row.name,
    description: row.description,
    priceMmk: money(row.price_mmk),
    categoryName: row.category_name,
    photoUrl: row.photo_url,
    isAvailable: row.is_available,
    isPopular: row.is_popular,
    options: row.options,
    optionPrices: row.option_prices,
  };
}

const SHOP_COLUMNS = `s.id, s.name, s.description, s.phone, s.address, s.landmark,
  s.cover_image_url, s.ward_id, w.name AS ward_name, s.category_id,
  c.name AS category_name, s.prep_minutes, s.min_order_mmk, s.is_open,
  s.open_time, s.close_time, s.closed_days`;
const SHOP_JOINS = `FROM public.shops s
  JOIN public.wards w ON w.id = s.ward_id AND w.is_active = true
  LEFT JOIN public.shop_categories c ON c.id = s.category_id AND c.is_visible = true`;
const SHOP_VISIBLE = `s.approval_status = 'approved' AND s.is_suspended = false AND (s.category_id IS NULL OR c.id IS NOT NULL)`;

const badRequest = (error) => ({ status: 400, body: { error } });
const notFound = () => ({ status: 404, body: { error: "Not found" } });

// Returns { status, body } for catalogue routes, or null when the path is
// not a catalogue route (caller continues routing / 404s).
export async function handleCatalogue({ pool, url }) {
  const path = url.pathname;
  const shopMatch = /^\/v1\/catalogue\/shops\/([^/]+)$/.exec(path);
  const menuMatch = /^\/v1\/catalogue\/shops\/([^/]+)\/menu$/.exec(path);
  const isWards = path === "/v1/catalogue/wards";
  const isShops = path === "/v1/catalogue/shops";
  if (!isWards && !isShops && !shopMatch && !menuMatch) return null;

  const page = parsePagination(url.searchParams);
  if (!page) return badRequest("Invalid pagination");

  try {
    if (isWards) {
      const result = await pool.query(
        `SELECT id, name, delivery_fee_mmk, delivery_minutes, sort_order
         FROM public.wards
         WHERE is_active = true
         ORDER BY sort_order, name
         LIMIT $1 OFFSET $2`,
        [page.limit, page.offset],
      );
      return { status: 200, body: { wards: result.rows.map(mapWard), limit: page.limit, offset: page.offset } };
    }

    if (isShops) {
      const wardId = url.searchParams.get("ward_id");
      const categoryId = url.searchParams.get("category_id");
      const q = (url.searchParams.get("q") || "").trim();
      if (wardId !== null && !UUID_RE.test(wardId)) return badRequest("Invalid ward_id");
      if (categoryId !== null && !UUID_RE.test(categoryId)) return badRequest("Invalid category_id");
      if (q.length > 80) return badRequest("Invalid search query");
      const result = await pool.query(
        `SELECT ${SHOP_COLUMNS}
         ${SHOP_JOINS}
         WHERE ${SHOP_VISIBLE}
           AND ($1::uuid IS NULL OR s.ward_id = $1::uuid)
           AND ($2::uuid IS NULL OR s.category_id = $2::uuid)
           AND ($3 = '' OR s.name ILIKE '%' || $3 || '%')
         ORDER BY s.is_open DESC, s.name
         LIMIT $4 OFFSET $5`,
        [wardId, categoryId, q, page.limit, page.offset],
      );
      return { status: 200, body: { shops: result.rows.map(mapShop), limit: page.limit, offset: page.offset } };
    }

    const shopId = decodeURIComponent((shopMatch || menuMatch)[1]);
    if (!UUID_RE.test(shopId)) return badRequest("Invalid shop id");

    if (shopMatch) {
      const result = await pool.query(
        `SELECT ${SHOP_COLUMNS}
         ${SHOP_JOINS}
         WHERE ${SHOP_VISIBLE} AND s.id = $1::uuid`,
        [shopId],
      );
      if (!result.rows.length) return notFound();
      const categories = await pool.query(
        `SELECT name, sort_order FROM public.shop_menu_categories
         WHERE shop_id = $1::uuid ORDER BY sort_order, name`,
        [shopId],
      );
      return {
        status: 200,
        body: {
          shop: mapShop(result.rows[0]),
          menuCategories: categories.rows.map((r) => ({ name: r.name, sortOrder: r.sort_order })),
        },
      };
    }

    // Menu: visibility is enforced in the same query, so a pending/suspended
    // shop's menu is indistinguishable from a missing shop (404).
    const result = await pool.query(
      `SELECT m.id, m.shop_id, m.name, m.description, m.price_mmk,
              m.category_name, m.photo_url, m.is_available, m.is_popular,
              m.options, m.option_prices
       FROM public.menu_items m
       JOIN public.shops s ON s.id = m.shop_id
       JOIN public.wards w ON w.id = s.ward_id AND w.is_active = true
       LEFT JOIN public.shop_categories c ON c.id = s.category_id AND c.is_visible = true
       WHERE ${SHOP_VISIBLE} AND m.shop_id = $1::uuid AND m.is_archived = false
       ORDER BY m.is_popular DESC, m.category_name, m.name
       LIMIT $2 OFFSET $3`,
      [shopId, page.limit, page.offset],
    );
    if (!result.rows.length) {
      // Empty menu vs invisible shop: check visibility before answering.
      const visible = await pool.query(
        `SELECT 1 FROM public.shops s
         JOIN public.wards w ON w.id = s.ward_id AND w.is_active = true
         LEFT JOIN public.shop_categories c ON c.id = s.category_id AND c.is_visible = true
         WHERE ${SHOP_VISIBLE} AND s.id = $1::uuid`,
        [shopId],
      );
      if (!visible.rows.length) return notFound();
    }
    return { status: 200, body: { menuItems: result.rows.map(mapMenuItem), limit: page.limit, offset: page.offset } };
  } catch {
    return { status: 500, body: { error: "Internal server error" } };
  }
}
