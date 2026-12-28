// Admin API (Slice 6): shop approval queue, ward/category CRUD (generic
// marketplace categories, hide/show via is_visible), daily settlement.
// Admin role only, from verified JWT + user_roles. Commission is reported
// only when app_settings.commission_percent is set (never invented);
// delivery fees always stay separate from item subtotals.
import { inAuthenticatedTransaction } from "./authenticated-context.mjs";
import { uploadCategoryImage } from "./category-image-storage.mjs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const err = (status, error) => ({ status, body: { error } });
const money = (v) => { const n = Number(v); return Number.isSafeInteger(n) ? n : v; };
const str = (v, max) => (typeof v === "string" && v.trim() && v.trim().length <= max ? v.trim() : null);
const optStr = (v, max) => (v === undefined || v === null || v === "" ? null : str(v, max));
const intIn = (v, lo, hi) => (Number.isSafeInteger(v) && v >= lo && v <= hi ? v : null);

// Accept only keys exposed by the Admin visual pickers. Existing database rows
// with legacy keys remain readable; this validates only new API input.
const CATEGORY_ICONS = new Set([
  "plate", "rice", "noodle", "grill", "tea", "dessert", "drink", "bowl",
  "coffee", "pizza", "burger", "sushi", "salad", "bakery", "fruit", "seafood",
  "chicken", "soup", "curry", "sandwich", "icecream", "hotpot", "egg", "juice",
]);
const CATEGORY_COLORS = new Set([
  "turmeric", "cream", "mint", "peach", "leaf", "rose", "sky", "sand",
]);

const SHOP_COLS = `id, owner_user_id, ward_id, category_id, name, description,
  phone, address, landmark, prep_minutes, min_order_mmk, is_open,
  is_suspended, suspend_reason, approval_status, rejection_reason,
  applied_at, reviewed_at`;
const mapShop = (r) => ({
  id: r.id, ownerUserId: r.owner_user_id, wardId: r.ward_id, categoryId: r.category_id,
  name: r.name, description: r.description, phone: r.phone, address: r.address,
  landmark: r.landmark, prepMinutes: r.prep_minutes, minOrderMmk: money(r.min_order_mmk),
  isOpen: r.is_open, isSuspended: r.is_suspended, suspendReason: r.suspend_reason,
  approvalStatus: r.approval_status, rejectionReason: r.rejection_reason,
  appliedAt: r.applied_at, reviewedAt: r.reviewed_at,
});
const mapWard = (r) => ({
  id: r.id, name: r.name, deliveryFeeMmk: money(r.delivery_fee_mmk),
  deliveryMinutes: r.delivery_minutes, sortOrder: r.sort_order, isActive: r.is_active,
});
const mapCategory = (r) => ({
  id: r.id, name: r.name, icon: r.icon, color: r.color, photoUrl: r.photo_url,
  sortOrder: r.sort_order, isActive: r.is_active, isVisible: r.is_visible,
});
const ADMIN_ORDER_COLS = `o.id, o.code, o.shop_id, o.shop_name_snapshot,
  o.customer_name, o.customer_phone, o.ward_id, o.ward_name_snapshot,
  o.delivery_address, o.landmark, o.customer_note, o.payment_method,
  o.subtotal_mmk, o.delivery_fee_mmk, o.total_mmk, o.eta_minutes,
  o.placed_at, o.eta_deadline, o.accept_deadline, o.status, o.end_reason,
  o.prep_extra_minutes, o.ready_at, o.rider_id, o.rider_name_snapshot,
  o.rider_phone_snapshot, o.assigned_at, o.picked_up_at, o.delivered_at,
  o.cod_collected_mmk, o.cod_note, o.delivery_fail_reason, o.failed_at,
  s.phone AS shop_phone, s.address AS shop_address, s.landmark AS shop_landmark`;
