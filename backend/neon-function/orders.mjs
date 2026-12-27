// Order core API (Slice 4): customer creates/lists/cancels own orders;
// shop owner lists own-shop orders and accepts/rejects/prepares/readies.
// Prices, ward fee, min-order and ETA are always computed server-side from
// DB rows; client-sent prices/totals are ignored. Identity/role/ownership
// come only from the verified JWT + user_roles/shops.owner_user_id.
// Generic shop/item naming (multi-category marketplace later).
import { inAuthenticatedTransaction } from "./authenticated-context.mjs";
import { isValidMyanmarPhone, normalizePhone } from "./phone-utils.mjs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const MAX_ORDER_LINES = 50;
const PREP_EXTRA_ALLOWED = new Set([0, 5, 10, 15]);

const ORDER_COLUMNS = `id, code, shop_id, shop_name_snapshot, customer_name,
  customer_phone, ward_id, ward_name_snapshot, delivery_address, landmark,
  customer_note, payment_method, subtotal_mmk, delivery_fee_mmk, total_mmk,
  eta_minutes, placed_at, eta_deadline, accept_deadline, status, end_reason,
  prep_extra_minutes, ready_at, created_at, updated_at`;

function money(v) { const n = Number(v); return Number.isSafeInteger(n) ? n : v; }
function mapOrder(r) {
  return {
    id: r.id, code: r.code, shopId: r.shop_id, shopName: r.shop_name_snapshot,
    customerName: r.customer_name, customerPhone: r.customer_phone,
    wardId: r.ward_id, wardName: r.ward_name_snapshot,
    deliveryAddress: r.delivery_address, landmark: r.landmark,
    customerNote: r.customer_note, paymentMethod: r.payment_method,
    subtotalMmk: money(r.subtotal_mmk), deliveryFeeMmk: money(r.delivery_fee_mmk),
    totalMmk: money(r.total_mmk), etaMinutes: r.eta_minutes,
    placedAt: r.placed_at, etaDeadline: r.eta_deadline,
    acceptDeadline: r.accept_deadline, status: r.status, endReason: r.end_reason,
    prepExtraMinutes: r.prep_extra_minutes, readyAt: r.ready_at,
  };
}
function mapItem(r) {
  return {
    id: r.id, menuItemId: r.menu_item_id, name: r.item_name_snapshot,
    option: r.option_snapshot, unitPriceMmk: money(r.unit_price_mmk),
    quantity: r.quantity, note: r.line_note, lineTotalMmk: money(r.line_total_mmk),
  };
}
const err = (status, error) => ({ status, body: { error } });

function parsePage(url) {
  const limit = url.searchParams.get("limit") === null ? 50 : Number(url.searchParams.get("limit"));
  const offset = url.searchParams.get("offset") === null ? 0 : Number(url.searchParams.get("offset"));
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return null;
  if (!Number.isInteger(offset) || offset < 0 || offset > 10000) return null;
  return { limit, offset };
}

// Effective-open in Asia/Yangon: manual toggle is master; closed day /
// outside hours only close further (spec §1.1).
export function isEffectivelyOpen(shop, now = new Date()) {
  if (!shop.is_open) return false;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Yangon", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  if ((shop.closed_days || []).includes(day)) return false;
  if (!shop.open_time || !shop.close_time) return true;
  const cur = Number(get("hour")) % 24 * 60 + Number(get("minute"));
  const [oh, om] = String(shop.open_time).split(":").map(Number);
  const [ch, cm] = String(shop.close_time).split(":").map(Number);
  const open = oh * 60 + om, close = ch * 60 + cm;
  return open < close ? (cur >= open && cur < close) : (cur >= open || cur < close);
}

async function requireRole(client, userId, role) {
  const r = await client.query(
    "SELECT role FROM public.user_roles WHERE user_id = $1::uuid AND role = $2",
    [userId, role],
  );
  return r.rowCount > 0;
}

