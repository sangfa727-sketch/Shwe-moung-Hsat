// Authenticated customer account API (Slice 3): saved addresses + favourite
// shops. Profile itself stays on GET/PATCH /v1/me in index.mjs.
// Identity comes only from the verified JWT user; every query is scoped by
// user_id = $1, so one customer can never read or mutate another's rows.
// Generic shop/item naming: no food-only assumptions (marketplace later).
import { inAuthenticatedTransaction } from "./authenticated-context.mjs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const MAX_ADDRESSES_PER_CUSTOMER = 20;

const ADDRESS_COLUMNS = "id, label, ward_id, address, landmark, is_default, created_at, updated_at";

function mapAddress(row) {
  return {
    id: row.id,
    label: row.label,
    wardId: row.ward_id,
    address: row.address,
    landmark: row.landmark,
    isDefault: row.is_default,
  };
}

function parseAddressBody(body, { partial = false } = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const out = {};
  const text = (value, max) => (typeof value === "string" && value.trim().length <= max ? value.trim() : null);
  if (!partial || "label" in body) {
    const label = body.label === undefined ? "လိပ်စာ" : text(body.label, 60);
    if (!label) return null;
    out.label = label;
  }
  if (!partial || "wardId" in body) {
    if (typeof body.wardId !== "string" || !UUID_RE.test(body.wardId)) return null;
    out.wardId = body.wardId;
  }
  if (!partial || "address" in body) {
    const address = text(body.address, 500);
    if (!address) return null;
    out.address = address;
  }
  if (!partial || "landmark" in body) {
    const landmark = body.landmark === undefined ? "" : text(body.landmark, 200);
    if (landmark === null) return null;
    out.landmark = landmark;
  }
  if ("isDefault" in body) {
    if (typeof body.isDefault !== "boolean") return null;
    out.isDefault = body.isDefault;
  } else if (!partial) {
    out.isDefault = false;
  }
  if (partial && Object.keys(out).length === 0) return null;
  return out;
}

async function clearOtherDefaults(client, userId, exceptId = null) {
  await client.query(
    `UPDATE public.customer_addresses SET is_default = false, updated_at = now()
     WHERE user_id = $1::uuid AND is_default = true AND ($2::uuid IS NULL OR id <> $2::uuid)`,
    [userId, exceptId],
  );
}

/**
 * Returns { status, body } for /v1/me/addresses* and /v1/me/favourites*,
 * or null when the route is not a customer-account route.
 * `user` must be the verified JWT result (or null); body is parsed JSON.
 */
