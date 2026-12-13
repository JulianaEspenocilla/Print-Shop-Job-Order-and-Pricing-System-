import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const envFile = path.join(root, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const [{ default: db }, { default: initializeDatabase }] = await Promise.all([
  import("./database.js"),
  import("./init-db.js")
]);

try {
  await initializeDatabase(db);
  console.log("PostgreSQL schema is up to date.");
} catch (error) {
  console.error("PostgreSQL migration failed:", error.message);
  process.exitCode = 1;
} finally {
  await db.pool.end();
}
