import db from "./database.js";
import { indexStatements, schemaStatements } from "./schema.js";

export async function initializeDatabase(connection = db) {
  for (const statement of schemaStatements) await connection.query(statement);
  // PostgreSQL reports existing columns from information_schema (SQLite used PRAGMA).
  const legacyColumns = {
    users: { is_active: "INTEGER NOT NULL DEFAULT 1", created_at: "TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP", updated_at: "TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP" },
    job_orders: { order_number: "TEXT", assigned_staff_id: "INTEGER", service_id: "INTEGER", paper_type: "TEXT", print_sides: "TEXT NOT NULL DEFAULT 'single'", special_instructions: "TEXT NOT NULL DEFAULT ''", preferred_pickup_date: "TEXT", subtotal: "REAL NOT NULL DEFAULT 0", production_progress: "INTEGER NOT NULL DEFAULT 0", production_note: "TEXT NOT NULL DEFAULT ''", cancelled_at: "TIMESTAMPTZ", created_at: "TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP", updated_at: "TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP" },
    payments: { provider_event_id: "TEXT", checkout_url: "TEXT", provider_invoice_id: "TEXT", created_at: "TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP", updated_at: "TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP" },
    uploaded_files: { file_data: "BYTEA" }
  };
  for (const [table, columns] of Object.entries(legacyColumns)) {
    const { rows } = await connection.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1", [table]
    );
    const names = new Set(rows.map((r) => r.column_name));
    for (const [column, definition] of Object.entries(columns)) {
      if (!names.has(column)) await connection.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }
  await connection.query(`UPDATE job_orders SET order_number = 'LEGACY-' || LPAD(id::text, 6, '0') WHERE order_number IS NULL OR order_number = ''`);
  await connection.query("UPDATE job_orders SET status='In Progress', updated_at=CURRENT_TIMESTAMP WHERE status IN ('Processing','Printing','Quality Checking')");
  for (const statement of indexStatements) await connection.query(statement);
  return connection;
}
export default initializeDatabase;