async function fetchItems(client, orderId) {
  const r = await client.query(
    `SELECT id, menu_item_id, item_name_snapshot, option_snapshot,
            unit_price_mmk, quantity, line_note, line_total_mmk
     FROM public.order_items WHERE order_id = $1::uuid ORDER BY id`,
    [orderId],
  );
  return r.rows.map(mapItem);
}

function parseCreateBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const text = (v, max) => (typeof v === "string" && v.trim() && v.trim().length <= max ? v.trim() : null);
  const optText = (v, max) => (v === undefined ? "" : (typeof v === "string" && v.trim().length <= max ? v.trim() : null));
  if (!UUID_RE.test(body.shopId || "") || !UUID_RE.test(body.wardId || "")) return null;
  if (!UUID_RE.test(body.idempotencyKey || "")) return null;
  const customerName = text(body.customerName, 120);
  const deliveryAddress = text(body.deliveryAddress, 500);
  const landmark = optText(body.landmark, 200);
  const customerNote = optText(body.customerNote, 500);
  const phone = typeof body.customerPhone === "string" ? normalizePhone(body.customerPhone) : "";
  if (!customerName || !deliveryAddress || landmark === null || customerNote === null) return null;
  if (!isValidMyanmarPhone(phone)) return null;
  if (!["cod", "kbzpay", "wave"].includes(body.paymentMethod)) return null;
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > MAX_ORDER_LINES) return null;
  const items = [];
  for (const line of body.items) {
    if (!line || !UUID_RE.test(line.menuItemId || "")) return null;
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 99) return null;
    const option = line.option === undefined || line.option === null ? null
      : (typeof line.option === "string" && line.option.trim().length <= 80 ? line.option.trim() : undefined);
    if (option === undefined || option === "") return null;
    const note = optText(line.note, 200);
    if (note === null) return null;
    items.push({ menuItemId: line.menuItemId, quantity: line.quantity, option, note });
  }
  return {
    shopId: body.shopId, wardId: body.wardId, idempotencyKey: body.idempotencyKey,
    customerName, customerPhone: phone, deliveryAddress, landmark, customerNote,
    paymentMethod: body.paymentMethod, items,
  };
}

