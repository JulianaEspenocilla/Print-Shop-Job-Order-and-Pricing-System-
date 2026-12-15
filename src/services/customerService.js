import { randomUUID } from "node:crypto";
import db from "../db/database.js";

const run = (sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, function onRun(error, result) {
    if (error) reject(error);
    else resolve({ id: result.rows?.[0]?.id, rowCount: result.rowCount });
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
  throw error;
}

const normalizeOrderStatus = (status) =>
  ["Processing", "Printing", "Quality Checking"].includes(status) ? "In Progress" : status;

function positiveInteger(value, label, maximum) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    fail(400, `${label} must be a whole number from 1 to ${maximum}.`);
  }
}

function slug(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

function ruleMatches(key, selected) {
  const normalizedKey = slug(key);
  const aliases = new Set(selected);
  return aliases.has(normalizedKey);
}

function autoRuleAliases(input) {
  const aliases = new Set();
  if (input.colorMode === "Color") {
    ["color", "color_print", "color_printing"].forEach((key) => aliases.add(key));
  } else {
    ["blackwhite", "black_white", "black_and_white", "bw"].forEach((key) => aliases.add(key));
  }
  if (input.paperSize) {
    const size = slug(input.paperSize);
    [`size_${size}`, `paper_size_${size}`, size].forEach((key) => aliases.add(key));
  }
  if (input.paperType) {
    const paper = slug(input.paperType);
    [`paper_${paper}`, `paper_type_${paper}`, `type_${paper}`].forEach((key) => aliases.add(key));
  }
  if (input.printSides === "double") {
    ["double_sided", "duplex", "two_sided"].forEach((key) => aliases.add(key));
  }
  if (input.bindingType && input.bindingType !== "None") {
    const binding = slug(input.bindingType);
    [`binding_${binding}`, `finish_${binding}`, binding].forEach((key) => aliases.add(key));
  }
  return aliases;
}

function money(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function normalizePricingInput(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) input = {};
  positiveInteger(input.serviceId, "Printing service", Number.MAX_SAFE_INTEGER);
  positiveInteger(input.copies, "Copies", 10000);
  const selectedRuleMode = input.pricingRuleId !== undefined;
  if (selectedRuleMode) {
    positiveInteger(input.pricingRuleId, "Pricing option", Number.MAX_SAFE_INTEGER);
    if (input.pricingRuleIds !== undefined) fail(400, "Choose one pricing option.");
  }
  const pages = input.pages ?? 1;
  positiveInteger(pages, "Pages", 5000);
  if (!selectedRuleMode) {
    if (!["Color", "BlackWhite"].includes(input.colorMode)) {
      fail(400, "Choose Color or BlackWhite printing.");
    }
    if (!["single", "double"].includes(input.printSides)) {
      fail(400, "Choose single-sided or double-sided printing.");
    }
    if (typeof input.paperSize !== "string" || input.paperSize.trim().length < 1 || input.paperSize.trim().length > 60) {
      fail(400, "Choose a valid paper size.");
    }
    if (typeof input.paperType !== "string" || input.paperType.trim().length < 1 || input.paperType.trim().length > 60) {
      fail(400, "Choose a valid paper type.");
    }
    if (typeof (input.bindingType ?? "None") !== "string" || (input.bindingType ?? "None").length > 60) {
      fail(400, "Choose a valid finishing option.");
    }
  }
  if (input.pricingRuleIds !== undefined &&
      (!Array.isArray(input.pricingRuleIds) || input.pricingRuleIds.length > 30 ||
       input.pricingRuleIds.some((id) => !Number.isSafeInteger(id) || id < 1))) {
    fail(400, "Additional pricing selections must be valid rule IDs.");
  }
  return {
    ...input,
    pages,
    paperSize: selectedRuleMode ? "N/A" : input.paperSize.trim(),
    paperType: selectedRuleMode ? "N/A" : input.paperType.trim(),
    colorMode: selectedRuleMode ? "BlackWhite" : input.colorMode,
    printSides: selectedRuleMode ? "single" : input.printSides,
    bindingType: selectedRuleMode ? "None" : input.bindingType ?? "None",
    pricingRuleIds: [...new Set(input.pricingRuleIds || [])]
  };
}

export async function calculateEstimate(rawInput) {
  const input = normalizePricingInput(rawInput);
  const service = await get(
    `SELECT id, name, is_available
     FROM services WHERE id = $1 AND is_available = 1`,
    [input.serviceId]
  );
  if (!service) fail(404, "The selected printing service is unavailable.");

  const rules = await all(
    `SELECT id, rule_key, label, amount, calculation
     FROM pricing_rules WHERE service_id = $1 AND is_active = 1 ORDER BY id`,
    [service.id]
  );
  const autoAliases = autoRuleAliases(input);
  const selectedIds = new Set(input.pricingRuleIds);
  if (input.pricingRuleIds.length &&
      input.pricingRuleIds.some((id) => !rules.some((rule) => rule.id === id))) {
    fail(400, "One or more selected price add-ons are not available for this service.");
  }

  let applicable;
  if (input.pricingRuleId !== undefined) {
    const selectedRule = rules.find((rule) => rule.id === input.pricingRuleId);
    if (!selectedRule) fail(409, "The selected pricing option is no longer active for this service.");
    if (!["per_page", "per_copy", "flat"].includes(selectedRule.calculation)) {
      fail(409, "This pricing option has an unsupported charge basis. Ask the administrator to update it.");
    }
    if (selectedRule.calculation === "per_page" && rawInput.pages === undefined) {
      fail(400, "Pages per copy are required for this pricing option.");
    }
    applicable = [selectedRule];
  } else {
    applicable = rules.filter((rule) =>
      ruleMatches(rule.rule_key, autoAliases) || selectedIds.has(rule.id)
    );
  }
  if (!applicable.length) {
    fail(409, "No active pricing option applies to this selection. Choose an active option or contact the shop.");
  }
  let unitCost = 0;
  let flatCharges = 0;
  const breakdown = [];
  const multipliers = [];
  for (const rule of applicable) {
    if (rule.calculation === "multiplier") {
      multipliers.push(rule);
      continue;
    }
    let charge = Number(rule.amount);
    if (rule.calculation === "per_page") charge *= input.pages;
    if (rule.calculation === "flat") {
      flatCharges += charge;
      breakdown.push({
        label: rule.label,
        amount: money(charge),
        calculation: rule.calculation,
        appliesOnce: true
      });
    } else if (rule.calculation === "per_page" || rule.calculation === "per_copy") {
      unitCost += charge;
      breakdown.push({
        label: rule.label,
        amount: money(charge),
        calculation: rule.calculation
      });
    }
  }
  for (const rule of multipliers) {
    const before = unitCost;
    unitCost *= Number(rule.amount);
    breakdown.push({
      label: rule.label,
      amount: money(unitCost - before),
      calculation: rule.calculation,
      multiplier: Number(rule.amount)
    });
  }
  unitCost = money(unitCost);
  flatCharges = money(flatCharges);
  const copiesSubtotal = money(unitCost * input.copies);
  const total = money(copiesSubtotal + flatCharges);
  if (!Number.isFinite(total) || total > 1_000_000_000) fail(400, "The estimated order total is too large.");
  return {
    service: { id: service.id, name: service.name },
    pricingOption: input.pricingRuleId === undefined ? null : {
      id: applicable[0].id,
      ruleKey: applicable[0].rule_key,
      name: applicable[0].label,
      amount: Number(applicable[0].amount),
      calculation: applicable[0].calculation
    },
    specifications: {
      paperSize: input.paperSize,
      paperType: input.paperType,
      colorMode: input.colorMode,
      printSides: input.printSides,
      pages: input.pages,
      copies: input.copies,
      bindingType: input.bindingType
    },
    breakdown,
    unitCost,
    quantity: input.copies,
    copiesSubtotal,
    flatCharges,
    subtotal: total,
    total
  };
}

export async function createCustomerOrder(customerId, body = {}) {
  const quote = await calculateEstimate(body);
  if (body.expectedTotal !== undefined &&
      (typeof body.expectedTotal !== "number" || !Number.isFinite(body.expectedTotal) ||
       money(body.expectedTotal) !== quote.total)) {
    fail(409, "Pricing changed since the estimate was shown. Review the updated estimate and submit again.");
  }
  const instructions = body.specialInstructions ?? "";
  const pickupDate = body.preferredPickupDate ?? null;
  if (typeof instructions !== "string" || instructions.trim().length > 1000) {
    fail(400, "Special instructions must be 1,000 characters or fewer.");
  }
  if (pickupDate !== null &&
      (typeof pickupDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(pickupDate) ||
       Number.isNaN(Date.parse(`${pickupDate}T00:00:00Z`)))) {
    fail(400, "Preferred pickup date must use YYYY-MM-DD format.");
  }
  const fileName = body.fileName ?? null;
  if (fileName !== null && (typeof fileName !== "string" || fileName.length > 180)) {
    fail(400, "File name must be 180 characters or fewer.");
  }
  const orderNumber = `PS-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`;
  const specs = quote.specifications;
  const inserted = await run(
    `INSERT INTO job_orders
      (order_number, customer_id, service_id, file_name, paper_size, paper_type,
       color_mode, print_sides, pages, copies, binding_type, special_instructions,
       preferred_pickup_date, subtotal, total_price, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'Pending') RETURNING id`,
    [orderNumber, customerId, quote.service.id, fileName, specs.paperSize,
      specs.paperType, specs.colorMode, specs.printSides, specs.pages, specs.copies,
      specs.bindingType, instructions.trim(), pickupDate, quote.subtotal, quote.total]
  );
  await run(
    `INSERT INTO order_items
      (job_order_id, service_id, description, specifications_json, quantity, unit_price, line_total)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [inserted.id, quote.service.id, quote.service.name, JSON.stringify({
      ...specs,
      pricingRuleId: body.pricingRuleId ?? null,
      pricingRuleIds: body.pricingRuleIds || [],
      breakdown: quote.breakdown
    }), quote.quantity, quote.unitCost, quote.total]
  );
  await run(
    `INSERT INTO order_status_history(job_order_id, previous_status, new_status, changed_by, note)
     VALUES ($1, NULL, 'Pending', $2, 'Customer submitted job order') RETURNING id`,
    [inserted.id, customerId]
  );
  return {
    orderId: inserted.id,
    orderNumber,
    status: "Pending",
    pricing: quote
  };
}

export async function listCustomerOrders(customerId, query = {}) {
  const page = Number(query.page ?? 1);
  const limit = Number(query.limit ?? 10);
  if (!Number.isSafeInteger(page) || page < 1 ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    fail(400, "Page must be positive and limit must be between 1 and 100.");
  }
  const clauses = ["job_orders.customer_id = $1"];
  const params = [customerId];
  const statuses = ["Pending", "Approved", "In Progress", "Ready for Pickup", "Completed", "Cancelled"];
  if (query.status) {
    if (!statuses.includes(query.status)) fail(400, "Choose a valid order status filter.");
    clauses.push(`(CASE WHEN job_orders.status IN ('Processing','Printing','Quality Checking')
      THEN 'In Progress' ELSE job_orders.status END) = $2`);
    params.push(query.status);
  }
  if (typeof query.search === "string" && query.search.trim()) {
    const p = params.length + 1;
    clauses.push(`(job_orders.order_number LIKE $${p} OR services.name LIKE $${p + 1})`);
    const term = `%${query.search.trim().slice(0, 100)}%`;
    params.push(term, term);
  }
  const where = `WHERE ${clauses.join(" AND ")}`;
  const count = await get(
    `SELECT COUNT(*) AS total FROM job_orders
     LEFT JOIN services ON services.id = job_orders.service_id ${where}`,
    params
  );
  const orders = await all(
    `SELECT job_orders.id, job_orders.order_number,
            CASE WHEN job_orders.status IN ('Processing','Printing','Quality Checking')
              THEN 'In Progress' ELSE job_orders.status END AS status,
            job_orders.payment_status, job_orders.total_price, job_orders.created_at,
            job_orders.updated_at, job_orders.production_progress,
            job_orders.claim_code, services.name AS service_name,
            (SELECT COUNT(*) FROM uploaded_files WHERE job_order_id = job_orders.id) AS attachment_count
     FROM job_orders LEFT JOIN services ON services.id = job_orders.service_id
     ${where}
     ORDER BY job_orders.created_at DESC, job_orders.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, (page - 1) * limit]
  );
  return {
    orders: orders.map((order) => ({ ...order, status: normalizeOrderStatus(order.status) })),
    pagination: { page, limit, total: count.total, pages: Math.ceil(count.total / limit) }
  };
}

