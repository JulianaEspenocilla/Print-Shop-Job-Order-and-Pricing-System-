import { createHash, randomBytes } from "node:crypto";
import db from "../db/database.js";
import { sendReadyEmail }
from "./emailService.js";

export const ORDER_STATUSES = [
  "Pending", "Approved", "In Progress", "Ready for Pickup", "Completed", "Cancelled"
];

const transitions = {
  Pending: ["Approved", "Cancelled"],
  Approved: ["In Progress", "Cancelled"],
  "In Progress": ["Ready for Pickup", "Cancelled"],
  "Ready for Pickup": ["Completed"],
  Completed: [],
  Cancelled: []
};

const run = (sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, function onRun(error) {
    if (error) reject(error);
    else resolve({ id: this.lastID, changes: this.changes });
  });
});
const get = (sql, params = []) => new Promise((resolve, reject) => {
  db.get(sql, params, (error, row) => error ? reject(error) : resolve(row));
});
const all = (sql, params = []) => new Promise((resolve, reject) => {
  db.all(sql, params, (error, rows) => error ? reject(error) : resolve(rows));
});

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function validId(value, label) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw fail(400, `${label} must be a positive integer.`);
  return id;
}

const normalizeStatus = (status) =>
  ["Processing", "Printing", "Quality Checking"].includes(status) ? "In Progress" : status;

