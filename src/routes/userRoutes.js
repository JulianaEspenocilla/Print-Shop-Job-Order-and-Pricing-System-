import express from "express";
import {
  deleteUser,
  getUsers,
  getStaffUsers,
  getUserById,
  loginUser,
  patchAdminName,
  postStaffUser,
  registerUser,
  setUserStatus,
  setStaffUserStatus
} from "../controllers/userController.js";
import { allowRoles, authenticate } from "../middleware/auth.js";
import db from "../db/database.js";

const router = express.Router();

router.post("/register", registerUser);
router.post("/login", loginUser);
router.get("/", authenticate, allowRoles("admin"), getUsers);
router.get("/staff", authenticate, allowRoles("admin"), getStaffUsers);
router.post("/staff", authenticate, allowRoles("admin"), postStaffUser);
router.patch("/staff/:id/status", authenticate, allowRoles("admin"), setStaffUserStatus);
router.get("/me", authenticate, (req, res, next) => {
  db.get(
    "SELECT id, name, email, role FROM users WHERE id = $1 AND is_active = 1",
    [req.auth.userId],
    (error, user) => {
      if (error) return next(error);
      if (!user) return res.status(404).json({ error: "User account was not found." });
      return res.status(200).json({ user });
    }
  );
});
router.get("/:id", authenticate, allowRoles("admin"), getUserById);
router.put("/:id", authenticate, allowRoles("admin"), patchAdminName);
router.patch("/:id/status", authenticate, allowRoles("admin"), setUserStatus);
router.delete("/:id", authenticate, allowRoles("admin"), deleteUser);

export default router;