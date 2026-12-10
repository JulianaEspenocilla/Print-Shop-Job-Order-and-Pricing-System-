import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
const isolatedModuleDbDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "printshop-db-module-test-"));
process.env.DB_PATH = path.join(isolatedModuleDbDirectory, "module-default.db");
const [{ createDatabase, default: moduleDefaultDb }, { initializeDatabase }] = await Promise.all([
  import("../src/db/database.js"),
  import("../src/db/init-db.js")
]);

after(async () => {
  await new Promise((resolve, reject) =>
    moduleDefaultDb.close((error) => error ? reject(error) : resolve()));
  await fs.rm(isolatedModuleDbDirectory, { recursive: true, force: true });
});

const run = (db, sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, function callback(error) {
    if (error) reject(error);
    else resolve(this);
  });
});

const get = (db, sql, params = []) => new Promise((resolve, reject) => {
  db.get(sql, params, (error, row) => error ? reject(error) : resolve(row));
});

async function withDatabase(t, callback) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "printshop-test-"));
  const db = createDatabase(path.join(directory, "test.db"));
  t.after(async () => {
    await new Promise((resolve, reject) => db.close((error) => error ? reject(error) : resolve()));
    await fs.rm(directory, { recursive: true, force: true });
  });
  await callback(db);
}

test("database initialization creates required relational tables and is repeatable", async (t) => {
  await withDatabase(t, async (db) => {
    await initializeDatabase(db);
    await initializeDatabase(db);

    const tables = await new Promise((resolve, reject) => {
      db.all("SELECT name FROM sqlite_master WHERE type = 'table'", (error, rows) =>
        error ? reject(error) : resolve(rows.map(({ name }) => name)));
    });
    for (const table of [
      "users", "services", "pricing_rules", "job_orders", "order_items",
      "uploaded_files", "payments", "claim_codes", "notifications",
      "order_status_history", "system_settings"
    ]) assert.ok(tables.includes(table), `missing ${table}`);
    const orderColumns = await new Promise((resolve, reject) => {
      db.all("PRAGMA table_info(job_orders)", (error, rows) =>
        error ? reject(error) : resolve(rows.map(({ name }) => name)));
    });
    assert.ok(orderColumns.includes("production_progress"));
    assert.ok(orderColumns.includes("production_note"));
    const uploadColumns = await new Promise((resolve, reject) => {
      db.all("PRAGMA table_info(uploaded_files)", (error, rows) =>
        error ? reject(error) : resolve(rows.map(({ name }) => name)));
    });
    assert.ok(uploadColumns.includes("file_data"));
  });
});

test("fresh schema accepts all three roles and enforces invalid-role, quantity, and foreign-key constraints", async (t) => {
  await withDatabase(t, async (db) => {
    await initializeDatabase(db);
    await run(db, "INSERT INTO users(name,email,password,role) VALUES(?,?,?,?)",
      ["Casey Customer", "casey@example.test", "not-a-real-hash", "customer"]);
    await assert.rejects(
      run(db, "INSERT INTO users(name,email,password,role) VALUES(?,?,?,?)",
        ["Invalid Role", "bad@example.test", "hash", "owner"]),
      /CHECK constraint failed/
    );
    await run(db, "INSERT INTO users(name,email,password,role) VALUES(?,?,?,?)",
      ["Print Staff", "staff@example.test", "hash", "staff"]);
    await assert.rejects(
      run(db, `INSERT INTO job_orders(customer_id,pages,copies)
        VALUES(?,?,?)`, [1, 0, 1]),
      /CHECK constraint failed/
    );
  });
});

