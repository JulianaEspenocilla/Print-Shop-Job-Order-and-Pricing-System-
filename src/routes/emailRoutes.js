import express from "express";
import { sendReadyEmail } from "../services/emailService.js";
import { authenticate, allowRoles } from "../middleware/auth.js";
import db from "../db/database.js";

const router = express.Router();

router.post("/test", authenticate, allowRoles("admin"), (req, res, next) => {
  db.get("SELECT email FROM users WHERE id = $1", [req.auth.userId], async (error, user) => {
    if (error) return next(error);
    if (!user) return res.status(404).json({ error: "Admin account was not found." });
    try {
      const result = await sendReadyEmail(user.email, "TEST-CLAIM-CODE");
      return res.status(200).json({ message: "Test email sent.", ...result });
    } catch (sendError) {
      return next(sendError);
    }
  });
});

export default router;