async function createOrder(client, user, input) {
  if (!(await requireRole(client, user.id, "customer"))) return err(403, "Customer account required");
  const existing = await client.query(
    `SELECT ${ORDER_COLUMNS} FROM public.orders
     WHERE customer_user_id = $1::uuid AND idempotency_key = $2::uuid`,
    [user.id, input.idempotencyKey],
  );
  if (existing.rowCount) {
    const order = mapOrder(existing.rows[0]);
    order.items = await fetchItems(client, order.id);
    return { status: 200, body: { order, idempotentReplay: true } };
  }
  const shopRes = await client.query(
    `SELECT id, name, prep_minutes, min_order_mmk, is_open, open_time,
            close_time, closed_days, is_suspended, approval_status
     FROM public.shops WHERE id = $1::uuid`,
    [input.shopId],
  );
  const shop = shopRes.rows[0];
  if (!shop || shop.approval_status !== "approved" || shop.is_suspended) return err(404, "Shop not found");
  if (!isEffectivelyOpen(shop)) return err(409, "Shop is closed");
  const wardRes = await client.query(
    `SELECT id, name, delivery_fee_mmk, delivery_minutes FROM public.wards
     WHERE id = $1::uuid AND is_active = true`,
    [input.wardId],
  );
  const ward = wardRes.rows[0];
  if (!ward) return err(400, "Invalid ward");

  const ids = [...new Set(input.items.map((i) => i.menuItemId))];
  const menuRes = await client.query(
    `SELECT id, name, price_mmk, is_available, is_archived, options, option_prices
     FROM public.menu_items WHERE shop_id = $1::uuid AND id = ANY($2::uuid[])`,
    [input.shopId, ids],
  );
  const byId = new Map(menuRes.rows.map((r) => [r.id, r]));
  let subtotal = 0;
  const lines = [];
  for (const line of input.items) {
    const item = byId.get(line.menuItemId);
    if (!item || item.is_archived) return err(400, "Item not available");
    if (!item.is_available) return err(409, "Item sold out");
    let delta = 0;
    if (line.option !== null) {
      const options = Array.isArray(item.options) ? item.options : [];
      if (!options.includes(line.option)) return err(400, "Invalid item option");
      delta = Number((item.option_prices || {})[line.option] ?? 0);
      if (!Number.isSafeInteger(delta) || delta < 0) return err(400, "Invalid item option");
    }
    const unit = Number(item.price_mmk) + delta;
    subtotal += unit * line.quantity;
    lines.push({ ...line, name: item.name, unitPrice: unit });
  }
  if (subtotal < Number(shop.min_order_mmk)) return err(400, "Below minimum order");

  const settings = await client.query(
    "SELECT accept_timeout_minutes FROM public.app_settings WHERE id = true",
  );
  const acceptTimeout = settings.rows[0]?.accept_timeout_minutes ?? 10;
  const deliveryFee = Number(ward.delivery_fee_mmk);
  const etaMinutes = Number(shop.prep_minutes) + Number(ward.delivery_minutes);
  const code = `BB-${crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`;
  const inserted = await client.query(
    `INSERT INTO public.orders (
       code, idempotency_key, customer_user_id, shop_id, shop_name_snapshot,
       customer_name, customer_phone, ward_id, ward_name_snapshot,
       delivery_address, landmark, customer_note, payment_method,
       subtotal_mmk, delivery_fee_mmk, total_mmk, eta_minutes,
       eta_deadline, accept_deadline, status)
     VALUES ($1,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7,$8::uuid,$9,$10,$11,$12,$13,
             $14,$15,$16,$17, now() + ($17 || ' minutes')::interval,
             now() + ($18 || ' minutes')::interval, 'pending')
     RETURNING ${ORDER_COLUMNS}`,
    [code, input.idempotencyKey, user.id, shop.id, shop.name, input.customerName,
     input.customerPhone, ward.id, ward.name, input.deliveryAddress, input.landmark,
     input.customerNote, input.paymentMethod, subtotal, deliveryFee,
     subtotal + deliveryFee, etaMinutes, acceptTimeout],
  );
  const order = mapOrder(inserted.rows[0]);
  order.items = [];
  for (const line of lines) {
    const r = await client.query(
      `INSERT INTO public.order_items
         (order_id, shop_id, menu_item_id, item_name_snapshot, option_snapshot,
          unit_price_mmk, quantity, line_note)
       VALUES ($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7,$8)
       RETURNING id, menu_item_id, item_name_snapshot, option_snapshot,
                 unit_price_mmk, quantity, line_note, line_total_mmk`,
      [order.id, shop.id, line.menuItemId, line.name, line.option, line.unitPrice, line.quantity, line.note],
    );
    order.items.push(mapItem(r.rows[0]));
  }
  await client.query(
    `INSERT INTO public.order_status_events (order_id, status, actor_user_id)
     VALUES ($1::uuid, 'pending', $2::uuid)`,
    [order.id, user.id],
  );
  return { status: 201, body: { order } };
}

const TRANSITIONS = {
  accept: { from: ["pending"], to: "accepted" },
  reject: { from: ["pending"], to: "rejected" },
  preparing: { from: ["accepted"], to: "preparing" },
  ready: { from: ["accepted", "preparing"], to: "ready" },
};