export async function cancelCustomerOrder(customerId, orderId) {
  const id = Number(orderId);
  if (!Number.isSafeInteger(id) || id < 1) fail(400, "Order ID must be a positive integer.");

  // The ownership and Pending checks are part of the UPDATE itself, so an
  // approval racing with this request cannot be overwritten by cancellation.
  const result = await run(
    `UPDATE job_orders
     SET status = 'Cancelled', cancelled_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND customer_id = $2 AND status = 'Pending'`,
    [id, customerId]
  );
  if (!result.rowCount) {
    const order = await get(
      "SELECT id, status FROM job_orders WHERE id = $1 AND customer_id = $2",
      [id, customerId]
    );
    if (!order) return null;
    fail(409, order.status === "Approved"
      ? "This order has already been approved and can no longer be cancelled."
      : `Only Pending orders can be cancelled. This order is ${order.status}.`);
  }

  await run(
    `INSERT INTO order_status_history
      (job_order_id, previous_status, new_status, changed_by, note)
     VALUES ($1, 'Pending', 'Cancelled', $2, 'Cancelled by customer before administrator approval') RETURNING id`,
    [id, customerId]
  );
  return get(
    `SELECT id, order_number, status, payment_status, cancelled_at
     FROM job_orders WHERE id = $1`,
    [id]
  );
}

