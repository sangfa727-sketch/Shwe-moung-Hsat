// Rider API (Slice 5): admin assigns/reassigns/unassigns riders to ready
// orders; rider lists own assigned orders, picks up, delivers (COD rule),
// or fails with a reason; rider online/offline toggle (spec Section 3).
// Identity/role/ownership come only from the verified JWT + user_roles +
// riders.user_id. Generic shop/item naming (multi-category marketplace).
import { inAuthenticatedTransaction } from "./authenticated-context.mjs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const err = (status, error) => ({ status, body: { error } });

const ORDER_COLUMNS = `o.id, o.code, o.shop_id, o.shop_name_snapshot,
  o.customer_name, o.customer_phone, o.ward_id, o.ward_name_snapshot,
  o.delivery_address, o.landmark, o.customer_note, o.payment_method,
  o.subtotal_mmk, o.delivery_fee_mmk, o.total_mmk, o.eta_minutes,
  o.placed_at, o.eta_deadline, o.accept_deadline, o.status, o.end_reason,
  o.prep_extra_minutes, o.rider_id, o.rider_name_snapshot,
  o.rider_phone_snapshot, o.assigned_at, o.ready_at, o.picked_up_at,
  o.delivered_at, o.cod_collected_mmk, o.cod_note, o.delivery_fail_reason,
  o.failed_at, s.phone AS shop_phone, s.address AS shop_address,
  s.landmark AS shop_landmark`;

function money(v) { const n = Number(v); return Number.isSafeInteger(n) ? n : v; }
function mapOrder(r) {
  return {
    id: r.id, code: r.code, shopId: r.shop_id, shopName: r.shop_name_snapshot,
    shopPhone: r.shop_phone, shopAddress: r.shop_address, shopLandmark: r.shop_landmark,
    customerName: r.customer_name, customerPhone: r.customer_phone,
    wardId: r.ward_id, wardName: r.ward_name_snapshot,
    deliveryAddress: r.delivery_address, landmark: r.landmark,
    customerNote: r.customer_note, paymentMethod: r.payment_method,
    subtotalMmk: money(r.subtotal_mmk), deliveryFeeMmk: money(r.delivery_fee_mmk),
    totalMmk: money(r.total_mmk), etaMinutes: r.eta_minutes,
    placedAt: r.placed_at, etaDeadline: r.eta_deadline,
    acceptDeadline: r.accept_deadline, endReason: r.end_reason,
    prepExtraMinutes: r.prep_extra_minutes, status: r.status,
    riderId: r.rider_id, riderName: r.rider_name_snapshot,
    riderPhone: r.rider_phone_snapshot, assignedAt: r.assigned_at,
    readyAt: r.ready_at, pickedUpAt: r.picked_up_at, deliveredAt: r.delivered_at,
    codCollectedMmk: money(r.cod_collected_mmk), codNote: r.cod_note,
    deliveryFailReason: r.delivery_fail_reason, failedAt: r.failed_at,
  };
}
function mapRider(r) {
  return {
    id: r.id, name: r.name, phone: r.phone, vehicleNote: r.vehicle_note,
    isActive: r.is_active, isOnline: r.is_online,
  };
}
function parsePage(url) {
  const limit = url.searchParams.get("limit") === null ? 50 : Number(url.searchParams.get("limit"));
  const offset = url.searchParams.get("offset") === null ? 0 : Number(url.searchParams.get("offset"));
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return null;
  if (!Number.isInteger(offset) || offset < 0 || offset > 10000) return null;
  return { limit, offset };
}
async function requireRole(client, userId, role) {
  const r = await client.query(
    "SELECT role FROM public.user_roles WHERE user_id = $1::uuid AND role = $2 FOR SHARE",
    [userId, role],
  );
  return r.rowCount > 0;
}
async function ownRider(client, userId) {
  const r = await client.query(
    `SELECT id, name, phone, vehicle_note, is_active, is_online
     FROM public.riders WHERE user_id = $1::uuid FOR SHARE`,
    [userId],
  );
  return r.rows[0] || null;
}
async function fetchItems(client, orderId) {
  const r = await client.query(
    `SELECT id, menu_item_id, item_name_snapshot, option_snapshot,
            unit_price_mmk, quantity, line_note, line_total_mmk
     FROM public.order_items WHERE order_id = $1::uuid ORDER BY id`,
    [orderId],
  );
  return r.rows.map((i) => ({
    id: i.id, menuItemId: i.menu_item_id, name: i.item_name_snapshot,
    option: i.option_snapshot, unitPriceMmk: money(i.unit_price_mmk),
    quantity: i.quantity, note: i.line_note, lineTotalMmk: money(i.line_total_mmk),
  }));
}
async function event(client, orderId, status, actorId, reason = null) {
  await client.query(
    `INSERT INTO public.order_status_events (order_id, status, actor_user_id, reason)
     VALUES ($1::uuid, $2, $3::uuid, $4)`,
    [orderId, status, actorId, reason],
  );
}
const ORDER_FROM = `FROM public.orders o JOIN public.shops s ON s.id = o.shop_id`;

