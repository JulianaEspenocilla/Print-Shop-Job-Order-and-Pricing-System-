import { verifyAccessToken } from "../services/authService.js";
import db from "../db/database.js";

export function authenticate(req, res, next) {
  const authorization = req.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return res.status(401).json({ error: "Authentication required." });
  }

  try {
    const claims = verifyAccessToken(match[1]);
    if (!["admin", "staff", "customer"].includes(claims.role)) {
      return res.status(403).json({ error: "This account role is no longer supported." });
    }
    const userId = Number(claims.sub);
    if (!Number.isSafeInteger(userId) || userId < 1) {
      return res.status(401).json({ error: "Invalid or expired access token." });
    }
    db.get(
      "SELECT role, is_active FROM users WHERE id = $1",
      [userId],
      (error, user) => {
        if (error) return next(error);
        if (!user || user.is_active !== 1 || user.role !== claims.role) {
          return res.status(401).json({ error: "Your account is inactive or your session is no longer valid." });
        }
        req.auth = { userId, role: user.role };
        return next();
      }
    );
  } catch {
    return res.status(401).json({ error: "Invalid or expired access token." });
  }
}

export function allowRoles(...roles) {
  return (req, res, next) => {
    if (!req.auth) return res.status(401).json({ error: "Authentication required." });
    if (!roles.includes(req.auth.role)) {
      return res.status(403).json({ error: "You do not have permission to access this resource." });
    }
    return next();
  };
}
