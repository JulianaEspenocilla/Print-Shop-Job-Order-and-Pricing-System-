import express from "express";
import {
  deleteService,
  getManagedServices,
  getServiceById,
  getServices,
  postService,
  putService
} from "../controllers/catalogController.js";
import { allowRoles, authenticate } from "../middleware/auth.js";

const router = express.Router();
const adminOnly = [authenticate, allowRoles("admin")];

router.get("/", getServices);
router.get("/manage", ...adminOnly, getManagedServices);
router.post("/", ...adminOnly, postService);
router.get("/:id", getServiceById);
router.put("/:id", ...adminOnly, putService);
router.delete("/:id", ...adminOnly, deleteService);

export default router;
