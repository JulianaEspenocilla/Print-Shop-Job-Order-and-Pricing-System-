import express from "express";
import {
  getOrderById, getDashboardStats
} from "../controllers/jobOrderController.js";
import { createOrder as createCustomerOrder } from "../controllers/customerController.js";
import {
  downloadOrderAttachment,
  getOrders,
  sendReadyForPickupNotification,
  setOrderAssignment,
  setOrderStatus
} from "../controllers/orderAdminController.js";
import { allowRoles, authenticate } from "../middleware/auth.js";

const router = express.Router();

router.get("/", authenticate, allowRoles("admin"), getOrders);
router.get(
  "/:orderId/attachments/:attachmentId",
  authenticate,
  allowRoles("admin"),
  downloadOrderAttachment
);
router.get("/dashboard/stats", authenticate, getDashboardStats);
router.put("/:id/status", authenticate, allowRoles("admin"), setOrderStatus);
router.patch("/:id/status", authenticate, allowRoles("admin"), setOrderStatus);
router.post("/:id/ready-notification", authenticate, allowRoles("admin"), sendReadyForPickupNotification);
router.patch("/:id/assignment", authenticate, allowRoles("admin"), setOrderAssignment);
router.get("/:id", authenticate, allowRoles("admin"), getOrderById);
// Keep the original endpoint available for existing clients, but route it
// through the database-backed pricing service instead of the old fixed-rate code.
router.post("/", authenticate, allowRoles("customer"), createCustomerOrder);

export default router;