export async function getCustomerOrderDetails(customerId, orderId) {
  const id = Number(orderId);
  if (!Number.isSafeInteger(id) || id < 1) fail(400, "Order ID must be a positive integer.");
  const order = await get(
    `SELECT job_orders.*,
            CASE WHEN job_orders.status IN ('Processing','Printing','Quality Checking')
              THEN 'In Progress' ELSE job_orders.status END AS current_status,
            services.name AS service_name
     FROM job_orders LEFT JOIN services ON services.id = job_orders.service_id
     WHERE job_orders.id = $1 AND job_orders.customer_id = $2`,
    [id, customerId]
  );
  if (!order) return null;
  order.status = normalizeOrderStatus(order.current_status);
  delete order.current_status;
  // Keep the response field for existing clients while never exposing internal Staff notes.
  order.production_note = "";
  const [items, history, payments, attachments, pickupSettings] = await Promise.all([
    all("SELECT description, specifications_json, quantity, unit_price, line_total FROM order_items WHERE job_order_id = $1 ORDER BY id", [id]),
    all(
      `SELECT previous_status, new_status, note, created_at
       FROM order_status_history WHERE job_order_id = $1 ORDER BY id`,
      [id]
    ),
    all(
      `SELECT amount, provider, reference_no, status, checkout_url, created_at
       FROM payments WHERE job_order_id = $1 ORDER BY id DESC`,
      [id]
    ),
    all(
      `SELECT id, original_name, mime_type, size_bytes, created_at
       FROM uploaded_files WHERE job_order_id = $1 ORDER BY id`,
      [id]
    ),
    all("SELECT setting_key, setting_value FROM system_settings WHERE setting_key IN ('pickup_notice', 'business_address')")
  ]);
  let claim = null;
  if (["Ready for Pickup", "Completed"].includes(order.status)) {
    const row = await get(
      "SELECT qr_payload, issued_at, redeemed_at FROM claim_codes WHERE job_order_id = $1",
      [id]
    );
    if (row) claim = { code: order.claim_code, qrPayload: row.qr_payload, issuedAt: row.issued_at, redeemedAt: row.redeemed_at };
  }
  return {
    order: {
      ...order,
      pricingBreakdown: items.map((item) => ({
        ...item,
        specifications: JSON.parse(item.specifications_json || "{}")
      })),
      statusHistory: history.map((entry) => ({
        ...entry,
        previous_status: entry.previous_status ? normalizeOrderStatus(entry.previous_status) : entry.previous_status,
        new_status: normalizeOrderStatus(entry.new_status)
      })),
      payments,
      attachments,
      claim,
      pickup_notice: pickupSettings.find((setting) => setting.setting_key === "pickup_notice")?.setting_value || "",
      business_address: pickupSettings.find((setting) => setting.setting_key === "business_address")?.setting_value || ""
    }
  };
}