async function legacyStatusStorage() {
  const table = await get("SELECT sql FROM sqlite_master WHERE type='table' AND name='job_orders'");
  return Boolean(table?.sql && /CHECK\s*\(\s*status\s+IN/i.test(table.sql) && !/'In Progress'/i.test(table.sql));
}

export async function listAdminOrders(query = {}) {
  const page = Number(query.page ?? 1);
  const limit = Number(query.limit ?? 20);
  if (!Number.isSafeInteger(page) || page < 1 ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw fail(400, "Page must be positive and limit must be between 1 and 100.");
  }
  const clauses = [];
  const params = [];
  if (query.status) {
    if (!ORDER_STATUSES.includes(query.status)) throw fail(400, "Choose a valid order status filter.");
    clauses.push(`(CASE WHEN job_orders.status IN ('Processing','Printing','Quality Checking')
      THEN 'In Progress' ELSE job_orders.status END) = ?`);
    params.push(query.status);
  }
  if (typeof query.search === "string" && query.search.trim()) {
    clauses.push("(job_orders.order_number LIKE ? OR users.name LIKE ? OR users.email LIKE ?)");
    const search = `%${query.search.trim().slice(0, 100)}%`;
    params.push(search, search, search);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const count = await get(
    `SELECT COUNT(*) AS total FROM job_orders JOIN users ON users.id = job_orders.customer_id ${where}`,
    params
  );
  const orders = await all(
    `SELECT job_orders.id, job_orders.order_number, job_orders.customer_id,
            job_orders.service_id, job_orders.file_name,
            job_orders.paper_size, job_orders.paper_type, job_orders.color_mode,
            job_orders.print_sides, job_orders.pages, job_orders.copies,
            job_orders.binding_type, job_orders.special_instructions,
            job_orders.preferred_pickup_date, job_orders.total_price,
            job_orders.assigned_staff_id, job_orders.production_progress,
            job_orders.production_note,
            CASE WHEN job_orders.status IN ('Processing','Printing','Quality Checking')
              THEN 'In Progress' ELSE job_orders.status END AS status,
            job_orders.payment_status, job_orders.claim_code,
            CASE WHEN EXISTS (
              SELECT 1 FROM claim_codes WHERE claim_codes.job_order_id = job_orders.id
            ) THEN 1 ELSE 0 END AS claim_code_issued,
            (SELECT notifications.status FROM notifications
             WHERE notifications.job_order_id = job_orders.id
               AND notifications.event_type = 'ready-for-pickup:' || job_orders.id
             ORDER BY notifications.id DESC LIMIT 1) AS ready_notification_status,
            job_orders.created_at, job_orders.cancelled_at,
            users.name AS customer_name, users.email AS customer_email,
            services.name AS service_name,
            staff.name AS assigned_staff_name
     FROM job_orders
     JOIN users ON users.id = job_orders.customer_id
     LEFT JOIN services ON services.id = job_orders.service_id
     LEFT JOIN users AS staff ON staff.id = job_orders.assigned_staff_id AND staff.role = 'staff'
     ${where}
     ORDER BY job_orders.created_at DESC, job_orders.id DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit]
  );
  const orderIds = orders.map((order) => order.id);
  const attachments = orderIds.length
    ? await all(
      `SELECT id, job_order_id, original_name, mime_type, size_bytes
       FROM uploaded_files WHERE job_order_id IN (${orderIds.map(() => "?").join(",")})
       ORDER BY id`,
      orderIds
    )
    : [];
  const attachmentsByOrder = new Map();
  for (const attachment of attachments) {
    if (!attachmentsByOrder.has(attachment.job_order_id)) {
      attachmentsByOrder.set(attachment.job_order_id, []);
    }
    attachmentsByOrder.get(attachment.job_order_id).push({
      id: attachment.id,
      original_name: attachment.original_name,
      mime_type: attachment.mime_type,
      size_bytes: attachment.size_bytes
    });
  }
  return {
    orders: orders.map((order) => ({
      ...order,
      attachments: attachmentsByOrder.get(order.id) || []
    })),
    pagination: { page, limit, total: count.total, pages: Math.ceil(count.total / limit) }
  };
}

export async function assignOrderToStaff(orderId, staffId) {
  const order = validId(orderId, "Order ID");
  let staff = null;
  if (staffId !== null) {
    staff = validId(staffId, "Staff ID");
    const account = await get(
      "SELECT id FROM users WHERE id = ? AND role = 'staff' AND is_active = 1",
      [staff]
    );
    if (!account) throw fail(400, "Choose an active Staff account.");
  }
  const current = await get("SELECT id, status FROM job_orders WHERE id = ?", [order]);
  if (!current) return null;
  const status = normalizeStatus(current.status);
  if (!["Approved", "In Progress"].includes(status)) {
    throw fail(409, "Orders can be assigned only after Admin approval and before completion.");
  }
  const result = await run(
    `UPDATE job_orders SET assigned_staff_id = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND status IN ('Approved', 'In Progress', 'Processing', 'Printing', 'Quality Checking')`,
    [staff, order]
  );
  if (!result.changes) throw fail(409, "The order changed before assignment; refresh and try again.");
  return get(
    `SELECT job_orders.id, job_orders.assigned_staff_id, job_orders.status,
            users.name AS assigned_staff_name
     FROM job_orders
     LEFT JOIN users ON users.id = job_orders.assigned_staff_id
     WHERE job_orders.id = ?`,
    [order]
  );
}

export async function getAdminOrderAttachment(orderId, attachmentId) {
  const order = validId(orderId, "Order ID");
  const attachment = validId(attachmentId, "Attachment ID");
  return get(
    `SELECT uploaded_files.original_name, uploaded_files.mime_type, uploaded_files.file_data
     FROM uploaded_files
     JOIN job_orders ON job_orders.id = uploaded_files.job_order_id
     WHERE job_orders.id = ? AND uploaded_files.id = ?`,
    [order, attachment]
  );
}

export async function changeOrderStatus(orderId, nextStatus, actorId, note = "") {
  const id = validId(orderId, "Order ID");
  const actor = validId(actorId, "Actor ID");
  if (typeof nextStatus !== "string" || !ORDER_STATUSES.includes(nextStatus)) {
    throw fail(400, "Choose a valid job-order status.");
  }
  if (typeof note !== "string" || note.length > 500) {
    throw fail(400, "Status note must be 500 characters or fewer.");
  }
  const current = await get("SELECT id, status FROM job_orders WHERE id = ?", [id]);
  if (!current) return null;
  const currentStatus = normalizeStatus(current.status);
  if (!transitions[currentStatus]?.includes(nextStatus)) {
    throw fail(409, `The order cannot move from ${currentStatus} to ${nextStatus}.`);
  }

  const storedStatus = nextStatus === "In Progress" && await legacyStatusStorage()
    ? "Processing"
    : nextStatus;
  await run(
    `UPDATE job_orders
     SET status = ?,
         cancelled_at = CASE WHEN ? = 'Cancelled' THEN CURRENT_TIMESTAMP ELSE cancelled_at END,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [storedStatus, nextStatus, id]
  );
  await run(
    `INSERT INTO order_status_history (job_order_id, previous_status, new_status, changed_by, note)
     VALUES (?, ?, ?, ?, ?)`,
    [id, currentStatus, nextStatus, actor, note.trim()]
  );
  const order = await get(
    "SELECT id, order_number, status, payment_status, claim_code, cancelled_at FROM job_orders WHERE id = ?",
    [id]
  );
  return { ...order, status: normalizeStatus(order.status) };
}

let readyNotificationQueue = Promise.resolve();

async function issueReadyClaimCodeAndNotifyOnce(orderId, actorId) {
  const id = validId(orderId, "Order ID");
  const actor = validId(actorId, "Actor ID");
  let transactionStarted = false;
  try {
    await run("BEGIN IMMEDIATE");
    transactionStarted = true;
    const order = await get(
      `SELECT job_orders.id, job_orders.status, job_orders.claim_code,
              job_orders.customer_id, users.email
       FROM job_orders JOIN users ON users.id = job_orders.customer_id
       WHERE job_orders.id = ?`,
      [id]
    );
    if (!order) throw fail(404, "Job order was not found.");
    if (normalizeStatus(order.status) !== "Ready for Pickup") {
      throw fail(409, "The order must be Ready for Pickup before issuing its claim code.");
    }
    const existingClaim = await get(
      "SELECT id FROM claim_codes WHERE job_order_id = ?",
      [id]
    );
    const existingNotification = await get(
      "SELECT id FROM notifications WHERE job_order_id = ? AND event_type = ?",
      [id, `ready-for-pickup:${id}`]
    );
    if (order.claim_code || existingClaim || existingNotification) {
      throw fail(409, "A claim code or ready notification has already been issued for this order.");
    }

    const claimCode = `PS-${randomBytes(6).toString("hex").toUpperCase()}`;
    const claimHash = createHash("sha256").update(claimCode).digest("hex");
    const qrPayload = `https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent(claimCode)}`;
    await run(
      `INSERT INTO claim_codes (job_order_id, code_hash, qr_payload)
       VALUES (?, ?, ?)`,
      [id, claimHash, qrPayload]
    );
    await run(
      "UPDATE job_orders SET claim_code = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
      [claimCode, id]
    );
    await run(
      `INSERT INTO notifications (user_id, job_order_id, channel, event_type, status)
       VALUES (?, ?, 'email', ?, 'queued')`,
      [order.customer_id, id, `ready-for-pickup:${id}`]
    );
    await run("COMMIT");
    transactionStarted = false;

    try {
      const delivery = await sendReadyEmail(order.email, claimCode);
      await run(
        `UPDATE notifications SET status = 'sent', sent_at = CURRENT_TIMESTAMP,
          provider_reference = ?, error_message = NULL
         WHERE job_order_id = ? AND event_type = ? AND status = 'queued'`,
        [delivery?.id || null, id, `ready-for-pickup:${id}`]
      );
    } catch (error) {
      await run(
        `UPDATE notifications SET status = 'failed', error_message = ?
         WHERE job_order_id = ? AND event_type = ? AND status = 'queued'`,
        [String(error.message || "Email delivery failed").slice(0, 500), id, `ready-for-pickup:${id}`]
      );
      throw error;
    }
    return { orderId: id, claimCode, notificationStatus: "sent" };
  } catch (error) {
    if (transactionStarted) await run("ROLLBACK").catch(() => {});
    throw error;
  }
}

export function issueReadyClaimCodeAndNotify(orderId, actorId) {
  const operation = readyNotificationQueue.then(
    () => issueReadyClaimCodeAndNotifyOnce(orderId, actorId)
  );
  readyNotificationQueue = operation.catch(() => {});
  return operation;
}