const mapAdminOrder = (r) => ({
  id: r.id, code: r.code, shopId: r.shop_id, shopName: r.shop_name_snapshot,
  shopPhone: r.shop_phone, shopAddress: r.shop_address, shopLandmark: r.shop_landmark,
  customerName: r.customer_name, customerPhone: r.customer_phone,
  wardId: r.ward_id, wardName: r.ward_name_snapshot,
  deliveryAddress: r.delivery_address, landmark: r.landmark, customerNote: r.customer_note,
  paymentMethod: r.payment_method, subtotalMmk: money(r.subtotal_mmk),
  deliveryFeeMmk: money(r.delivery_fee_mmk), totalMmk: money(r.total_mmk),
  etaMinutes: r.eta_minutes, placedAt: r.placed_at, etaDeadline: r.eta_deadline,
  acceptDeadline: r.accept_deadline, status: r.status, endReason: r.end_reason,
  prepExtraMinutes: r.prep_extra_minutes, readyAt: r.ready_at,
  riderId: r.rider_id, riderName: r.rider_name_snapshot, riderPhone: r.rider_phone_snapshot,
  assignedAt: r.assigned_at, pickedUpAt: r.picked_up_at, deliveredAt: r.delivered_at,
  codCollectedMmk: money(r.cod_collected_mmk), codNote: r.cod_note,
  deliveryFailReason: r.delivery_fail_reason, failedAt: r.failed_at,
});

function wardInput(body, partial = false) {
  const out = {};
  if (!partial || body?.name !== undefined) { out.name = str(body?.name, 80); if (!out.name) return null; }
  if (!partial || body?.deliveryFeeMmk !== undefined) { out.fee = intIn(body?.deliveryFeeMmk, 0, 10000000); if (out.fee === null) return null; }
  if (!partial || body?.deliveryMinutes !== undefined) { out.minutes = intIn(body?.deliveryMinutes, 0, 600); if (out.minutes === null) return null; }
  if (body?.sortOrder !== undefined) { out.sort = intIn(body.sortOrder, -1000, 1000); if (out.sort === null) return null; }
  if (body?.isActive !== undefined) { if (typeof body.isActive !== "boolean") return null; out.active = body.isActive; }
  return out;
}
function categoryInput(body, partial = false) {
  const out = {};
  if (!partial || body?.name !== undefined) { out.name = str(body?.name, 80); if (!out.name) return null; }
  for (const [key, col, max] of [["icon", "icon", 40], ["color", "color", 40], ["photoUrl", "photo_url", 500]]) {
    if (body?.[key] !== undefined) {
      out[col] = optStr(body[key], max);
      if (body[key] && !out[col]) return null;
      if (out[col] && key === "icon" && !CATEGORY_ICONS.has(out[col])) return null;
      if (out[col] && key === "color" && !CATEGORY_COLORS.has(out[col])) return null;
      if (out[col] && key === "photoUrl") {
        const endpoint = process.env.AWS_ENDPOINT_URL_S3;
        try {
          const photo = new URL(out[col]);
          const base = new URL(endpoint);
          if (photo.origin !== base.origin || photo.search || photo.hash
            || !/^\/smh-category-images\/categories\/[0-9a-f-]{36}\.(?:jpg|png|webp)$/i.test(photo.pathname)) return null;
        } catch { return null; }
      }
    }
  }
  if (body?.sortOrder !== undefined) { out.sort = intIn(body.sortOrder, -1000, 1000); if (out.sort === null) return null; }
  if (body?.isActive !== undefined) { if (typeof body.isActive !== "boolean") return null; out.active = body.isActive; }
  if (body?.isVisible !== undefined) { if (typeof body.isVisible !== "boolean") return null; out.visible = body.isVisible; }
  return out;
}

