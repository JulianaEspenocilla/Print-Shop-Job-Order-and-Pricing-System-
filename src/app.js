import paymentRoutes from "./routes/paymentRoutes.js";
import jobOrderRoutes from "./routes/jobOrderRoutes.js";
import express from "express";
import { fileURLToPath } from "node:url";
import userRoutes from "./routes/userRoutes.js";
import emailRoutes from "./routes/emailRoutes.js";
import serviceRoutes from "./routes/serviceRoutes.js";
import pricingRoutes from "./routes/pricingRoutes.js";
import adminRoutes from "./routes/adminRoutes.js";
import customerRoutes from "./routes/customerRoutes.js";
import staffRoutes from "./routes/staffRoutes.js";
const app = express();

app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));
app.get("/", (req, res) => {
  res.sendFile(fileURLToPath(new URL("../public/login.html", import.meta.url)));
});
app.use(express.static("public"));
app.get("/architecture", (req, res) => {
  res.sendFile(fileURLToPath(new URL("../docs/architecture.html", import.meta.url)));
});
app.use("/api/users", userRoutes);
app.use("/api/services", serviceRoutes);
app.use("/api/pricing", pricingRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/customer", customerRoutes);
app.use("/api/staff", staffRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/orders", jobOrderRoutes);
app.use("/api/email", emailRoutes);

app.get("/api/health", (req, res) => {
  res.status(200).json({ status: "ok" });
});

app.use("/api", (req, res) => {
  res.status(404).json({ error: "API endpoint not found." });
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof SyntaxError && error.status === 400 && "body" in error) {
    return res.status(400).json({ error: "Request body must contain valid JSON." });
  }
  const status = Number.isInteger(error.status) ? error.status : 500;
  if (status >= 500) console.error(error);
  return res.status(status).json({
    error: status >= 500 ? "An unexpected server error occurred." : error.message,
    ...(Array.isArray(error.details) ? { details: error.details } : {})
  });
});

export default app;
