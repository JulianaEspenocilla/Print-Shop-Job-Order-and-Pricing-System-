import path from "node:path";
import { fileURLToPath } from "node:url";
import sqlite3 from "sqlite3";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
const defaultDatabasePath = path.join(projectRoot, "printshop.db");

export function createDatabase(databasePath = process.env.DB_PATH || defaultDatabasePath) {
  const db = new sqlite3.Database(databasePath);

  db.run("PRAGMA foreign_keys = ON");
  db.run("PRAGMA busy_timeout = 5000");

  return db;
}

const db = createDatabase();

export default db;