export async function handleAdmin({ pool, user, method, url, body, imageBytes, imageContentType, uploadImage = uploadCategoryImage }) {
  const path = url.pathname;
  const shopAction = path.match(/^\/v1\/admin\/shops\/([^/]+)\/(approve|reject|suspend|reactivate)$/);
  const wardItem = path.match(/^\/v1\/admin\/wards\/([^/]+)$/);
  const catItem = path.match(/^\/v1\/admin\/categories\/([^/]+)$/);
  const isOrders = path === "/v1/admin/orders";
  const isShops = path === "/v1/admin/shops";
  const isWards = path === "/v1/admin/wards";
  const isCats = path === "/v1/admin/categories";
  const isCategoryImageUpload = path === "/v1/admin/categories/images" && method === "PUT";
  const isSettlement = path === "/v1/admin/settlement";
  const isMarks = path === "/v1/admin/settlement/marks";
  if (!shopAction && !wardItem && !catItem && !isOrders && !isShops && !isWards && !isCats && !isCategoryImageUpload && !isSettlement && !isMarks) return null;
  if (!user) return err(401, "Unauthorized");

  // Keep remote Object Storage I/O outside a PostgreSQL transaction. The
  // short transaction below verifies the Admin role and releases its pooled
  // connection before the potentially slow S3-compatible upload begins.
  if (isCategoryImageUpload) {
    if (!imageBytes || !imageContentType) return err(400, "Invalid image upload");
    try {
      const isAdmin = await inAuthenticatedTransaction(pool, user, async (client) => {
        const role = await client.query(
          "SELECT role FROM public.user_roles WHERE user_id = $1::uuid AND role = 'admin' FOR SHARE", [user.id]);
        return Boolean(role.rowCount);
      });
      if (!isAdmin) return err(403, "Admin account required");
      const uploaded = await uploadImage({ contentType: imageContentType, bytes: imageBytes });
      return { status: 201, body: { photoUrl: uploaded.photoUrl, objectKey: uploaded.objectKey, sizeBytes: uploaded.sizeBytes } };
    } catch (error) {
      return err(error?.message === "Invalid category image" ? 400 : 503, error?.message === "Invalid category image" ? "Unsupported or invalid image" : "Image storage unavailable");
    }
  }

  try {
    return await inAuthenticatedTransaction(pool, user, async (client) => {
      const role = await client.query(
        "SELECT role FROM public.user_roles WHERE user_id = $1::uuid AND role = 'admin' FOR SHARE", [user.id]);
      if (!role.rowCount) return err(403, "Admin account required");

      if (isOrders) {
        if (method !== "GET") return err(405, "Method not allowed");
        const status = url.searchParams.get("status") || "all";
        const allowed = ["all", "pending", "accepted", "preparing", "ready", "assigned",
          "picked_up", "delivered", "delivery_failed", "rejected", "cancelled"];
        if (!allowed.includes(status)) return err(400, "Invalid status");
        const limit = url.searchParams.get("limit") === null ? 100 : Number(url.searchParams.get("limit"));
        const offset = url.searchParams.get("offset") === null ? 0 : Number(url.searchParams.get("offset"));
        if (!Number.isInteger(limit) || limit < 1 || limit > 100
          || !Number.isInteger(offset) || offset < 0 || offset > 10000) return err(400, "Invalid pagination");
        const rows = await client.query(
          `SELECT ${ADMIN_ORDER_COLS} FROM public.orders o
           JOIN public.shops s ON s.id = o.shop_id
           WHERE ($1 = 'all' OR o.status = $1)
           ORDER BY o.placed_at DESC, o.id DESC LIMIT $2 OFFSET $3`,
          [status, limit, offset]);
        const ids = rows.rows.map((row) => row.id);
        const itemRows = ids.length ? await client.query(
          `SELECT order_id, id, menu_item_id, item_name_snapshot, option_snapshot,
                  unit_price_mmk, quantity, line_note, line_total_mmk
           FROM public.order_items WHERE order_id = ANY($1::uuid[])
           ORDER BY order_id, id`,
          [ids]) : { rows: [] };
        const itemsByOrder = new Map();
        for (const item of itemRows.rows) {
          const list = itemsByOrder.get(item.order_id) ?? [];
          list.push({
            id: item.id, menuItemId: item.menu_item_id, name: item.item_name_snapshot,
            option: item.option_snapshot, unitPriceMmk: money(item.unit_price_mmk),
            quantity: item.quantity, note: item.line_note, lineTotalMmk: money(item.line_total_mmk),
          });
          itemsByOrder.set(item.order_id, list);
        }
        return { status: 200, body: {
          orders: rows.rows.map((row) => ({
            ...mapAdminOrder(row), items: itemsByOrder.get(row.id) ?? [],
          })),
          limit, offset,
        } };
      }

      if (isShops) {
        if (method !== "GET") return err(405, "Method not allowed");
        const status = url.searchParams.get("status") || "pending";
        if (!["pending", "approved", "rejected", "all"].includes(status)) return err(400, "Invalid status");
        const r = await client.query(
          `SELECT ${SHOP_COLS} FROM public.shops
           WHERE ($1 = 'all' OR approval_status = $1)
           ORDER BY applied_at ASC LIMIT 100`, [status]);
        return { status: 200, body: { shops: r.rows.map(mapShop) } };
      }
      if (shopAction) {
        const [, shopId, action] = shopAction;
        if (!UUID_RE.test(shopId)) return err(400, "Invalid shop id");
        if (method !== "POST") return err(405, "Method not allowed");
        const reason = str(body?.reason, 300);
        if ((action === "reject" || action === "suspend") && !reason) return err(400, "Reason required");
        const sets = {
          approve: ["approval_status = 'approved', rejection_reason = NULL, reviewed_at = now(), updated_at = now()", "approval_status = 'pending'", []],
          reject: ["approval_status = 'rejected', rejection_reason = $2, reviewed_at = now(), updated_at = now()", "approval_status = 'pending'", [reason]],
          suspend: ["is_suspended = true, suspend_reason = $2, updated_at = now()", "approval_status = 'approved' AND is_suspended = false", [reason]],
          reactivate: ["is_suspended = false, suspend_reason = NULL, updated_at = now()", "is_suspended = true", []],
        }[action];
        const r = await client.query(
          `UPDATE public.shops SET ${sets[0]} WHERE id = $1::uuid AND ${sets[1]} RETURNING ${SHOP_COLS}`,
          [shopId, ...sets[2]]);
        if (!r.rowCount) {
          const exists = await client.query("SELECT id FROM public.shops WHERE id = $1::uuid", [shopId]);
          return exists.rowCount ? err(409, "Invalid shop transition") : err(404, "Shop not found");
        }
        return { status: 200, body: { shop: mapShop(r.rows[0]) } };
      }

      if (isWards || wardItem) {
        if (isWards && method === "GET") {
          const r = await client.query(
            `SELECT id, name, delivery_fee_mmk, delivery_minutes, sort_order, is_active
             FROM public.wards ORDER BY sort_order, name`);
          return { status: 200, body: { wards: r.rows.map(mapWard) } };
        }
        if (isWards && method === "POST") {
          const input = wardInput(body);
          if (!input) return err(400, "Invalid ward");
          const r = await client.query(
            `INSERT INTO public.wards (name, delivery_fee_mmk, delivery_minutes, sort_order, is_active)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id, name, delivery_fee_mmk, delivery_minutes, sort_order, is_active`,
            [input.name, input.fee, input.minutes, input.sort ?? 0, input.active ?? true]);
          return { status: 201, body: { ward: mapWard(r.rows[0]) } };
        }
        if (wardItem && (method === "PATCH" || method === "DELETE")) {
          const wardId = wardItem[1];
          if (!UUID_RE.test(wardId)) return err(400, "Invalid ward id");
          if (method === "DELETE") {
            const used = await client.query(
              "SELECT count(*)::int AS n FROM public.shops WHERE ward_id = $1::uuid", [wardId]);
            if (used.rows[0].n > 0) return err(409, "Ward has shops");
            const r = await client.query("DELETE FROM public.wards WHERE id = $1::uuid RETURNING id", [wardId]);
            return r.rowCount ? { status: 200, body: { deleted: true } } : err(404, "Ward not found");
          }
          const input = wardInput(body, true);
          if (!input || !Object.keys(input).length) return err(400, "Invalid ward");
          const cols = { name: "name", fee: "delivery_fee_mmk", minutes: "delivery_minutes", sort: "sort_order", active: "is_active" };
          const entries = Object.entries(input);
          const r = await client.query(
            `UPDATE public.wards SET ${entries.map(([k], i) => `${cols[k]} = $${i + 2}`).join(", ")}
             WHERE id = $1::uuid
             RETURNING id, name, delivery_fee_mmk, delivery_minutes, sort_order, is_active`,
            [wardId, ...entries.map(([, v]) => v)]);
          return r.rowCount ? { status: 200, body: { ward: mapWard(r.rows[0]) } } : err(404, "Ward not found");
        }
        return err(405, "Method not allowed");
      }

      if (isCats || catItem) {
        const cols = "id, name, icon, color, photo_url, sort_order, is_active, is_visible";
        if (isCats && method === "GET") {
          const r = await client.query(`SELECT ${cols} FROM public.shop_categories ORDER BY sort_order, name`);
          return { status: 200, body: { categories: r.rows.map(mapCategory) } };
        }
        if (isCats && method === "POST") {
          const input = categoryInput(body);
          if (!input) return err(400, "Invalid category");
          const r = await client.query(
            `INSERT INTO public.shop_categories (name, icon, color, photo_url, sort_order, is_active, is_visible)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${cols}`,
            [input.name, input.icon ?? "", input.color ?? "", input.photo_url ?? null,
             input.sort ?? 0, input.active ?? true, input.visible ?? true]);
          return { status: 201, body: { category: mapCategory(r.rows[0]) } };
        }
        if (catItem && (method === "PATCH" || method === "DELETE")) {
          const catId = catItem[1];
          if (!UUID_RE.test(catId)) return err(400, "Invalid category id");
          if (method === "DELETE") {
            const r = await client.query("DELETE FROM public.shop_categories WHERE id = $1::uuid RETURNING id", [catId]);
            return r.rowCount ? { status: 200, body: { deleted: true } } : err(404, "Category not found");
          }
          const input = categoryInput(body, true);
          if (!input || !Object.keys(input).length) return err(400, "Invalid category");
          const colMap = { name: "name", icon: "icon", color: "color", photo_url: "photo_url", sort: "sort_order", active: "is_active", visible: "is_visible" };
          const entries = Object.entries(input);
          const r = await client.query(
            `UPDATE public.shop_categories SET ${entries.map(([k], i) => `${colMap[k]} = $${i + 2}`).join(", ")}
             WHERE id = $1::uuid RETURNING ${cols}`,
            [catId, ...entries.map(([, v]) => v)]);
          return r.rowCount ? { status: 200, body: { category: mapCategory(r.rows[0]) } } : err(404, "Category not found");
        }
        return err(405, "Method not allowed");
      }

      if (isSettlement) {
        if (method !== "GET") return err(405, "Method not allowed");
        const date = url.searchParams.get("date") || "";
        if (!DATE_RE.test(date)) return err(400, "Invalid date");
        const settings = await client.query(
          "SELECT commission_percent FROM public.app_settings WHERE id = true");
        const percent = settings.rows[0]?.commission_percent ?? null;
        const day = `(o.delivered_at AT TIME ZONE 'Asia/Yangon')::date = $1::date`;
        const shops = await client.query(
          `SELECT o.shop_id AS entity_id, o.shop_name_snapshot AS name,
             count(*)::int AS delivered, sum(o.subtotal_mmk) AS subtotal,
             sum(o.delivery_fee_mmk) AS delivery_fees,
             sum(o.total_mmk) FILTER (WHERE o.payment_method = 'cod') AS cod,
             sum(o.total_mmk) FILTER (WHERE o.payment_method = 'kbzpay') AS kbzpay,
             sum(o.total_mmk) FILTER (WHERE o.payment_method = 'wave') AS wave,
             EXISTS (SELECT 1 FROM public.settlement_marks m
               WHERE m.settlement_date = $1::date AND m.entity_kind = 'shop'
                 AND m.entity_id = o.shop_id) AS paid
           FROM public.orders o WHERE o.status = 'delivered' AND ${day}
           GROUP BY o.shop_id, o.shop_name_snapshot ORDER BY name`, [date]);
        const riders = await client.query(
          `SELECT o.rider_id AS entity_id, o.rider_name_snapshot AS name,
             count(*)::int AS delivered, sum(o.subtotal_mmk) AS subtotal,
             sum(o.delivery_fee_mmk) AS delivery_fees,
             sum(o.cod_collected_mmk) AS cod,
             EXISTS (SELECT 1 FROM public.settlement_marks m
               WHERE m.settlement_date = $1::date AND m.entity_kind = 'rider'
                 AND m.entity_id = o.rider_id) AS paid
           FROM public.orders o
           WHERE o.status = 'delivered' AND o.rider_id IS NOT NULL AND ${day}
           GROUP BY o.rider_id, o.rider_name_snapshot ORDER BY name`, [date]);
        const mapRow = (r, withPayments) => ({
          entityId: r.entity_id, name: r.name, delivered: r.delivered,
          subtotalMmk: money(r.subtotal), deliveryFeesMmk: money(r.delivery_fees),
          ...(withPayments ? {
            codMmk: money(r.cod ?? 0), kbzpayMmk: money(r.kbzpay ?? 0), waveMmk: money(r.wave ?? 0),
            commissionPercent: percent === null ? null : Number(percent),
            commissionMmk: percent === null ? null : Math.round(Number(r.subtotal) * Number(percent) / 100),
          } : { codCollectedMmk: money(r.cod ?? 0) }),
          paid: r.paid,
        });
        return { status: 200, body: {
          date, commissionPercent: percent === null ? null : Number(percent),
          shops: shops.rows.map((r) => mapRow(r, true)),
          riders: riders.rows.map((r) => mapRow(r, false)),
        } };
      }
      if (isMarks) {
        if (method !== "POST") return err(405, "Method not allowed");
        const { date, entityKind, entityId, paid } = body || {};
        if (!DATE_RE.test(date || "") || !["shop", "rider"].includes(entityKind)
          || !UUID_RE.test(entityId || "") || typeof paid !== "boolean") {
          return err(400, "Invalid settlement mark");
        }
        if (paid) {
          await client.query(
            `INSERT INTO public.settlement_marks (settlement_date, entity_kind, entity_id, marked_by)
             VALUES ($1::date, $2, $3::uuid, $4::uuid)
             ON CONFLICT (settlement_date, entity_kind, entity_id) DO NOTHING`,
            [date, entityKind, entityId, user.id]);
        } else {
          await client.query(
            `DELETE FROM public.settlement_marks
             WHERE settlement_date = $1::date AND entity_kind = $2 AND entity_id = $3::uuid`,
            [date, entityKind, entityId]);
        }
        return { status: 200, body: { date, entityKind, entityId, paid } };
      }
      return err(405, "Method not allowed");
    });
  } catch (error) {
    if (error?.code === "23505") return err(409, "Name already exists");
    if (error?.code === "23503") return err(409, "Still in use");
    return err(500, "Internal server error");
  }
}