const allowedMime = new Map([
  ["application/pdf", ".pdf"],
  ["image/png", ".png"],
  ["image/jpeg", ".jpg"]
]);

function verifyFileSignature(buffer, mimeType) {
  if (mimeType === "application/pdf") return buffer.subarray(0, 5).toString() === "%PDF-";
  if (mimeType === "image/png") return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mimeType === "image/jpeg") return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  return false;
}

export async function saveCustomerAttachment(customerId, orderId, file, originalName, mimeType) {
  const id = Number(orderId);
  if (!Number.isSafeInteger(id) || id < 1) fail(400, "Order ID must be a positive integer.");
  if (!Buffer.isBuffer(file) || file.length < 1 || file.length > 5 * 1024 * 1024) {
    fail(400, "Choose a file smaller than 5 MB.");
  }
  if (!allowedMime.has(mimeType) || !verifyFileSignature(file, mimeType)) {
    fail(400, "Upload a valid PDF, PNG, or JPEG file.");
  }
  if (typeof originalName !== "string" || !originalName.trim() || originalName.length > 180) {
    fail(400, "File name must be 1–180 characters.");
  }
  const order = await get(
    "SELECT id, status FROM job_orders WHERE id = $1 AND customer_id = $2",
    [id, customerId]
  );
  if (!order) return null;
  if (["Completed", "Cancelled"].includes(order.status)) {
    fail(409, "Attachments cannot be changed after an order is completed or cancelled.");
  }
  const usage = await get(
    `SELECT COUNT(*) AS count, COALESCE(SUM(size_bytes), 0) AS total_bytes
     FROM uploaded_files WHERE job_order_id = $1`,
    [id]
  );
  if (Number(usage.count) >= 5 ||
      Number(usage.total_bytes) + file.length > 20 * 1024 * 1024) {
    fail(409, "An order can have up to five attachments and 20 MB total.");
  }
  const safeName = originalName.replace(/[\\/\r\n\0]/g, "_").trim();
  const storageKey = `${randomUUID()}${allowedMime.get(mimeType)}`;
  const result = await run(
    `INSERT INTO uploaded_files
      (job_order_id, storage_key, original_name, mime_type, size_bytes, file_data)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [id, storageKey, safeName, mimeType, file.length, file]
  );
  await run(
    "UPDATE job_orders SET file_name = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2",
    [safeName, id]
  );
  return { id: result.id, originalName: safeName, mimeType, sizeBytes: file.length };
}

export async function getCustomerAttachment(customerId, attachmentId) {
  const id = Number(attachmentId);
  if (!Number.isSafeInteger(id) || id < 1) fail(400, "Attachment ID must be a positive integer.");
  return get(
    `SELECT uploaded_files.original_name, uploaded_files.mime_type, uploaded_files.file_data
     FROM uploaded_files JOIN job_orders ON job_orders.id = uploaded_files.job_order_id
     WHERE uploaded_files.id = $1 AND job_orders.customer_id = $2`,
    [id, customerId]
  );
}

export async function getCustomerDashboard(customerId) {
  const rows = await all(
    "SELECT status FROM job_orders WHERE customer_id = $1",
    [customerId]
  );
  const count = (status) => rows.filter((row) => normalizeOrderStatus(row.status) === status).length;
  return {
    totalOrders: rows.length,
    pendingOrders: count("Pending") + count("Approved"),
    processingOrders: count("In Progress"),
    readyOrders: count("Ready for Pickup"),
    completedOrders: count("Completed"),
    recentOrders: await all(
      `SELECT job_orders.id, job_orders.order_number,
              CASE WHEN job_orders.status IN ('Processing','Printing','Quality Checking')
                THEN 'In Progress' ELSE job_orders.status END AS status,
              job_orders.payment_status, job_orders.total_price,
              job_orders.created_at, services.name AS service_name
       FROM job_orders LEFT JOIN services ON services.id = job_orders.service_id
       WHERE job_orders.customer_id = $1
       ORDER BY job_orders.created_at DESC, job_orders.id DESC LIMIT 5`,
      [customerId]
    )
  };
}