export async function handleOrders({ pool, user, method, url, body }) {
  const path = url.pathname;
  const customerMatch = path.match(/^\/v1\/orders(?:\/([^/]+)(?:\/(cancel))?)?$/);
  const shopMatch = path.match(/^\/v1\/shop\/orders(?:\/([^/]+)(?:\/(accept|reject|preparing|ready))?)?$/);
  if (!customerMatch && !shopMatch) return null;
  if (!user) return err(401, "Unauthorized");

  try {
    return await inAuthenticatedTransaction(pool, user, async (client) => {
      if (customerMatch) {
        const [, orderId, action] = customerMatch;
        if (orderId !== undefined && !UUID_RE.test(orderId)) return err(400, "Invalid order id");
        if (method === "POST" && !orderId) {
          const input = parseCreateBody(body);
          if (!input) return err(400, "Invalid order details");
          return createOrder(client, user, input);
        }
        if (!(await requireRole(client, user.id, "customer"))) return err(403, "Customer account required");
        if (method === "GET" && !orderId) {
          const page = parsePage(url);
          if (!page) return err(400, "Invalid pagination");
          const r = await client.query(
            `SELECT ${ORDER_COLUMNS} FROM public.orders
             WHERE customer_user_id = $1::uuid
             ORDER BY placed_at DESC LIMIT $2 OFFSET $3`,
            [user.id, page.limit, page.offset],
          );
          const orderIds = r.rows.map((row) => row.id);
          const itemRows = orderIds.length ? await client.query(
            `SELECT order_id, id, menu_item_id, item_name_snapshot, option_snapshot,
                    unit_price_mmk, quantity, line_note, line_total_mmk
             FROM public.order_items WHERE order_id = ANY($1::uuid[])
             ORDER BY order_id, id`,
            [orderIds],
          ) : { rows: [] };
          const itemsByOrder = new Map();
          for (const item of itemRows.rows) {
            const items = itemsByOrder.get(item.order_id) ?? [];
            items.push(mapItem(item));
            itemsByOrder.set(item.order_id, items);
          }
          const orders = r.rows.map((row) => ({
            ...mapOrder(row), items: itemsByOrder.get(row.id) ?? [],
          }));
          return { status: 200, body: { orders, ...page } };
        }
        if (method === "GET" && orderId && !action) {
          const r = await client.query(
            `SELECT ${ORDER_COLUMNS} FROM public.orders
             WHERE customer_user_id = $1::uuid AND id = $2::uuid`,
            [user.id, orderId],
          );
          if (!r.rowCount) return err(404, "Order not found");
          const order = mapOrder(r.rows[0]);
          order.items = await fetchItems(client, order.id);
          return { status: 200, body: { order } };
        }
        if (method === "POST" && orderId && action === "cancel") {
          const reason = typeof body?.reason === "string" && body.reason.trim().length <= 200
            ? body.reason.trim() : null;
          const r = await client.query(
            `UPDATE public.orders SET status = 'cancelled', end_reason = $3, updated_at = now()
             WHERE customer_user_id = $1::uuid AND id = $2::uuid AND status = 'pending'
             RETURNING ${ORDER_COLUMNS}`,
            [user.id, orderId, reason],
          );
          if (!r.rowCount) {
            const own = await client.query(
              "SELECT id FROM public.orders WHERE customer_user_id = $1::uuid AND id = $2::uuid",
              [user.id, orderId],
            );
            return own.rowCount ? err(409, "Order can no longer be cancelled") : err(404, "Order not found");
          }
          await client.query(
            `INSERT INTO public.order_status_events (order_id, status, actor_user_id, reason)
             VALUES ($1::uuid, 'cancelled', $2::uuid, $3)`,
            [orderId, user.id, reason],
          );
          return { status: 200, body: { order: mapOrder(r.rows[0]) } };
        }
        return err(405, "Method not allowed");
      }

      // Shop owner
      const [, orderId, action] = shopMatch;
      if (orderId !== undefined && !UUID_RE.test(orderId)) return err(400, "Invalid order id");
      if (!(await requireRole(client, user.id, "shop_owner"))) return err(403, "Shop owner account required");
      const ownerScope = `EXISTS (SELECT 1 FROM public.shops s
        WHERE s.id = public.orders.shop_id AND s.owner_user_id = $1::uuid)`;
      if (method === "GET" && !orderId) {
        const page = parsePage(url);
        if (!page) return err(400, "Invalid pagination");
        const status = url.searchParams.get("status");
        if (status !== null && !/^[a-z_]{1,30}$/.test(status)) return err(400, "Invalid status");
        const r = await client.query(
          `SELECT ${ORDER_COLUMNS} FROM public.orders
           WHERE ${ownerScope} AND ($2::text IS NULL OR status = $2)
           ORDER BY placed_at DESC LIMIT $3 OFFSET $4`,
          [user.id, status, page.limit, page.offset],
        );
        const orderIds = r.rows.map((row) => row.id);
        const itemRows = orderIds.length ? await client.query(
          `SELECT order_id, id, menu_item_id, item_name_snapshot, option_snapshot,
                  unit_price_mmk, quantity, line_note, line_total_mmk
           FROM public.order_items WHERE order_id = ANY($1::uuid[])
           ORDER BY order_id, id`,
          [orderIds],
        ) : { rows: [] };
        const itemsByOrder = new Map();
        for (const item of itemRows.rows) {
          const items = itemsByOrder.get(item.order_id) ?? [];
          items.push(mapItem(item));
          itemsByOrder.set(item.order_id, items);
        }
        const orders = r.rows.map((row) => ({
          ...mapOrder(row), items: itemsByOrder.get(row.id) ?? [],
        }));
        return { status: 200, body: { orders, ...page } };
      }
      if (method === "GET" && orderId && !action) {
        const r = await client.query(
          `SELECT ${ORDER_COLUMNS} FROM public.orders WHERE ${ownerScope} AND id = $2::uuid`,
          [user.id, orderId],
        );
        if (!r.rowCount) return err(404, "Order not found");
        const order = mapOrder(r.rows[0]);
        order.items = await fetchItems(client, order.id);
        return { status: 200, body: { order } };
      }
      if (method === "POST" && orderId && action) {
        const t = TRANSITIONS[action];
        let prepExtra = 0;
        let reason = null;
        if (action === "accept") {
          prepExtra = body?.prepExtraMinutes ?? 0;
          if (!PREP_EXTRA_ALLOWED.has(prepExtra)) return err(400, "Invalid prep adjustment");
        }
        if (action === "reject") {
          reason = typeof body?.reason === "string" ? body.reason.trim() : "";
          if (!reason || reason.length > 200) return err(400, "Reject reason required");
        }
        const r = await client.query(
          `UPDATE public.orders SET
             status = $3,
             end_reason = CASE WHEN $3 = 'rejected' THEN $4 ELSE end_reason END,
             prep_extra_minutes = CASE WHEN $3 = 'accepted' THEN $5 ELSE prep_extra_minutes END,
             eta_minutes = CASE WHEN $3 = 'accepted' THEN eta_minutes + $5 ELSE eta_minutes END,
             eta_deadline = CASE WHEN $3 = 'accepted'
               THEN eta_deadline + ($5 || ' minutes')::interval ELSE eta_deadline END,
             ready_at = CASE WHEN $3 = 'ready' THEN now() ELSE ready_at END,
             updated_at = now()
           WHERE ${ownerScope} AND id = $2::uuid AND status = ANY($6::text[])
           RETURNING ${ORDER_COLUMNS}`,
          [user.id, orderId, t.to, reason, prepExtra, t.from],
        );
        if (!r.rowCount) {
          const own = await client.query(
            `SELECT id FROM public.orders WHERE ${ownerScope} AND id = $2::uuid`,
            [user.id, orderId],
          );
          return own.rowCount ? err(409, "Invalid order transition") : err(404, "Order not found");
        }
        await client.query(
          `INSERT INTO public.order_status_events (order_id, status, actor_user_id, reason)
           VALUES ($1::uuid, $2, $3::uuid, $4)`,
          [orderId, t.to, user.id,
           action === "reject" ? reason : action === "accept" && prepExtra ? `prep +${prepExtra}` : null],
        );
        return { status: 200, body: { order: mapOrder(r.rows[0]) } };
      }
      return err(405, "Method not allowed");
    });
  } catch {
    return err(500, "Internal server error");
  }
}
