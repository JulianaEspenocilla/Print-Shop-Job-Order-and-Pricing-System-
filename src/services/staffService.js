import db from "../db/database.js";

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

function positiveId(value, label) {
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

export async function listAssignedOrders(staffId, query = {}) {
  const page = Number(query.page ?? 1);
  const limit = Number(query.limit ?? 20);
  if (!Number.isSafeInteger(page) || page < 1 ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw fail(400, "Page must be positive and limit must be between 1 and 100.");
  }
  const id = positiveId(staffId, "Staff ID");
  const count = await get(
    "SELECT COUNT(*) AS total FROM job_orders WHERE assigned_staff_id = ?",
    [id]
  );
  const orders = await all(
    `SELECT job_orders.id, job_orders.order_number,
            job_orders.service_id, job_orders.file_name, job_orders.paper_size,
            job_orders.paper_type, job_orders.color_mode, job_orders.print_sides,
            job_orders.pages, job_orders.copies, job_orders.binding_type,
            job_orders.special_instructions, job_orders.preferred_pickup_date,
            CASE WHEN job_orders.status IN ('Processing','Printing','Quality Checking')
              THEN 'In Progress' ELSE job_orders.status END AS status,
            job_orders.created_at, job_orders.updated_at,
            users.name AS customer_name, services.name AS service_name
     FROM job_orders
     JOIN users ON users.id = job_orders.customer_id
     LEFT JOIN services ON services.id = job_orders.service_id
     WHERE job_orders.assigned_staff_id = ?
     ORDER BY job_orders.updated_at DESC, job_orders.id DESC
     LIMIT ? OFFSET ?`,
    [id, limit, (page - 1) * limit]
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
  const byOrder = new Map();
  for (const attachment of attachments) {
    if (!byOrder.has(attachment.job_order_id)) byOrder.set(attachment.job_order_id, []);
    byOrder.get(attachment.job_order_id).push({
      id: attachment.id,
      original_name: attachment.original_name,
      mime_type: attachment.mime_type,
      size_bytes: attachment.size_bytes
    });
  }
  return {
    orders: orders.map((order) => ({ ...order, attachments: byOrder.get(order.id) || [] })),
    pagination: { page, limit, total: count.total, pages: Math.ceil(count.total / limit) }
  };
}

export async function getAssignedOrder(staffId, orderId) {
  const staff = positiveId(staffId, "Staff ID");
  const order = positiveId(orderId, "Order ID");
  const record = await get(
    `SELECT job_orders.id, job_orders.order_number,
            job_orders.service_id, job_orders.file_name, job_orders.paper_size,
            job_orders.paper_type, job_orders.color_mode, job_orders.print_sides,
            job_orders.pages, job_orders.copies, job_orders.binding_type,
            job_orders.special_instructions, job_orders.preferred_pickup_date,
            CASE WHEN job_orders.status IN ('Processing','Printing','Quality Checking')
              THEN 'In Progress' ELSE job_orders.status END AS status,
            job_orders.created_at, job_orders.updated_at,
            users.name AS customer_name, services.name AS service_name
     FROM job_orders
     JOIN users ON users.id = job_orders.customer_id
     LEFT JOIN services ON services.id = job_orders.service_id
     WHERE job_orders.id = ? AND job_orders.assigned_staff_id = ?`,
    [order, staff]
  );
  if (!record) return null;
  record.status = normalizeStatus(record.status);
  record.attachments = await all(
    `SELECT id, original_name, mime_type, size_bytes
     FROM uploaded_files WHERE job_order_id = ? ORDER BY id`,
    [order]
  );
  return record;
}

export async function updateAssignedProduction(staffId, orderId, input = {}) {
  const staff = positiveId(staffId, "Staff ID");
  const order = positiveId(orderId, "Order ID");
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).length !== 1 || input.status !== "In Progress") {
    throw fail(400, "Staff can only move an assigned order to In Progress.");
  }
  const current = await get(
    `SELECT id, status FROM job_orders
     WHERE id = ? AND assigned_staff_id = ?`,
    [order, staff]
  );
  if (!current) return null;
  const currentStatus = normalizeStatus(current.status);
  if (currentStatus !== "Approved") {
    throw fail(409, "Only Approved orders can be moved to In Progress.");
  }

  const storedProgressStatus = await legacyStatusStorage()
    ? "Processing"
    : "In Progress";
  const result = await run(
    `UPDATE job_orders
     SET status = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND assigned_staff_id = ?
       AND status = 'Approved'`,
    [storedProgressStatus, order, staff]
  );
  if (!result.changes) {
    const stillAssigned = await get(
      "SELECT id FROM job_orders WHERE id = ? AND assigned_staff_id = ?",
      [order, staff]
    );
    if (!stillAssigned) return null;
    throw fail(409, "The production update could not be saved; refresh the assigned order and try again.");
  }

  if (currentStatus === "Approved") {
    await run(
      `INSERT INTO order_status_history
        (job_order_id, previous_status, new_status, changed_by, note)
       VALUES (?, 'Approved', 'In Progress', ?, '')`,
      [order, staff]
    );
  }
  return get(
    `SELECT id, order_number,
            CASE WHEN status IN ('Processing','Printing','Quality Checking')
              THEN 'In Progress' ELSE status END AS status,
            updated_at
     FROM job_orders WHERE id = ? AND assigned_staff_id = ?`,
    [order, staff]
  );
}

export async function markAssignedReadyForPickup(staffId, orderId) {
  const staff = positiveId(staffId, "Staff ID");
  const order = positiveId(orderId, "Order ID");
  const current = await get(
    "SELECT id, status FROM job_orders WHERE id = ? AND assigned_staff_id = ?",
    [order, staff]
  );
  if (!current) return null;
  const currentStatus = normalizeStatus(current.status);
  if (currentStatus !== "In Progress") {
    throw fail(409, "Only assigned In Progress orders can be marked Ready for Pickup.");
  }

  const result = await run(
    `UPDATE job_orders SET status = 'Ready for Pickup', updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND assigned_staff_id = ?
       AND status IN ('In Progress', 'Processing', 'Printing', 'Quality Checking')`,
    [order, staff]
  );
  if (!result.changes) {
    const stillAssigned = await get(
      "SELECT id FROM job_orders WHERE id = ? AND assigned_staff_id = ?",
      [order, staff]
    );
    if (!stillAssigned) return null;
    throw fail(409, "The order changed before it could be marked ready; refresh and try again.");
  }

  await run(
    `INSERT INTO order_status_history
      (job_order_id, previous_status, new_status, changed_by, note)
     VALUES (?, 'In Progress', 'Ready for Pickup', ?, '')`,
    [order, staff]
  );
  return get(
    `SELECT id, order_number, status, updated_at
     FROM job_orders WHERE id = ? AND assigned_staff_id = ?`,
    [order, staff]
  );
}

export async function getAssignedAttachment(staffId, orderId, attachmentId) {
  const staff = positiveId(staffId, "Staff ID");
  const order = positiveId(orderId, "Order ID");
  const attachment = positiveId(attachmentId, "Attachment ID");
  return get(
    `SELECT uploaded_files.original_name, uploaded_files.mime_type, uploaded_files.file_data
     FROM uploaded_files
     JOIN job_orders ON job_orders.id = uploaded_files.job_order_id
     WHERE job_orders.id = ? AND job_orders.assigned_staff_id = ?
       AND uploaded_files.id = ?`,
    [order, staff, attachment]
  );
}
