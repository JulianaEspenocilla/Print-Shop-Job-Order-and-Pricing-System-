import { createHash, randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import db from "../db/database.js";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 1000;
const MAX_XLSX_ENTRIES = 100;
const MAX_XLSX_UNCOMPRESSED_BYTES = 20 * 1024 * 1024;
const MAX_XLSX_ENTRY_BYTES = 10 * 1024 * 1024;
const aliases = {
  orderNumber: ["order id", "order number", "order no", "reference", "reference number", "reference no"],
  orderDate: ["order date", "date", "created date", "created at"],
  serviceName: ["service", "product", "product name", "item", "item name"],
  status: ["status", "order status"],
  amount: ["amount", "amount not payment revenue", "total", "grand total", "price", "selling price"]
};
const fieldLabels = {
  orderNumber: "Order ID",
  orderDate: "Order Date",
  serviceName: "Service",
  status: "Status",
  amount: "Amount"
};
const allowedStatuses = new Set([
  "Pending", "Approved", "In Progress", "Ready for Pickup", "Completed", "Cancelled"
]);
const statusByNormalizedValue = new Map([...allowedStatuses].map((status) => [
  status.toLowerCase().replace(/\s+/g, " "), status
]));
const pendingPreviews = new Map();
const PREVIEW_TTL_MS = 10 * 60 * 1000;
const all = (sql, params) => new Promise((resolve, reject) => {
  db.all(sql, params, (error, rows) => error ? reject(error) : resolve(rows));
});

function digest(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function validateXlsxArchive(buffer) {
  const minimum = Math.max(0, buffer.length - 65_557);
  let eocd = -1;
  for (let offset = buffer.length - 22; offset >= minimum; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) { eocd = offset; break; }
  }
  if (eocd < 0) throw fail(400, "The Excel file is not a valid .xlsx archive.");
  const entries = buffer.readUInt16LE(eocd + 10);
  const directorySize = buffer.readUInt32LE(eocd + 12);
  const directoryOffset = buffer.readUInt32LE(eocd + 16);
  if (entries === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw fail(413, "This Excel workbook uses an unsupported archive format.");
  }
  if (entries > MAX_XLSX_ENTRIES || directoryOffset + directorySize > eocd) {
    throw fail(413, "The Excel workbook contains too many or invalid archive entries.");
  }

  let offset = directoryOffset;
  let totalUncompressed = 0;
  for (let index = 0; index < entries; index += 1) {
    if (offset + 46 > directoryOffset + directorySize ||
        buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw fail(400, "The Excel workbook archive is malformed.");
    }
    const flags = buffer.readUInt16LE(offset + 8);
    const compressed = buffer.readUInt32LE(offset + 20);
    const uncompressed = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    if ((flags & 1) || compressed === 0xffffffff || uncompressed === 0xffffffff) {
      throw fail(400, "Encrypted and ZIP64 Excel workbooks are not supported.");
    }
    if (uncompressed > MAX_XLSX_ENTRY_BYTES) {
      throw fail(413, "An Excel workbook component exceeds the allowed expanded size.");
    }
    totalUncompressed += uncompressed;
    if (totalUncompressed > MAX_XLSX_UNCOMPRESSED_BYTES) {
      throw fail(413, "The Excel workbook expands beyond the allowed size.");
    }
    if (uncompressed > 0 && (compressed === 0 || uncompressed / compressed > 150)) {
      throw fail(413, "The Excel workbook has an unsafe compression ratio.");
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  if (offset > directoryOffset + directorySize) throw fail(400, "The Excel workbook archive is malformed.");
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
  const iso = text.match(/^(\d{4}-\d{2}-\d{2})(?:[T\s].*)?$/);
  if (iso) {
    const parsed = new Date(`${iso[1]}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso[1] ? iso[1] : "";
  }
  const common = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (common) {
    const [, monthText, dayText, yearText] = common;
    const date = new Date(Date.UTC(Number(yearText), Number(monthText) - 1, Number(dayText)));
    return date.getUTCFullYear() === Number(yearText) &&
      date.getUTCMonth() === Number(monthText) - 1 &&
      date.getUTCDate() === Number(dayText)
      ? date.toISOString().slice(0, 10) : "";
  }
  return "";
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
    validateXlsxArchive(buffer);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    if (!workbook.worksheets.length) throw fail(400, "The workbook does not contain a worksheet.");
    const sheets = workbook.worksheets.map((sheet) => {
      if (sheet.rowCount > MAX_ROWS + 15 || sheet.columnCount > 100) {
        throw fail(413, "The Excel worksheet exceeds the allowed row or column limits.");
      }
      const rows = [];
      sheet.eachRow({ includeEmpty: true }, (row) => {
        rows.push(row.values.slice(1).map((cell) => {
          if (cell && typeof cell === "object" && "text" in cell) return cell.text;
          if (cell && typeof cell === "object" && "result" in cell) return cell.result;
          return cell;
        }));
      });
      return rows;
    });
    // Report exports put summary sheets first; choose the worksheet that most
    // closely resembles an order table instead of blindly reading worksheet 1.
    const scoreSheet = (rows) => rows.slice(0, 15).reduce((best, row) => {
      const score = new Set(row.map(normalizeHeader).flatMap((header) =>
        Object.entries(aliases).filter(([, names]) => names.includes(header)).map(([field]) => field)
      )).size;
      return Math.max(best, score);
    }, 0);
    return sheets.reduce((best, rows) => scoreSheet(rows) > scoreSheet(best) ? rows : best, sheets[0]);
  } catch (error) {
    if (error.status) throw error;
    throw fail(400, "The Excel file could not be read. Please use a valid .xlsx workbook.");
  }
}

function normalizeHeader(value) {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

function normalizeOrderId(value) {
  return String(value ?? "").trim().toLowerCase();
}

function countRecords(preview) {
  preview.validCount = preview.records.filter((record) => record.errors.length === 0).length;
  preview.rejectedCount = preview.records.filter((record) => record.errors.length > 0).length;
  return preview;
}

export function validateImportRows(rawRows, filename = "import.csv", mapping = {}) {
  if (rawRows.length < 2) throw fail(400, "The file must contain a header row and at least one order record.");
  let headerRowIndex = -1;
  let selectedHeaders = [];
  let highestScore = 0;
  for (let rowIndex = 0; rowIndex < Math.min(rawRows.length - 1, 15); rowIndex += 1) {
    const headers = rawRows[rowIndex].map((value, index) => ({
      index, label: String(value ?? "").trim(), normalized: normalizeHeader(value)
    }));
    const score = new Set(headers.flatMap(({ normalized }) =>
      Object.entries(aliases).filter(([, names]) => names.includes(normalized)).map(([field]) => field)
    )).size;
    if (score > highestScore) {
      highestScore = score;
      headerRowIndex = rowIndex;
      selectedHeaders = headers;
    }
  }
  if (headerRowIndex < 0) {
    headerRowIndex = rawRows.findIndex((row) => row.some((value) => String(value ?? "").trim() !== ""));
    if (headerRowIndex < 0 || headerRowIndex >= rawRows.length - 1) {
      throw fail(400, "Could not find a header row followed by order records.");
    }
    selectedHeaders = rawRows[headerRowIndex].map((value, index) => ({
      index, label: String(value ?? "").trim(), normalized: normalizeHeader(value)
    }));
  }

  const requiresManualMapping = highestScore === 0;
  const manualFields = new Set();
  const candidates = Object.fromEntries(Object.entries(aliases).map(([field, names]) => [
    field,
    (() => {
      const matches = selectedHeaders.filter((header) => names.includes(header.normalized));
      if (requiresManualMapping || (field === "orderNumber" && matches.length === 0)) {
        manualFields.add(field);
        return selectedHeaders.filter((header) => header.label);
      }
      return matches;
    })()
  ]));
  const indexes = {};
  const mappingOptions = [];
  for (const [field, options] of Object.entries(candidates)) {
    if (manualFields.has(field)) {
      if (!Object.prototype.hasOwnProperty.call(mapping, field)) {
        mappingOptions.push({
          field,
          label: fieldLabels[field],
          manual: true,
          candidates: options.map(({ index, label }) => ({
            index,
            header: label || `Column ${index + 1}`,
            samples: rawRows.slice(headerRowIndex + 1, headerRowIndex + 4)
              .map((row) => String(row[index] ?? "").trim()).filter(Boolean)
          }))
        });
        continue;
      }
      const selectedIndex = mapping[field] === null ? null : Number(mapping[field]);
      if (selectedIndex !== null && !options.some((option) => option.index === selectedIndex)) {
        throw fail(400, `Choose one of the detected columns for ${fieldLabels[field]}.`);
      }
      if (selectedIndex !== null) indexes[field] = selectedIndex;
      continue;
    }
    if (!options.length) continue;
    if (options.length === 1) {
      indexes[field] = options[0].index;
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(mapping, field)) {
      mappingOptions.push({
        field,
        label: fieldLabels[field],
        manual: requiresManualMapping,
        candidates: options.map(({ index, label }) => ({
          index,
          header: label || `Column ${index + 1}`,
          samples: rawRows.slice(headerRowIndex + 1, headerRowIndex + 4)
            .map((row) => String(row[index] ?? "").trim()).filter(Boolean)
        }))
      });
      continue;
    }
    const selectedIndex = mapping[field] === null ? null : Number(mapping[field]);
    if (selectedIndex !== null && !options.some((option) => option.index === selectedIndex)) {
      throw fail(400, `Choose one of the detected columns for ${fieldLabels[field]}.`);
    }
    if (selectedIndex !== null) indexes[field] = selectedIndex;
  }

  const base = {
    previewId: randomUUID(),
    filename: String(filename).slice(0, 255),
    headerRow: headerRowIndex + 1,
    detectedColumns: Object.fromEntries(Object.entries(indexes).map(([field, index]) => [
      field, selectedHeaders[index]?.label || `Column ${index + 1}`
    ])),
    mappingRequired: mappingOptions.length > 0,
    mappingOptions,
    records: []
  };
  if (mappingOptions.length) return { ...base, validCount: 0, rejectedCount: 0 };

  const dataRows = rawRows.slice(headerRowIndex + 1)
    .map((cells, offset) => ({ cells, rowNumber: headerRowIndex + offset + 2 }))
    .filter(({ cells }) => cells.some((value) => String(value ?? "").trim() !== ""));
  if (dataRows.length > MAX_ROWS) throw fail(413, `Import files may contain at most ${MAX_ROWS} non-empty data rows.`);

  const importDate = new Date().toISOString().slice(0, 10);
  const seen = new Set();
  const records = dataRows.map(({ cells, rowNumber }) => {
    const orderNumber = indexes.orderNumber === undefined
      ? "" : String(cells[indexes.orderNumber] ?? "").trim();
    const dateText = indexes.orderDate === undefined ? "" : cells[indexes.orderDate];
    const orderDate = normalizeDate(dateText) || (String(dateText ?? "").trim() ? "" : importDate);
    const orderDateDefaulted = !String(dateText ?? "").trim();
    const suppliedService = indexes.serviceName === undefined
      ? "" : String(cells[indexes.serviceName] ?? "").trim();
    const serviceName = suppliedService || "Not Specified";
    const rawStatus = indexes.status === undefined ? "" : String(cells[indexes.status] ?? "").trim();
    const status = rawStatus
      ? statusByNormalizedValue.get(rawStatus.toLowerCase().replace(/\s+/g, " ")) || rawStatus
      : "Not Specified";
    const amountText = indexes.amount === undefined ? "" : String(cells[indexes.amount] ?? "").trim();
    const errors = [];
    const warnings = [];
    if (!orderNumber) errors.push("Order ID is required; no ID was generated.");
    else if (orderNumber.length > 120) errors.push("Order ID must be at most 120 characters.");
    if (!orderDate) errors.push("Order Date is not a valid date.");
    if (serviceName.length > 160) errors.push("Service must be at most 160 characters.");
    if (rawStatus && !allowedStatuses.has(status)) errors.push("Status does not match a supported system order status.");
    let amount = null;
    if (amountText !== "") {
      amount = Number(amountText.replace(/[$,₱\s]/g, ""));
      if (!Number.isFinite(amount) || amount < 0 || amount > 9999999999.99) {
        errors.push("Amount must be a valid non-negative number.");
        amount = null;
      }
    }
    if (orderDateDefaulted) warnings.push(`Order Date defaulted to the import date (${importDate}).`);
    if (!suppliedService) warnings.push("Service was not provided.");
    if (!rawStatus) warnings.push("Status was not provided.");
    const key = normalizeOrderId(orderNumber);
    if (key && seen.has(key)) errors.push("Duplicate Order ID in this file.");
    if (key) seen.add(key);
    return {
      rowNumber, orderNumber, orderDate, orderDateDefaulted,
      serviceName, status, amount, errors, warnings, source: "Imported"
    };
  });
  return countRecords({ ...base, mappingRequired: false, records });
}

export function markExistingOrderIds(preview, existingIds) {
  const existing = new Set(existingIds.map(normalizeOrderId));
  for (const record of preview.records) {
    if (record.orderNumber && existing.has(normalizeOrderId(record.orderNumber)) &&
        !record.errors.some((error) => error.includes("Duplicate Order ID") || error.includes("already exists"))) {
      record.errors.push("Order ID already exists in system or imported report records.");
    }
  }
  return countRecords(preview);
}

function duplicateRecord(record) {
  return record.errors.some((error) =>
    error.includes("Duplicate Order ID") || error.includes("already exists") || error.includes("another request")
  );
}

function mappingFingerprint(mapping, temporaryOrderIds) {
  const normalizedMapping = Object.fromEntries(Object.entries(mapping || {}).sort(([a], [b]) => a.localeCompare(b)));
  const normalizedIds = [...new Set((temporaryOrderIds || []).map((id) => String(id).toLowerCase()))].sort();
  return JSON.stringify({ mapping: normalizedMapping, temporaryOrderIds: normalizedIds });
}

export async function inspectReportImport(buffer, filename, mapping = {}, temporaryOrderIds = []) {
  const preview = validateImportRows(await extractRows(buffer, filename), filename, mapping);
  if (preview.mappingRequired) return preview;
  const ids = preview.records.filter((record) => record.orderNumber).map((record) => record.orderNumber);
  if (ids.length) {
    const actual = await all(
      "SELECT order_number FROM job_orders WHERE lower(btrim(order_number)) = ANY($1::text[])",
      [ids.map(normalizeOrderId)]
    );
    const imported = await all(
      "SELECT order_number FROM imported_report_orders WHERE lower(btrim(order_number)) = ANY($1::text[])",
      [ids.map(normalizeOrderId)]
    );
    markExistingOrderIds(preview, [...actual, ...imported].map((row) => row.order_number));
  }
  if (temporaryOrderIds.length) markExistingOrderIds(preview, temporaryOrderIds);
  return preview;
}

export async function createReportImportPreview(buffer, filename, adminId, mapping = {}, temporaryOrderIds = []) {
  const now = Date.now();
  for (const [token, preview] of pendingPreviews) {
    if (preview.expiresAt <= now) pendingPreviews.delete(token);
  }
  while (pendingPreviews.size >= 100) pendingPreviews.delete(pendingPreviews.keys().next().value);
  const preview = await inspectReportImport(buffer, filename, mapping, temporaryOrderIds);
  const previewToken = randomUUID();
  pendingPreviews.set(previewToken, {
    adminId: Number(adminId),
    filename: preview.filename,
    digest: digest(buffer),
    mappingFingerprint: mappingFingerprint(mapping, temporaryOrderIds),
    expiresAt: now + PREVIEW_TTL_MS
  });
  return { ...preview, previewToken };
}

export async function confirmReportImport(buffer, filename, adminId, previewToken, mapping = {}, temporaryOrderIds = []) {
  const pending = pendingPreviews.get(String(previewToken || ""));
  if (!pending || pending.expiresAt <= Date.now() ||
      pending.adminId !== Number(adminId) || pending.filename !== String(filename).slice(0, 255) ||
      pending.digest !== digest(buffer) ||
      pending.mappingFingerprint !== mappingFingerprint(mapping, temporaryOrderIds)) {
    throw fail(409, "Preview is missing, expired, or does not match this file and column selection. Preview the file again before confirming.");
  }
  const preview = await inspectReportImport(buffer, filename, mapping, temporaryOrderIds);
  const valid = preview.records.filter((record) => record.errors.length === 0);
  pendingPreviews.delete(String(previewToken));
  const duplicateCount = preview.records.filter(duplicateRecord).length;
  return {
    imported: valid.length,
    duplicates: duplicateCount,
    rejected: preview.records.filter((record) => record.errors.length && !duplicateRecord(record)).length,
    records: valid,
    errors: preview.records.filter((record) => record.errors.length).map(({ rowNumber, errors }) => ({ rowNumber, errors }))
  };
}
