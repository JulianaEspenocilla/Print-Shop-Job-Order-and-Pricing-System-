import express from "express";
import { adminDashboard } from "../controllers/catalogController.js";
import { allowRoles, authenticate } from "../middleware/auth.js";
import {
  confirmPayment,
  getPayments,
  getReport,
  getSettings,
  putSettings
} from "../controllers/adminManagementController.js";

const router = express.Router();

router.use(authenticate, allowRoles("admin"));
router.get("/dashboard", adminDashboard);
router.get("/payments", getPayments);
router.patch("/payments/:id/confirm", confirmPayment);
router.get("/reports", getReport);
router.get("/settings", getSettings);
router.put("/settings", putSettings);

export default router;