export async function handleRider({ pool, user, method, url, body }) {
  const path = url.pathname;
  const adminMatch = path.match(/^\/v1\/admin\/orders\/([^/]+)\/(assign|unassign)$/);
  const adminRiders = path === "/v1/admin/riders";
  const riderMatch = path.match(/^\/v1\/rider\/orders(?:\/([^/]+)(?:\/(pickup|delivered|failed))?)?$/);
  const onlineMatch = path === "/v1/rider/online";
  if (!adminMatch && !adminRiders && !riderMatch && !onlineMatch) return null;
  if (!user) return err(401, "Unauthorized");

  try {
    return await inAuthenticatedTransaction(pool, user, async (client) => {
      if (adminMatch || adminRiders) {
        if (!(await requireRole(client, user.id, "admin"))) return err(403, "Admin account required");
        if (adminRiders) {
          if (method !== "GET") return err(405, "Method not allowed");
          const r = await client.query(
            `SELECT id, name, phone, vehicle_note, is_active, is_online
             FROM public.riders ORDER BY is_active DESC, is_online DESC, name`,
          );
          return { status: 200, body: { riders: r.rows.map(mapRider) } };
        }
        const [, orderId, action] = adminMatch;
        if (!UUID_RE.test(orderId)) return err(400, "Invalid order id");
        if (method !== "POST") return err(405, "Method not allowed");
        if (action === "assign") {
          const riderId = body?.riderId;
          if (!UUID_RE.test(riderId || "")) return err(400, "Invalid rider id");
          const riderRes = await client.query(
            `SELECT id, name, phone, is_active, is_online FROM public.riders WHERE id = $1::uuid FOR SHARE`,
            [riderId],
          );
          const rider = riderRes.rows[0];
          if (!rider) return err(404, "Rider not found");
          // Spec 3.5: server must reject inactive or offline riders.
          if (!rider.is_active || !rider.is_online) return err(409, "Rider is not available");
          const r = await client.query(
            `UPDATE public.orders o SET status = 'assigned', rider_id = $2::uuid,
               rider_name_snapshot = $3, rider_phone_snapshot = $4,
               assigned_at = now(), delivery_fail_reason = NULL, failed_at = NULL,
               updated_at = now()
             WHERE o.id = $1::uuid AND o.status IN ('ready','assigned','delivery_failed')
             RETURNING o.id`,
            [orderId, rider.id, rider.name, rider.phone],
          );
          if (!r.rowCount) {
            const exists = await client.query("SELECT id FROM public.orders WHERE id = $1::uuid", [orderId]);
            return exists.rowCount ? err(409, "Order is not assignable") : err(404, "Order not found");
          }
          await event(client, orderId, "assigned", user.id);
        } else {
          const r = await client.query(
            `UPDATE public.orders o SET status = 'ready', rider_id = NULL,
               rider_name_snapshot = NULL, rider_phone_snapshot = NULL,
               assigned_at = NULL, updated_at = now()
             WHERE o.id = $1::uuid AND o.status = 'assigned'
             RETURNING o.id`,
            [orderId],
          );
          if (!r.rowCount) {
            const exists = await client.query("SELECT id FROM public.orders WHERE id = $1::uuid", [orderId]);
            return exists.rowCount ? err(409, "Order is not assigned") : err(404, "Order not found");
          }
          await event(client, orderId, "unassigned", user.id);
        }
        const got = await client.query(
          `SELECT ${ORDER_COLUMNS} ${ORDER_FROM} WHERE o.id = $1::uuid`, [orderId],
        );
        return { status: 200, body: { order: mapOrder(got.rows[0]) } };
      }

      // Rider self-service
      if (!(await requireRole(client, user.id, "rider"))) return err(403, "Rider account required");
      const rider = await ownRider(client, user.id);
      if (!rider) return err(403, "Rider account required");
      // Inactive riders retain read-only history access but cannot change delivery state.
      // FOR SHARE above serializes this check against concurrent Admin deactivation.
      if (method === "POST" && riderMatch?.[2] && !rider.is_active) {
        return err(403, "Inactive rider cannot change order status");
      }
      if (onlineMatch) {
        if (method !== "PATCH") return err(405, "Method not allowed");
        if (typeof body?.isOnline !== "boolean") return err(400, "Invalid online state");
        // Inactive riders may go offline, but must never become online.
        if (body.isOnline && !rider.is_active) {
          return err(403, "Inactive rider cannot go online");
        }
        const r = await client.query(
          `UPDATE public.riders SET is_online = $2, updated_at = now()
           WHERE id = $1::uuid AND (is_active = true OR $2 = false)
           RETURNING id, name, phone, vehicle_note, is_active, is_online`,
          [rider.id, body.isOnline],
        );
        if (!r.rowCount) return err(409, "Rider is not available");
        return { status: 200, body: { rider: mapRider(r.rows[0]) } };
      }
      const [, orderId, action] = riderMatch;
      if (orderId !== undefined && !UUID_RE.test(orderId)) return err(400, "Invalid order id");
      if (method === "GET" && !orderId) {
        const page = parsePage(url);
        if (!page) return err(400, "Invalid pagination");
        const r = await client.query(
          `SELECT ${ORDER_COLUMNS} ${ORDER_FROM}
           WHERE o.rider_id = $1::uuid
           ORDER BY o.eta_deadline ASC LIMIT $2 OFFSET $3`,
          [rider.id, page.limit, page.offset],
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
          items.push({
            id: item.id, menuItemId: item.menu_item_id, name: item.item_name_snapshot,
            option: item.option_snapshot, unitPriceMmk: money(item.unit_price_mmk),
            quantity: item.quantity, note: item.line_note, lineTotalMmk: money(item.line_total_mmk),
          });
          itemsByOrder.set(item.order_id, items);
        }
        const orders = r.rows.map((row) => ({
          ...mapOrder(row), items: itemsByOrder.get(row.id) ?? [],
        }));
        return { status: 200, body: { orders, ...page } };
      }
      if (method === "GET" && orderId && !action) {
        const r = await client.query(
          `SELECT ${ORDER_COLUMNS} ${ORDER_FROM}
           WHERE o.rider_id = $1::uuid AND o.id = $2::uuid`,
          [rider.id, orderId],
        );
        if (!r.rowCount) return err(404, "Order not found");
        const order = mapOrder(r.rows[0]);
        order.items = await fetchItems(client, order.id);
        return { status: 200, body: { order } };
      }
      if (method === "POST" && orderId && action) {
        let sql; let args; let eventStatus; let reason = null;
        if (action === "pickup") {
          sql = `UPDATE public.orders o SET status = 'picked_up', picked_up_at = now(),
                   updated_at = now()
                 WHERE o.rider_id = $1::uuid AND o.id = $2::uuid AND o.status = 'assigned'
                   AND EXISTS (SELECT 1 FROM public.riders r WHERE r.id = $1::uuid AND r.is_active = true)
                 RETURNING o.id`;
          args = [rider.id, orderId]; eventStatus = "picked_up";
        } else if (action === "failed") {
          reason = typeof body?.reason === "string" ? body.reason.trim() : "";
          if (!reason || reason.length > 300) return err(400, "Fail reason required");
          sql = `UPDATE public.orders o SET status = 'delivery_failed',
                   delivery_fail_reason = $3, failed_at = now(), updated_at = now()
                 WHERE o.rider_id = $1::uuid AND o.id = $2::uuid
                   AND o.status IN ('assigned','picked_up')
                   AND EXISTS (SELECT 1 FROM public.riders r WHERE r.id = $1::uuid AND r.is_active = true)
                 RETURNING o.id`;
          args = [rider.id, orderId, reason]; eventStatus = "delivery_failed";
        } else {
          // delivered: COD rule (spec 3.2/3.5) — collected defaults to
          // total; a different amount requires a note; prepaid collects 0.
          const own = await client.query(
            `SELECT payment_method, total_mmk FROM public.orders
             WHERE rider_id = $1::uuid AND id = $2::uuid`,
            [rider.id, orderId],
          );
          if (!own.rowCount) return err(404, "Order not found");
          const total = Number(own.rows[0].total_mmk);
          const isCod = own.rows[0].payment_method === "cod";
          const collected = body?.codCollectedMmk ?? (isCod ? total : 0);
          const note = typeof body?.codNote === "string" ? body.codNote.trim() : "";
          if (!Number.isSafeInteger(collected) || collected < 0) return err(400, "Invalid COD amount");
          if (!isCod && collected !== 0) return err(400, "Prepaid order collects no COD");
          if (isCod && collected !== total && !note) return err(400, "COD note required when amount differs");
          if (note.length > 300) return err(400, "Invalid COD note");
          sql = `UPDATE public.orders o SET status = 'delivered', delivered_at = now(),
                   cod_collected_mmk = $3, cod_note = $4, updated_at = now()
                 WHERE o.rider_id = $1::uuid AND o.id = $2::uuid AND o.status = 'picked_up'
                   AND EXISTS (SELECT 1 FROM public.riders r WHERE r.id = $1::uuid AND r.is_active = true)
                 RETURNING o.id`;
          args = [rider.id, orderId, collected, note || null]; eventStatus = "delivered";
        }
        const r = await client.query(sql, args);
        if (!r.rowCount) {
          const own = await client.query(
            "SELECT id FROM public.orders WHERE rider_id = $1::uuid AND id = $2::uuid",
            [rider.id, orderId],
          );
          return own.rowCount ? err(409, "Invalid order transition") : err(404, "Order not found");
        }
        await event(client, orderId, eventStatus, user.id, reason);
        const got = await client.query(
          `SELECT ${ORDER_COLUMNS} ${ORDER_FROM} WHERE o.id = $1::uuid`, [orderId],
        );
        return { status: 200, body: { order: mapOrder(got.rows[0]) } };
      }
      return err(405, "Method not allowed");
    });
  } catch {
    return err(500, "Internal server error");
  }
}
