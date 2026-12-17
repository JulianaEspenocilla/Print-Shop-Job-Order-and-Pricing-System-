import {
  confirmAdminPayment,
  getAdminReport,
  mergeTemporaryReportOrders,
  getSystemSettings,
  listAdminPayments,
  updateSystemSettings
} from "../services/adminManagementService.js";
import { confirmReportImport, createReportImportPreview } from "../services/reportImportService.js";
import { createExcelReport, createPdfReport } from "../services/reportExportService.js";

export async function getPayments(req, res) {
  return res.status(200).json(await listAdminPayments(req.query));
}

export async function confirmPayment(req, res) {
  const payment = await confirmAdminPayment(req.params.id, req.body?.referenceNo);
  if (!payment) return res.status(404).json({ error: "Payment record was not found." });
  return res.status(200).json({ payment });
}

export async function getReport(req, res) {
  return res.status(200).json(await getAdminReport(req.query));
}

export async function getReportWithTemporaryOrders(req, res) {
  const report = await getAdminReport(req.query);
  return res.status(200).json(mergeTemporaryReportOrders(
    report, req.body?.temporaryOrders || [], req.body?.temporarySummaryRows || []
  ));
}

export async function exportExcelReport(req, res) {
  const baseReport = await getAdminReport(req.query);
  const report = mergeTemporaryReportOrders(
    baseReport, req.body?.temporaryOrders || [], req.body?.temporarySummaryRows || []
  );
  const buffer = await createExcelReport(report);
  const reportMonth = report.filters.from?.slice(0, 7) || report.filters.to?.slice(0, 7) ||
    new Date().toISOString().slice(0, 7);
  res.set({
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="Jushera_Sales_Report_${reportMonth}.xlsx"`
  });
  return res.status(200).send(Buffer.from(buffer));
}

export async function exportPdfReport(req, res) {
  const baseReport = await getAdminReport(req.query);
  const report = mergeTemporaryReportOrders(
    baseReport, req.body?.temporaryOrders || [], req.body?.temporarySummaryRows || []
  );
  const buffer = await createPdfReport(report);
  res.set({
    "Content-Type": "application/pdf",
    "Content-Disposition": `attachment; filename="jushera-${report.period}-report.pdf"`
  });
  return res.status(200).send(buffer);
}

function uploadedFilename(req) {
  const filename = String(req.get("x-file-name") || "");
  try { return decodeURIComponent(filename); } catch { return filename; }
}

function requestedColumnMapping(req) {
  const raw = String(req.get("x-column-mapping") || "{}");
  if (raw.length > 4096) {
    const error = new Error("Column mapping is too large. Preview the file and choose the detected columns.");
    error.status = 400;
    throw error;
  }
  let mapping;
  try { mapping = JSON.parse(raw); } catch {
    const error = new Error("Column selections were not valid. Preview the file again.");
    error.status = 400;
    throw error;
  }
  if (!mapping || typeof mapping !== "object" || Array.isArray(mapping) ||
      Object.keys(mapping).some((key) => !["orderNumber", "orderDate", "serviceName", "status", "amount"].includes(key))) {
    const error = new Error("Column selections were not valid. Preview the file again.");
    error.status = 400;
    throw error;
  }
  return mapping;
}

function requestedTemporaryOrderIds(req) {
  const raw = String(req.get("x-temporary-order-ids") || "[]");
  if (raw.length > 128_000) {
    const error = new Error("Temporary imported record list is too large. Clear the current import and preview again.");
    error.status = 400;
    throw error;
  }
  let ids;
  try { ids = JSON.parse(raw); } catch {
    const error = new Error("Temporary imported record list was invalid. Preview the file again.");
    error.status = 400;
    throw error;
  }
  if (!Array.isArray(ids) || ids.length > 1000 ||
      ids.some((id) => typeof id !== "string" || id.length > 120)) {
    const error = new Error("Temporary imported record list is invalid or exceeds 1,000 records.");
    error.status = 400;
    throw error;
  }
  return ids;
}

export async function previewReportImport(req, res) {
  const preview = await createReportImportPreview(
    req.body, uploadedFilename(req), req.auth.userId, requestedColumnMapping(req), requestedTemporaryOrderIds(req)
  );
  return res.status(200).json(preview);
}

export async function importReportFile(req, res) {
  const result = await confirmReportImport(
    req.body, uploadedFilename(req), req.auth.userId, req.get("x-import-preview-token"),
    requestedColumnMapping(req), requestedTemporaryOrderIds(req)
  );
  return res.status(200).json(result);
}

export async function getSettings(req, res) {
  return res.status(200).json({ settings: await getSystemSettings() });
}

export async function putSettings(req, res) {
  const settings = await updateSystemSettings(req.body);
  return res.status(200).json({ settings });
}
