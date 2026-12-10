import express from "express";
import { createPayment, receiveXenditWebhook } from "../controllers/paymentController.js";
import { allowRoles, authenticate } from "../middleware/auth.js";

const router = express.Router();

router.post("/create", authenticate, allowRoles("customer"), createPayment);
router.post("/xendit-webhook", receiveXenditWebhook);

export default router;
