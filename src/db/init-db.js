import db from "./database.js";
import { indexStatements, legacyColumns, schemaStatements } from "./schema.js";

const run = (connection, sql, params = []) =>
  new Promise((resolve, reject) => {
    connection.run(sql, params, function onRun(error) {
      if (error) reject(error);
      else resolve(this);
    });
  });

const all = (connection, sql, params = []) =>
  new Promise((resolve, reject) => {
    connection.all(sql, params, (error, rows) => {
      if (error) reject(error);
      else resolve(rows);
    });
  });

const get = (connection, sql, params = []) =>
  new Promise((resolve, reject) => {
    connection.get(sql, params, (error, row) => {
      if (error) reject(error);
      else resolve(row);
    });
  });

const quoteIdentifier = (value) => `"${String(value).replaceAll('"', '""')}"`;

async function migrateStaffRoleConstraint(connection) {
  const row = await get(
    connection,
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'"
  );
  const sql = row?.sql || "";
  const roleCheck = /role\s+TEXT\s+NOT NULL\s+CHECK\s*\(\s*role\s+IN\s*\(([^)]*)\)\s*\)/i;
  const roleMatch = sql.match(roleCheck);
  if (!roleMatch || /['"]staff['"]/i.test(roleMatch[1])) return;

  const updatedRoleCheck = roleMatch[0].replace(
    roleMatch[1],
    `${roleMatch[1]}, 'staff'`
  );
  const updatedTableSql = sql.replace(roleCheck, updatedRoleCheck).replace(
    /^CREATE TABLE(?:\s+IF NOT EXISTS)?\s+(?:["`\[]?users["`\]]?)\s*\(/i,
    "CREATE TABLE users_staff_role_migration ("
  );
  if (updatedTableSql === sql || !updatedTableSql.startsWith("CREATE TABLE users_staff_role_migration")) {
    throw new Error("The users role constraint could not be safely migrated; no user data was changed.");
  }

  const columns = await all(connection, "PRAGMA table_info(users)");
  if (!columns.length) throw new Error("The users table is unavailable; Staff role migration stopped.");
  const columnList = columns.map((column) => quoteIdentifier(column.name)).join(", ");
  const indexesAndTriggers = await all(
    connection,
    `SELECT sql FROM sqlite_master
     WHERE tbl_name = 'users' AND type IN ('index', 'trigger') AND sql IS NOT NULL`
  );
  const sequence = await get(
    connection,
    "SELECT seq FROM sqlite_sequence WHERE name = 'users'"
  ).catch(() => null);

  await run(connection, "PRAGMA foreign_keys = OFF");
  let transactionStarted = false;
  try {
    await run(connection, "BEGIN IMMEDIATE");
    transactionStarted = true;
    await run(connection, updatedTableSql);
    await run(
      connection,
      `INSERT INTO users_staff_role_migration (${columnList})
       SELECT ${columnList} FROM users`
    );
    await run(connection, "DROP TABLE users");
    await run(connection, "ALTER TABLE users_staff_role_migration RENAME TO users");
    for (const object of indexesAndTriggers) await run(connection, object.sql);
    if (sequence && Number.isSafeInteger(Number(sequence.seq))) {
      const updated = await run(
        connection,
        "UPDATE sqlite_sequence SET seq = MAX(seq, ?) WHERE name = 'users'",
        [sequence.seq]
      );
      if (!updated.changes) {
        await run(connection, "INSERT INTO sqlite_sequence(name, seq) VALUES ('users', ?)", [sequence.seq]);
      }
    }
    const violations = await all(connection, "PRAGMA foreign_key_check");
    if (violations.length) {
      throw new Error("Foreign-key validation failed during Staff role migration.");
    }
    await run(connection, "COMMIT");
    transactionStarted = false;
  } catch (error) {
    if (transactionStarted) {
      await run(connection, "ROLLBACK").catch(() => {});
    }
    throw error;
  } finally {
    await run(connection, "PRAGMA foreign_keys = ON");
  }
}

export async function initializeDatabase(connection = db) {
  await run(connection, "PRAGMA foreign_keys = ON");
  await run(connection, "PRAGMA journal_mode = WAL");

  for (const statement of schemaStatements) {
    await run(connection, statement);
  }

  for (const [table, columns] of Object.entries(legacyColumns)) {
    const existing = await all(connection, `PRAGMA table_info(${table})`);
    const existingNames = new Set(existing.map((column) => column.name));
    for (const [column, definition] of Object.entries(columns)) {
      if (!existingNames.has(column)) {
        await run(connection, `ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      }
    }
  }

  await migrateStaffRoleConstraint(connection);

  // Older databases enforce a CHECK constraint that only accepts the former
  // production labels. Do not rebuild that table (it is referenced by order
  // history, files, payments, and claims); application read/write layers map
  // those legacy labels to the simplified "In Progress" status instead.
  const orderTable = await new Promise((resolve, reject) => {
    connection.get(
      "SELECT sql FROM sqlite_master WHERE type='table' AND name='job_orders'",
      (error, row) => error ? reject(error) : resolve(row?.sql || "")
    );
  });
  if (!/CHECK\s*\(\s*status\s+IN/i.test(orderTable) || /'In Progress'/i.test(orderTable)) {
    for (const oldStatus of ["Processing", "Printing", "Quality Checking"]) {
      await run(
        connection,
        `INSERT INTO order_status_history
           (job_order_id, previous_status, new_status, note)
         SELECT id, status, 'In Progress', 'Status migrated to simplified six-stage workflow'
         FROM job_orders WHERE status = ?`,
        [oldStatus]
      );
      await run(
        connection,
        "UPDATE job_orders SET status = 'In Progress', updated_at = CURRENT_TIMESTAMP WHERE status = ?",
        [oldStatus]
      );
    }
  }

  await run(
    connection,
    `UPDATE job_orders
       SET order_number = 'LEGACY-' || printf('%06d', id)
     WHERE order_number IS NULL OR order_number = ''`
  );
  for (const table of ["users", "job_orders", "payments"]) {
    await run(connection, `UPDATE ${table} SET created_at = CURRENT_TIMESTAMP WHERE created_at IS NULL`);
    await run(connection, `UPDATE ${table} SET updated_at = CURRENT_TIMESTAMP WHERE updated_at IS NULL`);
  }
  for (const statement of indexStatements) {
    await run(connection, statement);
  }
  return connection;
}

export default initializeDatabase;
