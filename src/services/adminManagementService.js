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
  return error;
}

const settingDefinitions = {
  shop_name: { label: "Shop name", max: 120, fallback: "Print Shop" },
  contact_email: { label: "Contact email", max: 254, fallback: "" },
  pickup_notice: { label: "Pickup instructions", max: 500, fallback: "" },
  business_address: { label: "Business address", max: 250, fallback: "" }
};

export async function listAdminPayments({ status = "", page = 1, limit = 20 } = {}) {
  page = Number(page);
  limit = Number(limit);
  if (!Number.isSafeInteger(page) || page < 1 ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw fail(400, "Page must be positive and limit must be between 1 and 100.");
  }
  const allowed = ["Pending", "Succeeded", "Failed", "Cancelled"];
  if (status && !allowed.includes(status)) throw fail(400, "Choose a valid payment status.");
  const where = status ? "WHERE payments.status = $1" : "";
  const params = status ? [status] : [];
  const count = await get(
    `SELECT COUNT(*) AS total FROM payments ${where}`, params
  );
  const payments = await all(
    `SELECT payments.id, payments.job_order_id, payments.amount, payments.provider,
            payments.reference_no, payments.status, payments.created_at,
            payments.updated_at, job_orders.order_number, job_orders.payment_status,
            users.name AS customer_name, users.email AS customer_email
     FROM payments
     JOIN job_orders ON job_orders.id = payments.job_order_id
     JOIN users ON users.id = job_orders.customer_id
     ${where}
     ORDER BY payments.created_at DESC, payments.id DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, (page - 1) * limit]
  );
  return {
    payments,
    pagination: { page, limit, total: count.total, pages: Math.ceil(count.total / limit) }
  };
}

export async function confirmAdminPayment(paymentId, referenceNo) {
  const id = Number(paymentId);
  if (!Number.isSafeInteger(id) || id < 1) throw fail(400, "Payment ID must be a positive integer.");
  if (typeof referenceNo !== "string" || referenceNo.trim().length < 3 || referenceNo.trim().length > 100) {
    throw fail(400, "Enter a payment reference between 3 and 100 characters.");
  }
  const payment = await get(
    "SELECT id, job_order_id, status, provider FROM payments WHERE id = $1", [id]
  );
  if (!payment) return null;
  if (payment.status !== "Pending") throw fail(409, "Only pending payments can be confirmed.");
  if (payment.provider !== "manual") {
    throw fail(409, "Gateway payments can only be confirmed by their verified provider callback.");
  }

  const reference = referenceNo.trim();
  try {
    const updated = await run(
      `UPDATE payments SET status = 'Succeeded', reference_no = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 AND status = 'Pending'`,
      [reference, id]
    );
    if (!updated.rowCount) throw fail(409, "This payment was already updated.");
    await run(
      "UPDATE job_orders SET payment_status = 'Paid', updated_at = CURRENT_TIMESTAMP WHERE id = $1",
      [payment.job_order_id]
    );
  } catch (error) {
    if (error.code === "23505" || error.code === "SQLITE_CONSTRAINT") {
      throw fail(409, "That payment reference is already attached to another transaction.");
    }
    throw error;
  }
  return get(
    `SELECT payments.id, payments.job_order_id, payments.amount, payments.provider,
            payments.reference_no, payments.status, payments.updated_at,
            job_orders.order_number
     FROM payments JOIN job_orders ON job_orders.id = payments.job_order_id
     WHERE payments.id = $1`,
    [id]
  );
}

export function combineReportData({ period, from, to, summary, orderGroups, salesGroups, statusGroups, popularServices, importedRows, systemRecords, actualSales }) {
  const isoDate = (dateValue) => dateValue instanceof Date
    ? dateValue.toISOString().slice(0, 10) : String(dateValue).slice(0, 10);
  const periodForDate = (dateValue) => {
    const date = isoDate(dateValue);
    if (period === "daily") return date;
    const parsed = new Date(`${date}T00:00:00Z`);
    if (period === "yearly") return date.slice(0, 4);
    if (period === "monthly") return date.slice(0, 7);
    const day = parsed.getUTCDay() || 7;
    parsed.setUTCDate(parsed.getUTCDate() + 4 - day);
    const yearStart = new Date(Date.UTC(parsed.getUTCFullYear(), 0, 1));
    const week = Math.ceil((((parsed - yearStart) / 86400000) + 1) / 7);
    return `${parsed.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
  };
  const normalizePeriod = (value) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value);
  const normalizedSalesGroups = salesGroups.map((row) => ({ ...row, period: normalizePeriod(row.period) }));
  const mergedPeriods = new Map(orderGroups.map((row) => [normalizePeriod(row.period), {
    period: normalizePeriod(row.period), order_count: Number(row.order_count), imported_count: 0, imported_sales: 0
  }]));
  for (const row of importedRows) {
    const key = periodForDate(row.order_date);
    const group = mergedPeriods.get(key) || { period: key, order_count: 0, imported_count: 0, imported_sales: 0 };
    group.order_count += 1;
    group.imported_count += 1;
    mergedPeriods.set(key, group);
  }
  const mergedStatuses = new Map(statusGroups.map((row) => [row.status, Number(row.count)]));
  const importedStatusCounts = new Map();
  for (const row of importedRows) importedStatusCounts.set(row.status, (importedStatusCounts.get(row.status) || 0) + 1);
  for (const [status, count] of importedStatusCounts) mergedStatuses.set(status, (mergedStatuses.get(status) || 0) + count);
  const mergedServices = new Map(popularServices.map((row) => [row.service_name, Number(row.order_count)]));
  for (const row of importedRows) mergedServices.set(row.service_name, (mergedServices.get(row.service_name) || 0) + 1);
  const orderRecords = [
    ...systemRecords.map((row) => ({ ...row, order_date: isoDate(row.order_date), source: "System Order" })),
    ...importedRows.map((row) => ({ ...row, order_date: isoDate(row.order_date), source: "Imported" }))
  ].sort((a, b) => b.order_date.localeCompare(a.order_date) || a.order_number.localeCompare(b.order_number));
  const importedCompleted = importedStatusCounts.get("Completed") || 0;
  const importedCancelled = importedStatusCounts.get("Cancelled") || 0;
  const normalizedSummary = Object.fromEntries(Object.entries(summary).map(([key, value]) => [key, Number(value || 0)]));
  normalizedSummary.imported_orders = importedRows.length;
  normalizedSummary.imported_summary_sales = 0;
  normalizedSummary.total_orders += importedRows.length;
  normalizedSummary.completed_orders += importedCompleted;
  normalizedSummary.cancelled_orders += importedCancelled;
  const serviceGroups = [...mergedServices].map(([service_name, order_count]) => ({ service_name, order_count }))
    .sort((a, b) => b.order_count - a.order_count || a.service_name.localeCompare(b.service_name));
  return {
    period,
    filters: { from: from || null, to: to || null },
    summary: normalizedSummary,
    actualSalesTotal: Number(actualSales.total || 0),
    orderGroups: [...mergedPeriods.values()].sort((a, b) => b.period.localeCompare(a.period)),
    salesGroups: normalizedSalesGroups,
    statusGroups: [...mergedStatuses].map(([status, count]) => ({ status, count }))
      .sort((a, b) => b.count - a.count || a.status.localeCompare(b.status)),
    serviceGroups,
    popularServices: serviceGroups.slice(0, 10),
    orderRecords
  };
}

