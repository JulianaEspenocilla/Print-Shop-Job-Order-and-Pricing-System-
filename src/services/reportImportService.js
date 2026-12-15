import { createHash, randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import db from "../db/database.js";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 1000;
const requiredHeaders = ["order id", "order date", "service", "status"];
const allowedStatuses = new Set([
  "Pending", "Approved", "In Progress", "Ready for Pickup", "Completed", "Cancelled"
]);
const pendingPreviews = new Map();
const PREVIEW_TTL_MS = 10 * 60 * 1000;

function digest(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export function parseCsv(text) {
  const rows = [];
  let row = [], value = "", quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { value += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else value += char;
    } else if (char === '"' && value.length === 0) quoted = true;
    else if (char === ",") { row.push(value); value = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(value); value = "";
      if (row.some((cell) => String(cell).trim() !== "")) rows.push(row);
      row = [];
    } else value += char;
  }
  if (quoted) throw fail(400, "CSV contains an unterminated quoted field.");
  row.push(value);
  if (row.some((cell) => String(cell).trim() !== "")) rows.push(row);
  return rows;
}

function normalizeDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const date = new Date(Date.UTC(1899, 11, 30) + value * 86400000);
    return date.toISOString().slice(0, 10);
  }
  const text = String(value ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "";
  const parsed = new Date(`${text}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text ? text : "";
}

export async function extractRows(buffer, filename) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw fail(400, "Choose a non-empty import file.");
  if (buffer.length > MAX_FILE_BYTES) throw fail(413, "Import files must be 5 MB or smaller.");
  const extension = String(filename || "").toLowerCase().split(".").pop();
  if (extension === "csv") {
    return parseCsv(buffer.toString("utf8").replace(/^\uFEFF/, ""));
  }
  if (extension !== "xlsx") throw fail(400, "Only .xlsx and .csv files are supported.");
  try {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const sheet = workbook.worksheets[0];
    if (!sheet) throw fail(400, "The workbook does not contain a worksheet.");
    const rows = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      rows.push(row.values.slice(1).map((cell) => {
        if (cell && typeof cell === "object" && "text" in cell) return cell.text;
        if (cell && typeof cell === "object" && "result" in cell) return cell.result;
        return cell;
      }));
    });
    return rows;
  } catch (error) {
    if (error.status) throw error;
    throw fail(400, "The Excel file could not be read. Please use a valid .xlsx workbook.");
  }
}

export function validateImportRows(rawRows, filename = "import.csv") {
  if (rawRows.length < 2) throw fail(400, "The file must contain a header row and at least one data row.");
  const headers = rawRows[0].map((value) => String(value ?? "").trim().toLowerCase());
  if (new Set(headers).size !== headers.length) throw fail(400, "The file contains duplicate column headers.");
  const missing = requiredHeaders.filter((header) => !headers.includes(header));
  if (missing.length) throw fail(400, `Missing required column(s): ${missing.join(", ")}.`);
  const indexes = Object.fromEntries(headers.map((header, index) => [header, index]));
  const dataRows = rawRows.slice(1);
  if (dataRows.length > MAX_ROWS) throw fail(413, `Import files may contain at most ${MAX_ROWS} data rows.`);

  const seen = new Set();
  const records = dataRows.map((cells, index) => {
    const rowNumber = index + 2;
    const orderNumber = String(cells[indexes["order id"]] ?? "").trim();
    const orderDate = normalizeDate(cells[indexes["order date"]]);
    const serviceName = String(cells[indexes.service] ?? "").trim();
    const status = String(cells[indexes.status] ?? "").trim();
    const amountText = indexes.amount === undefined ? "" : String(cells[indexes.amount] ?? "").trim();
    const errors = [];
    if (!orderNumber || orderNumber.length > 120) errors.push("Order ID is required and must be at most 120 characters.");
    if (!orderDate) errors.push("Order Date must use YYYY-MM-DD and be a valid date.");
    if (!serviceName || serviceName.length > 160) errors.push("Service is required and must be at most 160 characters.");
    if (!allowedStatuses.has(status)) errors.push("Status must match one of the system order statuses.");
    let amount = null;
    if (amountText !== "") {
      amount = Number(amountText.replace(/[$,]/g, ""));
      if (!Number.isFinite(amount) || amount < 0 || amount > 9999999999.99) {
        errors.push("Amount must be a valid non-negative number.");
        amount = null;
      }
    }
    const key = orderNumber.toLowerCase();
    if (key && seen.has(key)) errors.push("Duplicate Order ID in this file.");
    if (key) seen.add(key);
    return { rowNumber, orderNumber, orderDate, serviceName, status, amount, errors };
  }).filter((record) => record.orderNumber || record.errors.length);

  return {
    previewId: randomUUID(),
    filename: String(filename).slice(0, 255),
    records,
    validCount: records.filter((record) => record.errors.length === 0).length,
    rejectedCount: records.filter((record) => record.errors.length > 0).length
  };
}

export function markExistingOrderIds(preview, existingIds) {
  const existing = new Set(existingIds.map((id) => String(id).toLowerCase()));
  for (const record of preview.records) {
    if (record.orderNumber && existing.has(record.orderNumber.toLowerCase())) {
      record.errors.push("Order ID already exists in system or imported report records.");
    }
  }
  preview.validCount = preview.records.filter((record) => record.errors.length === 0).length;
  preview.rejectedCount = preview.records.filter((record) => record.errors.length > 0).length;
  return preview;
}

export async function inspectReportImport(buffer, filename) {
  const preview = validateImportRows(await extractRows(buffer, filename), filename);
  const ids = preview.records.filter((record) => record.orderNumber).map((record) => record.orderNumber);
  if (ids.length) {
    const actual = await db.all(
      "SELECT order_number FROM job_orders WHERE lower(order_number) = ANY($1::text[])",
      [ids.map((id) => id.toLowerCase())]
    );
    const imported = await db.all(
      "SELECT order_number FROM imported_report_orders WHERE lower(order_number) = ANY($1::text[])",
      [ids.map((id) => id.toLowerCase())]
    );
    markExistingOrderIds(preview, [...actual, ...imported].map((row) => row.order_number));
  }
  return preview;
}

export async function createReportImportPreview(buffer, filename, adminId) {
  const now = Date.now();
  for (const [token, preview] of pendingPreviews) {
    if (preview.expiresAt <= now) pendingPreviews.delete(token);
  }
  while (pendingPreviews.size >= 100) pendingPreviews.delete(pendingPreviews.keys().next().value);
  const preview = await inspectReportImport(buffer, filename);
  const previewToken = randomUUID();
  pendingPreviews.set(previewToken, {
    adminId: Number(adminId),
    filename: preview.filename,
    digest: digest(buffer),
    expiresAt: now + PREVIEW_TTL_MS
  });
  return { ...preview, previewToken };
}

export async function confirmReportImport(buffer, filename, adminId, previewToken) {
  const pending = pendingPreviews.get(String(previewToken || ""));
  if (!pending || pending.expiresAt <= Date.now() ||
      pending.adminId !== Number(adminId) || pending.filename !== String(filename).slice(0, 255) ||
      pending.digest !== digest(buffer)) {
    throw fail(409, "Preview is missing, expired, or does not match this file. Preview the file again before confirming.");
  }
  const preview = await inspectReportImport(buffer, filename);
  const valid = preview.records.filter((record) => record.errors.length === 0);
  if (!valid.length) {
    pendingPreviews.delete(String(previewToken));
    return { imported: 0, duplicates: preview.records.filter((r) => r.errors.some((e) => e.includes("Duplicate") || e.includes("already exists"))).length,
      rejected: preview.rejectedCount, errors: preview.records.filter((r) => r.errors.length).map(({ rowNumber, errors }) => ({ rowNumber, errors })) };
  }
  const client = await db.pool.connect();
  let inserted = 0;
  try {
    await client.query("BEGIN");
    const batch = await client.query(
      "INSERT INTO report_import_batches (imported_by, source_filename) VALUES ($1, $2) RETURNING id",
      [adminId, preview.filename]
    );
    for (const record of valid) {
      const result = await client.query(
        `INSERT INTO imported_report_orders
           (order_number, order_date, service_name, status, amount, batch_id, imported_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT DO NOTHING RETURNING id`,
        [record.orderNumber, record.orderDate, record.serviceName, record.status, record.amount,
          batch.rows[0].id, adminId]
      );
      if (result.rowCount) inserted += 1;
      else record.errors.push("Order ID was imported by another request; this row was not overwritten.");
    }
    if (inserted) await client.query("COMMIT");
    else await client.query("ROLLBACK");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  pendingPreviews.delete(String(previewToken));
  const duplicateCount = preview.records.filter((r) => r.errors.some((e) => e.includes("Duplicate") || e.includes("already exists") || e.includes("another request"))).length;
  return {
    imported: inserted,
    duplicates: duplicateCount,
    rejected: preview.records.filter((r) => r.errors.length && !r.errors.some((e) => e.includes("Duplicate") || e.includes("already exists") || e.includes("another request"))).length,
    errors: preview.records.filter((r) => r.errors.length).map(({ rowNumber, errors }) => ({ rowNumber, errors }))
  };
}
