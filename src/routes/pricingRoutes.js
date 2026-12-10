import express from "express";
import {
  getManagedPricing,
  getPricing,
  postEstimate,
  postPricing,
  putPricing,
  removePricing
} from "../controllers/catalogController.js";
import { allowRoles, authenticate } from "../middleware/auth.js";

const router = express.Router();
const adminOnly = [authenticate, allowRoles("admin")];

router.post("/estimate", postEstimate);
router.get("/", getPricing);
router.get("/manage", ...adminOnly, getManagedPricing);
router.post("/", ...adminOnly, postPricing);
router.put("/:id", ...adminOnly, putPricing);
router.delete("/:id", ...adminOnly, removePricing);

export default router;