export async function handleCustomerAccount({ pool, user, method, url, body }) {
  const path = url.pathname;
  const addressMatch = path.match(/^\/v1\/me\/addresses(?:\/([^/]+))?$/);
  const favouriteMatch = path.match(/^\/v1\/me\/favourites(?:\/([^/]+))?$/);
  if (!addressMatch && !favouriteMatch) return null;
  if (!user) return { status: 401, body: { error: "Unauthorized" } };

  try {
    if (addressMatch) {
      const addressId = addressMatch[1];
      if (addressId !== undefined && !UUID_RE.test(addressId)) {
        return { status: 400, body: { error: "Invalid address id" } };
      }
      if (method === "GET" && !addressId) {
        const rows = await inAuthenticatedTransaction(pool, user, async (client) => {
          const result = await client.query(
            `SELECT ${ADDRESS_COLUMNS} FROM public.customer_addresses
             WHERE user_id = $1::uuid ORDER BY is_default DESC, created_at ASC LIMIT $2`,
            [user.id, MAX_ADDRESSES_PER_CUSTOMER],
          );
          return result.rows;
        });
        return { status: 200, body: { addresses: rows.map(mapAddress) } };
      }
      if (method === "POST" && !addressId) {
        const input = parseAddressBody(body);
        if (!input) return { status: 400, body: { error: "Invalid address details" } };
        const created = await inAuthenticatedTransaction(pool, user, async (client) => {
          const count = await client.query(
            "SELECT count(*)::int AS n FROM public.customer_addresses WHERE user_id = $1::uuid",
            [user.id],
          );
          if (count.rows[0].n >= MAX_ADDRESSES_PER_CUSTOMER) return "limit";
          const ward = await client.query(
            "SELECT id FROM public.wards WHERE id = $1::uuid AND is_active = true",
            [input.wardId],
          );
          if (!ward.rowCount) return "ward";
          if (input.isDefault) await clearOtherDefaults(client, user.id);
          const result = await client.query(
            `INSERT INTO public.customer_addresses (user_id, label, ward_id, address, landmark, is_default)
             VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6)
             RETURNING ${ADDRESS_COLUMNS}`,
            [user.id, input.label, input.wardId, input.address, input.landmark, input.isDefault],
          );
          return result.rows[0];
        });
        if (created === "limit") return { status: 400, body: { error: "Too many saved addresses" } };
        if (created === "ward") return { status: 400, body: { error: "Invalid ward" } };
        return { status: 201, body: { address: mapAddress(created) } };
      }
      if (method === "PATCH" && addressId) {
        const input = parseAddressBody(body, { partial: true });
        if (!input) return { status: 400, body: { error: "Invalid address details" } };
        const updated = await inAuthenticatedTransaction(pool, user, async (client) => {
          if (input.wardId) {
            const ward = await client.query(
              "SELECT id FROM public.wards WHERE id = $1::uuid AND is_active = true",
              [input.wardId],
            );
            if (!ward.rowCount) return "ward";
          }
          if (input.isDefault) await clearOtherDefaults(client, user.id, addressId);
          const result = await client.query(
            `UPDATE public.customer_addresses SET
               label = COALESCE($3, label),
               ward_id = COALESCE($4::uuid, ward_id),
               address = COALESCE($5, address),
               landmark = COALESCE($6, landmark),
               is_default = COALESCE($7, is_default),
               updated_at = now()
             WHERE user_id = $1::uuid AND id = $2::uuid
             RETURNING ${ADDRESS_COLUMNS}`,
            [user.id, addressId, input.label ?? null, input.wardId ?? null,
             input.address ?? null, input.landmark ?? null, input.isDefault ?? null],
          );
          return result.rows[0] ?? null;
        });
        if (updated === "ward") return { status: 400, body: { error: "Invalid ward" } };
        if (!updated) return { status: 404, body: { error: "Address not found" } };
        return { status: 200, body: { address: mapAddress(updated) } };
      }
      if (method === "DELETE" && addressId) {
        const deleted = await inAuthenticatedTransaction(pool, user, async (client) => {
          const result = await client.query(
            "DELETE FROM public.customer_addresses WHERE user_id = $1::uuid AND id = $2::uuid RETURNING id",
            [user.id, addressId],
          );
          return result.rowCount > 0;
        });
        if (!deleted) return { status: 404, body: { error: "Address not found" } };
        return { status: 200, body: { deleted: true } };
      }
      return { status: 405, body: { error: "Method not allowed" } };
    }

    // Favourites
    const shopId = favouriteMatch[1];
    if (shopId !== undefined && !UUID_RE.test(shopId)) {
      return { status: 400, body: { error: "Invalid shop id" } };
    }
    if (method === "GET" && !shopId) {
      const rows = await inAuthenticatedTransaction(pool, user, async (client) => {
        const result = await client.query(
          `SELECT f.shop_id, f.created_at FROM public.customer_favourite_shops f
           JOIN public.shops s ON s.id = f.shop_id
           WHERE f.user_id = $1::uuid AND s.approval_status = 'approved' AND s.is_suspended = false
           ORDER BY f.created_at DESC LIMIT 200`,
          [user.id],
        );
        return result.rows;
      });
      return { status: 200, body: { favouriteShopIds: rows.map((row) => row.shop_id) } };
    }
    if (method === "POST" && !shopId) {
      const target = body?.shopId;
      if (typeof target !== "string" || !UUID_RE.test(target)) {
        return { status: 400, body: { error: "Invalid shop id" } };
      }
      const added = await inAuthenticatedTransaction(pool, user, async (client) => {
        const result = await client.query(
          `INSERT INTO public.customer_favourite_shops (user_id, shop_id)
           SELECT $1::uuid, s.id FROM public.shops s
           WHERE s.id = $2::uuid AND s.approval_status = 'approved' AND s.is_suspended = false
           ON CONFLICT (user_id, shop_id) DO NOTHING
           RETURNING shop_id`,
          [user.id, target],
        );
        if (result.rowCount) return true;
        const existing = await client.query(
          "SELECT shop_id FROM public.customer_favourite_shops WHERE user_id = $1::uuid AND shop_id = $2::uuid",
          [user.id, target],
        );
        return existing.rowCount > 0;
      });
      if (!added) return { status: 404, body: { error: "Shop not found" } };
      return { status: 201, body: { favouriteShopId: target } };
    }
    if (method === "DELETE" && shopId) {
      const deleted = await inAuthenticatedTransaction(pool, user, async (client) => {
        const result = await client.query(
          "DELETE FROM public.customer_favourite_shops WHERE user_id = $1::uuid AND shop_id = $2::uuid RETURNING shop_id",
          [user.id, shopId],
        );
        return result.rowCount > 0;
      });
      if (!deleted) return { status: 404, body: { error: "Favourite not found" } };
      return { status: 200, body: { deleted: true } };
    }
    return { status: 405, body: { error: "Method not allowed" } };
  } catch {
    return { status: 500, body: { error: "Internal server error" } };
  }
}