export function mergeTemporaryReportOrders(report, temporaryOrders = [], temporarySummaryRows = []) {
  if (!Array.isArray(temporaryOrders) || temporaryOrders.length > 1000) {
    throw fail(400, "Temporary report data must contain no more than 1,000 records.");
  }
  if (!Array.isArray(temporarySummaryRows) || temporarySummaryRows.length > 1000) {
    throw fail(400, "Temporary report summary data must contain no more than 1,000 rows.");
  }
  const from = report.filters?.from || null;
  const to = report.filters?.to || null;
  const normalizeDate = (value) => {
    const date = String(value ?? "").slice(0, 10);
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
    if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      throw fail(400, "Temporary report data contains an invalid order date.");
    }
    return date;
  };
  const rows = temporaryOrders.map((row) => {
    const orderNumber = String(row?.orderNumber ?? "").trim();
    const serviceName = String(row?.serviceName ?? "").trim();
    const status = String(row?.status ?? "").trim();
    const orderDate = normalizeDate(row?.orderDate);
    const amount = row?.amount === null || row?.amount === undefined ? null : Number(row.amount);
    if (!orderNumber || orderNumber.length > 120 ||
        !serviceName || serviceName.length > 160 ||
        !["Pending", "Approved", "In Progress", "Ready for Pickup", "Completed", "Cancelled", "Not Specified"].includes(status) ||
        (amount !== null && (!Number.isFinite(amount) || amount < 0 || amount > 9999999999.99))) {
      throw fail(400, "Temporary report data contains an invalid order record.");
    }
    return { ...row, orderNumber, orderDate, serviceName, status, amount, source: "Imported" };
  }).filter((row) => (!from || row.orderDate >= from) && (!to || row.orderDate <= to));
  const summaryRows = temporarySummaryRows.map((row) => {
    const period = String(row?.period ?? "").slice(0, 10);
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(period) ? new Date(`${period}T00:00:00Z`) : null;
    const orderCount = Number(row?.orderCount);
    const successfulSales = Number(row?.successfulSales);
    if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== period ||
        !Number.isSafeInteger(orderCount) || orderCount < 0 ||
        !Number.isFinite(successfulSales) || successfulSales < 0 || successfulSales > 9999999999.99) {
      throw fail(400, "Temporary imported report summary contains an invalid period, order count, or sales amount.");
    }
    return { period, orderCount, successfulSales };
  }).filter((row) => (!from || row.period >= from) && (!to || row.period <= to));

  const existingIds = new Set(report.orderRecords.map((row) => String(row.order_number).toLowerCase()));
  const seen = new Set();
  for (const row of rows) {
    const key = row.orderNumber.toLowerCase();
    if (existingIds.has(key) || seen.has(key)) {
      throw fail(400, "Temporary report data contains an Order ID that is already included in this report.");
    }
    seen.add(key);
  }

  const periodForDate = (date) => {
    if (report.period === "daily") return date;
    if (report.period === "yearly") return date.slice(0, 4);
    if (report.period === "monthly") return date.slice(0, 7);
    const parsed = new Date(`${date}T00:00:00Z`);
    const day = parsed.getUTCDay() || 7;
    parsed.setUTCDate(parsed.getUTCDate() + 4 - day);
    const yearStart = new Date(Date.UTC(parsed.getUTCFullYear(), 0, 1));
    const week = Math.ceil((((parsed - yearStart) / 86400000) + 1) / 7);
    return `${parsed.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
  };

  const groups = new Map(report.orderGroups.map((row) => [String(row.period), {
    ...row, imported_sales: Number(row.imported_sales || 0)
  }]));
  const statuses = new Map(report.statusGroups.map((row) => [row.status, Number(row.count)]));
  const services = new Map((report.serviceGroups || report.popularServices)
    .map((row) => [row.service_name, Number(row.order_count)]));
  let completed = 0;
  let cancelled = 0;
  for (const row of rows) {
    const key = periodForDate(row.orderDate);
    const group = groups.get(key) || { period: key, order_count: 0, imported_count: 0, imported_sales: 0 };
    group.order_count = Number(group.order_count) + 1;
    group.imported_count = Number(group.imported_count || 0) + 1;
    groups.set(key, group);
    statuses.set(row.status, (statuses.get(row.status) || 0) + 1);
    services.set(row.serviceName, (services.get(row.serviceName) || 0) + 1);
    if (row.status === "Completed") completed += 1;
    if (row.status === "Cancelled") cancelled += 1;
  }
  let importedSummaryOrderCount = 0;
  let importedSummarySales = 0;
  for (const row of summaryRows) {
    const key = periodForDate(row.period);
    const group = groups.get(key) || { period: key, order_count: 0, imported_count: 0, imported_sales: 0 };
    group.order_count = Number(group.order_count) + row.orderCount;
    group.imported_count = Number(group.imported_count || 0) + row.orderCount;
    group.imported_sales = Math.round((Number(group.imported_sales || 0) + row.successfulSales) * 100) / 100;
    groups.set(key, group);
    importedSummaryOrderCount += row.orderCount;
    importedSummarySales = Math.round((importedSummarySales + row.successfulSales) * 100) / 100;
  }
  const orderRecords = [
    ...report.orderRecords,
    ...rows.map((row) => ({
      order_number: row.orderNumber,
      order_date: row.orderDate,
      service_name: row.serviceName,
      status: row.status,
      amount: row.amount,
      source: "Imported",
      order_date_defaulted: Boolean(row.orderDateDefaulted),
      order_number_generated: Boolean(row.orderNumberGenerated)
    }))
  ].sort((a, b) => b.order_date.localeCompare(a.order_date) || a.order_number.localeCompare(b.order_number));

  const serviceGroups = [...services].map(([service_name, order_count]) => ({ service_name, order_count }))
    .sort((a, b) => b.order_count - a.order_count || a.service_name.localeCompare(b.service_name));
  return {
    ...report,
    summary: {
      ...report.summary,
      total_orders: report.summary.total_orders + rows.length + importedSummaryOrderCount,
      imported_orders: report.summary.imported_orders + rows.length + importedSummaryOrderCount,
      imported_summary_sales: Number(report.summary.imported_summary_sales || 0) + importedSummarySales,
      completed_orders: report.summary.completed_orders + completed,
      cancelled_orders: report.summary.cancelled_orders + cancelled
    },
    orderGroups: [...groups.values()].sort((a, b) => String(b.period).localeCompare(String(a.period))),
    statusGroups: [...statuses].map(([status, count]) => ({ status, count }))
      .sort((a, b) => b.count - a.count || a.status.localeCompare(b.status)),
    serviceGroups,
    popularServices: serviceGroups.slice(0, 10),
    orderRecords
  };
}

export async function getAdminReport({ period = "daily", from, to } = {}) {
  const periodExpression = {
    daily: "job_orders.created_at::date",
    weekly: `TO_CHAR(job_orders.created_at, 'IYYY-"W"IW')`,
    monthly: "TO_CHAR(job_orders.created_at, 'YYYY-MM')",
    yearly: "TO_CHAR(job_orders.created_at, 'YYYY')"
  }[period];
  if (!periodExpression) throw fail(400, "Period must be daily, weekly, monthly, or yearly.");
  for (const [label, date] of [["from", from], ["to", to]]) {
    if (date !== undefined && (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        Number.isNaN(Date.parse(`${date}T00:00:00Z`)))) {
      throw fail(400, `${label} must be a date in YYYY-MM-DD format.`);
    }
  }
  if (from && to && from > to) throw fail(400, "The from date must be on or before the to date.");
  const clauses = [];
  const params = [];
  if (from) { clauses.push(`job_orders.created_at::date >= $${params.length + 1}::date`); params.push(from); }
  if (to) { clauses.push(`job_orders.created_at::date <= $${params.length + 1}::date`); params.push(to); }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const importedWhere = [
    ...(from ? ["order_date >= $1::date"] : []),
    ...(to ? [`order_date <= $${from ? 2 : 1}::date`] : [])
  ];
  const importedParams = [from, to].filter(Boolean);
  const importedFilter = importedWhere.length ? `WHERE ${importedWhere.join(" AND ")}` : "";
  const [summary, orderGroups, salesGroups, statusGroups, popularServices, importedRows, systemRecords, actualSales] = await Promise.all([
    get(
      `SELECT COUNT(*) AS total_orders,
         SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) AS completed_orders,
         SUM(CASE WHEN status = 'Cancelled' THEN 1 ELSE 0 END) AS cancelled_orders,
         SUM(CASE WHEN payment_status = 'Paid' THEN 1 ELSE 0 END) AS paid_orders
       FROM job_orders ${where}`, params
    ),
    all(
      `SELECT ${periodExpression} AS period, COUNT(*) AS order_count
       FROM job_orders ${where} GROUP BY period ORDER BY period DESC`, params
    ),
    all(
      `SELECT ${periodExpression} AS period, COALESCE(SUM(payments.amount), 0) AS sales
       FROM payments JOIN job_orders ON job_orders.id = payments.job_order_id
       ${where}${where ? " AND" : " WHERE"} payments.status = 'Succeeded'
       GROUP BY period ORDER BY period DESC`, params
    ),
    all(
      `SELECT status, COUNT(*) AS count FROM job_orders ${where}
       GROUP BY status ORDER BY count DESC`, params
    ),
    all(
      `SELECT services.name AS service_name, COUNT(*) AS order_count
       FROM job_orders JOIN services ON services.id = job_orders.service_id
       ${where} GROUP BY services.id ORDER BY order_count DESC, service_name`, params
    ),
    all(
      `SELECT order_number, order_date, service_name, status, amount
       FROM imported_report_orders ${importedFilter}
       ORDER BY order_date DESC, order_number`, importedParams
    ),
    all(
      `SELECT job_orders.order_number, job_orders.created_at::date AS order_date,
              COALESCE(services.name, 'Service') AS service_name, job_orders.status,
              job_orders.total_price AS amount
       FROM job_orders LEFT JOIN services ON services.id = job_orders.service_id
       ${where} ORDER BY job_orders.created_at DESC, job_orders.id DESC`, params
    ),
    get(
      `SELECT COALESCE(SUM(payments.amount), 0) AS total
       FROM payments JOIN job_orders ON job_orders.id = payments.job_order_id
       ${where}${where ? " AND" : " WHERE"} payments.status = 'Succeeded'`, params
    )
  ]);
  return combineReportData({ period, from, to, summary, orderGroups, salesGroups, statusGroups, popularServices, importedRows, systemRecords, actualSales });
}

export async function getSystemSettings() {
  const rows = await all("SELECT setting_key, setting_value FROM system_settings");
  const values = Object.fromEntries(rows.map(({ setting_key, setting_value }) => [setting_key, setting_value]));
  return Object.fromEntries(
    Object.entries(settingDefinitions).map(([key, definition]) => [
      key, { label: definition.label, value: values[key] ?? definition.fallback }
    ])
  );
}

export async function updateSystemSettings(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length === 0) {
    throw fail(400, "Provide at least one setting to update.");
  }
  for (const [key, value] of Object.entries(input)) {
    const definition = settingDefinitions[key];
    if (!definition) throw fail(400, `The setting "${key}" cannot be changed here.`);
    if (typeof value !== "string" || value.trim().length > definition.max) {
      throw fail(400, `${definition.label} must be text no longer than ${definition.max} characters.`);
    }
    if (key === "contact_email" && value.trim() &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) {
      throw fail(400, "Enter a valid contact email address.");
    }
  }
  for (const [key, value] of Object.entries(input)) {
    await run(
      `INSERT INTO system_settings (setting_key, setting_value, updated_at)
       VALUES ($1, $2, CURRENT_TIMESTAMP)
       ON CONFLICT(setting_key) DO UPDATE SET
         setting_value = excluded.setting_value, updated_at = CURRENT_TIMESTAMP`,
      [key, value.trim()]
    );
  }
  return getSystemSettings();
}
