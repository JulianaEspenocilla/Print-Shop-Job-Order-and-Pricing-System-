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

function badRequest(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function parseJson(value, fallback = []) {
  try { return JSON.parse(value); } catch { return fallback; }
}

function serializeService(row) {
  return {
    ...row,
    sizes: parseJson(row.sizes_json),
    paperTypes: parseJson(row.paper_types_json),
    options: parseJson(row.options_json),
    basePrice: row.base_price,
    isAvailable: Boolean(row.is_available)
  };
}

function serializePricingRule(row) {
  return {
    id: row.id,
    serviceId: row.service_id,
    serviceName: row.service_name,
    ruleKey: row.rule_key,
    label: row.label,
    amount: row.amount,
    calculation: row.calculation,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function numericId(value, label) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw badRequest(`${label} must be a positive integer.`);
  return id;
}

export function validateService(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) input = {};
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const description = typeof input.description === "string" ? input.description.trim() : "";
  const sizes = input.sizes ?? [];
  const paperTypes = input.paperTypes ?? [];
  const options = input.options ?? [];
  const basePrice = input.basePrice;
  const isAvailable = input.isAvailable ?? true;

  if (name.length < 2 || name.length > 120) throw badRequest("Service name must be between 2 and 120 characters.");
  if (description.length > 1000) throw badRequest("Description must be 1,000 characters or fewer.");
  if (typeof basePrice !== "number" || !Number.isFinite(basePrice) || basePrice < 0 || basePrice > 1_000_000) {
    throw badRequest("Base price must be a non-negative number.");
  }
  for (const [label, list] of [["sizes", sizes], ["paperTypes", paperTypes], ["options", options]]) {
    if (!Array.isArray(list) || list.length > 30 ||
        list.some((value) => typeof value !== "string" || value.trim().length < 1 || value.length > 60)) {
      throw badRequest(`${label} must be a list of up to 30 text values (60 characters max each).`);
    }
  }
  if (typeof isAvailable !== "boolean") throw badRequest("Availability must be true or false.");
  return { name, description, sizes, paperTypes, options, basePrice, isAvailable };
}

export async function listServices({ includeUnavailable = false } = {}) {
  const rows = await all(
    `SELECT * FROM services ${includeUnavailable ? "" : "WHERE is_available = 1"} ORDER BY name`
  );
  return rows.map(serializeService);
}

export async function getService(id, { includeUnavailable = false } = {}) {
  id = numericId(id, "Service ID");
  const row = await get(
    `SELECT * FROM services WHERE id = $1 ${includeUnavailable ? "" : "AND is_available = 1"}`,
    [id]
  );
  return row ? serializeService(row) : null;
}

export async function createService(input) {
  const service = validateService(input);
  try {
    const result = await run(
      `INSERT INTO services
       (name, description, sizes_json, paper_types_json, options_json, base_price, is_available)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [service.name, service.description, JSON.stringify(service.sizes),
        JSON.stringify(service.paperTypes), JSON.stringify(service.options),
        service.basePrice, Number(service.isAvailable)]
    );
    return getService(result.id, { includeUnavailable: true });
  } catch (cause) {
    if (cause.code === "23505" ||
        (cause.code === "SQLITE_CONSTRAINT" && /services\.name/i.test(cause.message))) {
      const error = new Error("A service with this name already exists.");
      error.status = 409;
      throw error;
    }
    throw cause;
  }
}

export async function updateService(id, input) {
  id = numericId(id, "Service ID");
  const service = validateService(input);
  const current = await get("SELECT id FROM services WHERE id = $1", [id]);
  if (!current) return null;
  try {
    await run(
      `UPDATE services SET name = $1, description = $2, sizes_json = $3,
       paper_types_json = $4, options_json = $5, base_price = $6, is_available = $7,
       updated_at = CURRENT_TIMESTAMP WHERE id = $8`,
      [service.name, service.description, JSON.stringify(service.sizes),
        JSON.stringify(service.paperTypes), JSON.stringify(service.options),
        service.basePrice, Number(service.isAvailable), id]
    );
    return getService(id, { includeUnavailable: true });
  } catch (cause) {
    if (cause.code === "23505" ||
        (cause.code === "SQLITE_CONSTRAINT" && /services\.name/i.test(cause.message))) {
      const error = new Error("A service with this name already exists.");
      error.status = 409;
      throw error;
    }
    throw cause;
  }
}

export async function archiveService(id) {

    id = numericId(
        id,
        "Service ID"
    );

    const result =
        await run(
            "DELETE FROM services WHERE id = $1",
            [id]
        );

    return result.rowCount > 0;

}

export async function listPricingRules({ includeInactive = false } = {}) {
  const rows = await all(
    `SELECT pricing_rules.*, services.name AS service_name
     FROM pricing_rules JOIN services ON services.id = pricing_rules.service_id
     ${includeInactive ? "" : "WHERE pricing_rules.is_active = 1 AND services.is_available = 1"}
     ORDER BY services.name, pricing_rules.label`
  );
  return rows.map(serializePricingRule);
}

export function validatePricingRule(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) input = {};
  const { serviceId, ruleKey, label, amount, calculation = "flat", isActive = true } = input;
  if (!Number.isSafeInteger(serviceId) || serviceId < 1) throw badRequest("Choose a valid service.");
  if (typeof ruleKey !== "string" || !/^[a-z0-9_-]{2,60}$/.test(ruleKey)) {
    throw badRequest("Rule key must use 2–60 lowercase letters, numbers, hyphens, or underscores.");
  }
  if (typeof label !== "string" || label.trim().length < 2 || label.trim().length > 100) {
    throw badRequest("Rule label must be between 2 and 100 characters.");
  }
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0 || amount > 1_000_000) {
    throw badRequest("Rule amount must be a non-negative number.");
  }
  if (!["flat", "per_page", "per_copy", "multiplier"].includes(calculation)) {
    throw badRequest("Choose a supported pricing calculation.");
  }
  if (typeof isActive !== "boolean") throw badRequest("Rule availability must be true or false.");
  return { serviceId, ruleKey, label: label.trim(), amount, calculation, isActive };
}

export async function createPricingRule(input) {
  const rule = validatePricingRule(input);
  const service = await get("SELECT id FROM services WHERE id = $1", [rule.serviceId]);
  if (!service) {
    const error = new Error("The selected service does not exist.");
    error.status = 404;
    throw error;
  }
  try {
    const result = await run(
      `INSERT INTO pricing_rules (service_id, rule_key, label, amount, calculation, is_active)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [rule.serviceId, rule.ruleKey, rule.label, rule.amount, rule.calculation, Number(rule.isActive)]
    );
    const row = await get(
      `SELECT pricing_rules.*, services.name AS service_name
       FROM pricing_rules JOIN services ON services.id = pricing_rules.service_id
       WHERE pricing_rules.id = $1`,
      [result.id]
    );
    return serializePricingRule(row);
  } catch (cause) {
    if (cause.code === "23505" || cause.code === "SQLITE_CONSTRAINT") {
      const error = new Error("A pricing rule with this key already exists for that service.");
      error.status = 409;
      throw error;
    }
    throw cause;
  }
}

export async function updatePricingRule(id, input) {
  id = numericId(id, "Pricing rule ID");
  const rule = validatePricingRule(input);
  const service = await get("SELECT id FROM services WHERE id = $1", [rule.serviceId]);
  if (!service) {
    const error = new Error("The selected service does not exist.");
    error.status = 404;
    throw error;
  }
  try {
    const result = await run(
      `UPDATE pricing_rules SET service_id = $1, rule_key = $2, label = $3, amount = $4,
       calculation = $5, is_active = $6, updated_at = CURRENT_TIMESTAMP WHERE id = $7`,
      [rule.serviceId, rule.ruleKey, rule.label, rule.amount,
        rule.calculation, Number(rule.isActive), id]
    );
    if (!result.rowCount) return null;
    const row = await get(
      `SELECT pricing_rules.*, services.name AS service_name
       FROM pricing_rules JOIN services ON services.id = pricing_rules.service_id
       WHERE pricing_rules.id = $1`,
      [id]
    );
    return serializePricingRule(row);
  } catch (cause) {
    if (cause.code === "23505" || cause.code === "SQLITE_CONSTRAINT") {
      const error = new Error("A pricing rule with this key already exists for that service.");
      error.status = 409;
      throw error;
    }
    throw cause;
  }
}

export async function deletePricingRule(id) {
  id = numericId(id, "Pricing rule ID");
  const result = await run("DELETE FROM pricing_rules WHERE id = $1", [id]);
  return result.rowCount > 0;
}

export async function getAdminDashboard() {
  const orderedStatuses = [
    "Pending", "Approved", "In Progress", "Ready for Pickup", "Completed", "Cancelled"
  ];
  const statusRows = await all(
    `SELECT CASE WHEN status IN ('Processing','Printing','Quality Checking')
       THEN 'In Progress' ELSE status END AS status, COUNT(*) AS count
     FROM job_orders GROUP BY CASE WHEN status IN ('Processing','Printing','Quality Checking')
       THEN 'In Progress' ELSE status END`
  );
  const payments = await get(
    `SELECT
       COALESCE(SUM(CASE WHEN status = 'Succeeded' THEN amount ELSE 0 END), 0) AS sales,
       (SELECT COUNT(*) FROM job_orders WHERE payment_status != 'Paid') AS unpaid_count
     FROM payments`
  );
  const recentPayments = await all(
    `SELECT payments.id, payments.amount, payments.provider, payments.reference_no,
            payments.status, payments.created_at, job_orders.order_number,
            users.name AS customer_name
     FROM payments
     JOIN job_orders ON job_orders.id = payments.job_order_id
     JOIN users ON users.id = job_orders.customer_id
     ORDER BY payments.created_at DESC, payments.id DESC
     LIMIT 8`
  );
  const counts = Object.fromEntries(orderedStatuses.map((status) => [status, 0]));
  for (const { status, count } of statusRows) {
    counts[status] = Number(count);
  }
  const totalOrders = statusRows.reduce((sum, row) => sum + row.count, 0);
  return {
    orders: {
      total: totalOrders,
      pending: counts.Pending || 0,
      processing: counts["In Progress"] || 0,
      completed: counts.Completed || 0,
      cancelled: counts.Cancelled || 0,
      byStatus: counts
    },
    sales: Number(payments?.sales || 0),
    unpaidPayments: Number(payments?.unpaid_count || 0),
    recentPayments
  };
}
