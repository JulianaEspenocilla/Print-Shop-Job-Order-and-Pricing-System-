import express from "express";
import {
  downloadAssignedAttachment,
  getAssignedOrderDetails,
  getAssignedOrders,
  markReadyForPickup,
  updateProduction
} from "../controllers/staffController.js";
import { allowRoles, authenticate } from "../middleware/auth.js";

const router = express.Router();
router.use(authenticate, allowRoles("staff"));

router.get("/orders", getAssignedOrders);
router.get("/orders/:id", getAssignedOrderDetails);
router.patch("/orders/:id/production", updateProduction);
router.patch("/orders/:id/ready", markReadyForPickup);
router.get(
  "/orders/:orderId/attachments/:attachmentId",
  downloadAssignedAttachment
);

export default router;
