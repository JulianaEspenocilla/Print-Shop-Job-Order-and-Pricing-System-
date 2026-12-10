import express from "express";
import {
  createOrder,
  cancelOrder,
  dashboard,
  downloadAttachment,
  listOrders,
  orderDetails,
  uploadAttachment
} from "../controllers/customerController.js";
import { allowRoles, authenticate } from "../middleware/auth.js";

const router = express.Router();
router.use(authenticate, allowRoles("customer"));

router.get("/dashboard", dashboard);
router.get("/orders", listOrders);
router.post("/orders", createOrder);
router.patch("/orders/:id/cancel", cancelOrder);
router.get("/orders/:id", orderDetails);
router.post("/orders/:id/attachments", express.raw({ type: "*/*", limit: "5mb" }), uploadAttachment);
router.get("/attachments/:attachmentId", downloadAttachment);

export default router;
