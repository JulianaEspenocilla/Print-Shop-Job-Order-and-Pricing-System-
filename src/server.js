import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Load local configuration before importing modules that open the database.
const envFile = fileURLToPath(new URL("../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const [{ default: initializeDatabase }, { default: app }] = await Promise.all([
  import("./db/init-db.js"),
  import("./app.js")
]);

try {
  if (typeof process.env.JWT_SECRET !== "string" || process.env.JWT_SECRET.length < 32) {
    throw new Error("JWT_SECRET must be configured with at least 32 characters.");
  }
  const PORT = process.env.PORT || 3000;
  await initializeDatabase();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Print Shop API listening on port ${PORT}`);
  });
} catch (error) {
  console.error("Server startup failed:", error.message);
  process.exitCode = 1;
}
