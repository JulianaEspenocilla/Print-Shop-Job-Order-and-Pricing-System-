import express from "express";
import { adminDashboard } from "../controllers/catalogController.js";
import { allowRoles, authenticate } from "../middleware/auth.js";
import {
  confirmPayment,
  getPayments,
  getReport,
  getReportWithTemporaryOrders,
  getSettings,
  exportExcelReport,
  exportPdfReport,
  importReportFile,
  previewReportImport,
  putSettings
} from "../controllers/adminManagementController.js";

const router = express.Router();

router.use(authenticate, allowRoles("admin"));
router.get("/dashboard", adminDashboard);
router.get("/payments", getPayments);
router.patch("/payments/:id/confirm", confirmPayment);
router.get("/reports", getReport);
router.post("/reports", getReportWithTemporaryOrders);
router.get("/reports/export.xlsx", exportExcelReport);
router.get("/reports/export.pdf", exportPdfReport);
router.post("/reports/export.xlsx", exportExcelReport);
router.post("/reports/export.pdf", exportPdfReport);
router.post("/reports/import/preview", express.raw({ type: "application/octet-stream", limit: "5mb" }), previewReportImport);
router.post("/reports/import/confirm", express.raw({ type: "application/octet-stream", limit: "5mb" }), importReportFile);
router.get("/settings", getSettings);
router.put("/settings", putSettings);

export default router;
