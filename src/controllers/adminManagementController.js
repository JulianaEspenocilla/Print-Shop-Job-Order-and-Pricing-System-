import {
  confirmAdminPayment,
  getAdminReport,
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

export async function exportExcelReport(req, res) {
  const report = await getAdminReport(req.query);
  const buffer = await createExcelReport(report);
  res.set({
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="jushera-${report.period}-report.xlsx"`
  });
  return res.status(200).send(Buffer.from(buffer));
}

export async function exportPdfReport(req, res) {
  const report = await getAdminReport(req.query);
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

export async function previewReportImport(req, res) {
  const preview = await createReportImportPreview(req.body, uploadedFilename(req), req.auth.userId);
  return res.status(200).json(preview);
}

export async function importReportFile(req, res) {
  const result = await confirmReportImport(
    req.body, uploadedFilename(req), req.auth.userId, req.get("x-import-preview-token")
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
