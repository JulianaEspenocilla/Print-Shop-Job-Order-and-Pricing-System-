import bcrypt from "bcrypt";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
const envFile = path.join(projectRoot, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const [{ default: db }, { default: initializeDatabase }] = await Promise.all([
  import("./database.js"),
  import("./init-db.js")
]);

const run = (sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, function onRun(error, result) {
    if (error) reject(error);
    else resolve({ id: result.rows?.[0]?.id, rowCount: result.rowCount });
  });
});

const get = (sql, params = []) => new Promise((resolve, reject) => {
  db.get(sql, params, (error, row) => error ? reject(error) : resolve(row));
});

function validatePassword(password, role) {
  if (typeof password !== "string" || password.length < 8 ||
      Buffer.byteLength(password, "utf8") > 72) {
    throw new Error(`Set a ${role} demo password in .env (8–72 bytes).`);
  }
}

async function ensureAccount({ name, email, role, password }) {
  validatePassword(password, role);
  const existing = await get("SELECT id, name, email, role, is_active FROM users WHERE email = $1", [email]);
  if (existing) {
    if (existing.role !== role || existing.is_active !== 1) {
      throw new Error(`The configured ${role} email already belongs to an incompatible account; no existing account was changed.`);
    }
    return { id: existing.id, name: existing.name, email: existing.email, role, created: false };
  }

  const passwordHash = await bcrypt.hash(password, 12);
  await run(
    `INSERT INTO users (name, email, password, role, is_active)
     VALUES ($1, $2, $3, $4, 1)
     ON CONFLICT(email) DO NOTHING RETURNING id`,
    [name, email, passwordHash, role]
  );

  const account = await get("SELECT id, name, email, role, is_active FROM users WHERE email = $1", [email]);
  if (!account || account.role !== role || account.is_active !== 1) {
    throw new Error(`Could not create the configured ${role} account; no existing account was overwritten.`);
  }
  return { id: account.id, name: account.name, email: account.email, role, created: true };
}

try {
  await initializeDatabase(db);
  const accounts = [];
  accounts.push(await ensureAccount({
    name: "System Administrator",
    email: "admin@printshop.com",
    role: "admin",
    password: process.env.DEFAULT_ADMIN_PASSWORD
  }));
  console.log("Default role accounts ensured:", JSON.stringify(accounts));
} catch (error) {
  console.error("Could not create default role accounts:", error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