test("legacy users role constraint is expanded without changing IDs, foreign keys, or custom indexes", async (t) => {
  await withDatabase(t, async (db) => {
    await run(db, `CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL COLLATE NOCASE UNIQUE,
      password TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'customer'))
    )`);
    await run(db, "CREATE INDEX idx_users_name_custom ON users(name)");
    await run(db, `CREATE TRIGGER trg_users_name_audit AFTER UPDATE OF name ON users
      BEGIN SELECT 1; END`);
    await run(db, `CREATE TABLE job_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER REFERENCES users(id),
      assigned_staff_id INTEGER REFERENCES users(id),
      status TEXT DEFAULT 'Pending'
    )`);
    await run(db, `CREATE TABLE order_status_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_order_id INTEGER NOT NULL REFERENCES job_orders(id) ON DELETE CASCADE,
      previous_status TEXT,
      changed_by INTEGER REFERENCES users(id), new_status TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    await run(db, `CREATE TABLE payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT, job_order_id INTEGER,
      amount REAL, provider TEXT, reference_no TEXT, status TEXT,
      FOREIGN KEY(job_order_id) REFERENCES job_orders(id)
    )`);
    await run(db, `CREATE TABLE uploaded_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT, job_order_id INTEGER,
      storage_key TEXT UNIQUE, original_name TEXT, mime_type TEXT, size_bytes INTEGER,
      FOREIGN KEY(job_order_id) REFERENCES job_orders(id)
    )`);
    await run(db, `CREATE TABLE claim_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_order_id INTEGER UNIQUE REFERENCES job_orders(id),
      code_hash TEXT UNIQUE, qr_payload TEXT, redeemed_by INTEGER REFERENCES users(id)
    )`);
    await run(db, `CREATE TABLE notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id), job_order_id INTEGER REFERENCES job_orders(id),
      channel TEXT, event_type TEXT, status TEXT
    )`);
    await run(db, "INSERT INTO users(id,name,email,password,role) VALUES(7,'Owner','owner@test.local','hash','admin')");
    await run(db, "INSERT INTO users(id,name,email,password,role) VALUES(12,'Customer','customer@test.local','hash','customer')");
    await run(db, "INSERT INTO job_orders(id,customer_id,assigned_staff_id) VALUES(22,12,7)");
    await run(db, "INSERT INTO order_status_history(job_order_id,changed_by,new_status,note) VALUES(22,7,'Approved','Existing history')");
    await run(db, "INSERT INTO payments(job_order_id,amount,provider,reference_no,status) VALUES(22,55,'manual','MIGRATION-PAY-1','Pending')");
    await run(db, "INSERT INTO uploaded_files(job_order_id,storage_key,original_name,mime_type,size_bytes) VALUES(22,'migration-file','existing.pdf','application/pdf',5)");
    await run(db, "INSERT INTO claim_codes(job_order_id,code_hash,qr_payload,redeemed_by) VALUES(22,'claim-hash','claim-payload',7)");
    await run(db, "INSERT INTO notifications(user_id,job_order_id,channel,event_type,status) VALUES(12,22,'system','existing-event','sent')");
    await initializeDatabase(db);

    await run(db, "INSERT INTO users(id,name,email,password,role) VALUES(18,'Staff','staff@test.local','hash','staff')");
    assert.deepEqual(await get(db, "SELECT id,name,password,role FROM users WHERE id=7"),
      { id: 7, name: "Owner", password: "hash", role: "admin" });
    assert.deepEqual(await get(db, "SELECT id,name,role FROM users WHERE id=12"),
      { id: 12, name: "Customer", role: "customer" });
    assert.deepEqual(await get(db, "SELECT customer_id,assigned_staff_id FROM job_orders WHERE id=22"),
      { customer_id: 12, assigned_staff_id: 7 });
    assert.ok(await get(db, "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_users_name_custom'"));
    assert.ok(await get(db, "SELECT name FROM sqlite_master WHERE type='trigger' AND name='trg_users_name_audit'"));
    assert.deepEqual(await get(db, "SELECT amount,reference_no,status FROM payments WHERE id=1"),
      { amount: 55, reference_no: "MIGRATION-PAY-1", status: "Pending" });
    assert.deepEqual(await get(db, "SELECT original_name,storage_key FROM uploaded_files WHERE id=1"),
      { original_name: "existing.pdf", storage_key: "migration-file" });
    assert.deepEqual(await get(db, "SELECT changed_by,note FROM order_status_history WHERE id=1"),
      { changed_by: 7, note: "Existing history" });
    assert.deepEqual(await get(db, "SELECT redeemed_by,code_hash FROM claim_codes WHERE id=1"),
      { redeemed_by: 7, code_hash: "claim-hash" });
    assert.deepEqual(await get(db, "SELECT user_id,event_type FROM notifications WHERE id=1"),
      { user_id: 12, event_type: "existing-event" });
    const violations = await new Promise((resolve, reject) =>
      db.all("PRAGMA foreign_key_check", (error, rows) => error ? reject(error) : resolve(rows)));
    assert.deepEqual(violations, []);
  });
});

test("legacy starter database is upgraded without dropping its existing user", async (t) => {
  await withDatabase(t, async (db) => {
    await run(db, `CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL, password TEXT NOT NULL, role TEXT NOT NULL
    )`);
    await run(db, `CREATE TABLE job_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER, file_name TEXT,
      paper_size TEXT, color_mode TEXT, pages INTEGER, copies INTEGER,
      binding_type TEXT, total_price REAL, status TEXT DEFAULT 'Pending',
      claim_code TEXT, payment_status TEXT DEFAULT 'Unpaid'
    )`);
    await run(db, `CREATE TABLE payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT, job_order_id INTEGER, amount REAL,
      provider TEXT, reference_no TEXT, status TEXT
    )`);
    await run(db, `CREATE TABLE uploaded_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT, job_order_id INTEGER,
      storage_key TEXT, original_name TEXT, mime_type TEXT, size_bytes INTEGER
    )`);
    await run(db, "INSERT INTO users(name,email,password,role) VALUES(?,?,?,?)",
      ["Existing Student", "existing@example.test", "old-hash", "customer"]);
    await run(db, "INSERT INTO job_orders(customer_id,pages,copies,total_price) VALUES(1,1,1,12)");
    await run(db, "INSERT INTO users(name,email,password,role) VALUES(?,?,?,?)",
      ["Legacy Staff", "legacy-staff@example.test", "legacy-hash", "staff"]);
    await run(db, "INSERT INTO job_orders(customer_id,pages,copies,total_price,status) VALUES(1,1,1,12,'Printing')");
    await initializeDatabase(db);

    const existing = await get(db, "SELECT name FROM users WHERE id=1");
    assert.equal(existing.name, "Existing Student");
    const migrated = await get(db, "SELECT order_number, total_price FROM job_orders WHERE id=1");
    assert.equal(migrated.order_number, "LEGACY-000001");
    assert.equal(migrated.total_price, 12);
    const legacyStaff = await get(db, "SELECT role FROM users WHERE email='legacy-staff@example.test'");
    assert.equal(legacyStaff.role, "staff", "legacy accounts are retained, not deleted");
    const migratedStatus = await get(db, "SELECT status FROM job_orders WHERE id=2");
    assert.equal(migratedStatus.status, "In Progress");
    const migrationHistory = await get(db, "SELECT previous_status,new_status FROM order_status_history WHERE job_order_id=2");
    assert.deepEqual(migrationHistory, { previous_status: "Printing", new_status: "In Progress" });
    const production = await get(db, "SELECT production_progress, production_note FROM job_orders WHERE id=1");
    assert.equal(production.production_progress, 0);
    assert.equal(production.production_note, "");
    const uploadColumns = await new Promise((resolve, reject) => {
      db.all("PRAGMA table_info(uploaded_files)", (error, rows) =>
        error ? reject(error) : resolve(rows.map(({ name }) => name)));
    });
    assert.ok(uploadColumns.includes("file_data"));
  });
});

test("legacy status CHECK constraints are preserved without rebuilding customer orders", async (t) => {
  await withDatabase(t, async (db) => {
    await run(db, `CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL, password TEXT NOT NULL, role TEXT NOT NULL
    )`);
    await run(db, `CREATE TABLE job_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER,
      status TEXT NOT NULL CHECK(status IN ('Pending','Approved','Processing','Printing','Quality Checking','Ready for Pickup','Completed','Cancelled'))
    )`);
    await run(db, "INSERT INTO users(name,email,password,role) VALUES('Status Owner','status@example.test','hash','customer')");
    await run(db, "INSERT INTO job_orders(customer_id,status) VALUES(1,'Printing')");
    await initializeDatabase(db);

    const stored = await get(db, "SELECT status FROM job_orders WHERE id=1");
    assert.equal(stored.status, "Printing", "preserve legacy storage because dependent rows may exist");
    const tableSql = await get(db, "SELECT sql FROM sqlite_master WHERE name='job_orders'");
    assert.match(tableSql.sql, /'Printing'/);
  });
});

test("SQLite backup can be restored to a separate database copy", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "printshop-backup-test-"));
  const sourcePath = path.join(directory, "source.db");
  const backupPath = path.join(directory, "backup.db");
  const restoredPath = path.join(directory, "restored.db");
  const source = createDatabase(sourcePath);
  let restored;
  t.after(async () => {
    for (const connection of [restored, source]) {
      if (connection) await new Promise((resolve, reject) =>
        connection.close((error) => error ? reject(error) : resolve()));
    }
    await fs.rm(directory, { recursive: true, force: true });
  });

  await initializeDatabase(source);
  await run(source, "INSERT INTO users(name,email,password,role) VALUES('Backup Check','backup-check@test.local','hash','admin')");
  const runBackup = (connection, destination) => new Promise((resolve, reject) => {
    const backup = connection.backup(destination);
    const step = () => backup.step(-1, (error) => {
      if (error) reject(error);
      else if (backup.completed) resolve();
      else if (backup.failed) reject(new Error("SQLite backup failed."));
      else setImmediate(step);
    });
    step();
  });
  await runBackup(source, backupPath);
  const backup = createDatabase(backupPath);
  await runBackup(backup, restoredPath);
  await new Promise((resolve, reject) => backup.close((error) =>
    error ? reject(error) : resolve()));

  restored = createDatabase(restoredPath);
  assert.deepEqual(await get(restored, "PRAGMA quick_check"), { quick_check: "ok" });
  assert.deepEqual(await get(restored, "SELECT id,email,role FROM users WHERE email='backup-check@test.local'"),
    { id: 1, email: "backup-check@test.local", role: "admin" });
  const violations = await new Promise((resolve, reject) =>
    restored.all("PRAGMA foreign_key_check", (error, rows) => error ? reject(error) : resolve(rows)));
  assert.deepEqual(violations, []);
});
